-- =============================================================================
-- Burbo — Initial Schema Migration
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "pgcrypto";     -- gen_random_bytes, crypt
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";    -- uuid_generate_v4 (fallback)


-- ---------------------------------------------------------------------------
-- Enum Types
-- ---------------------------------------------------------------------------
CREATE TYPE user_role          AS ENUM ('customer', 'store_owner');
CREATE TYPE verification_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE bottle_category    AS ENUM ('bourbon', 'whisky', 'wine', 'other');
CREATE TYPE drop_audience      AS ENUM ('all', 'loyal');
CREATE TYPE drop_status        AS ENUM ('scheduled', 'live', 'ended');
CREATE TYPE claim_status       AS ENUM ('active', 'picked_up', 'expired', 'failed');


-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- USERS -----------------------------------------------------------------------
-- Mirrors auth.users; populated by the on-signup trigger below.
CREATE TABLE public.users (
  id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  email               TEXT          UNIQUE NOT NULL,
  phone               TEXT,
  full_name           TEXT,
  role                user_role     NOT NULL DEFAULT 'customer',
  location_lat        FLOAT,
  location_lng        FLOAT,
  search_radius_miles INT           NOT NULL DEFAULT 10,
  stripe_customer_id  TEXT,
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- STORES -----------------------------------------------------------------------
CREATE TABLE public.stores (
  id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            UUID          NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name                TEXT          NOT NULL,
  address             TEXT          NOT NULL,
  city                TEXT          NOT NULL,
  state               TEXT          NOT NULL,
  zip                 TEXT          NOT NULL,
  lat                 FLOAT,
  lng                 FLOAT,
  phone               TEXT,
  website             TEXT,
  license_number      TEXT,
  ein                 TEXT,
  verification_status verification_status NOT NULL DEFAULT 'pending',
  stripe_account_id   TEXT,
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- INVENTORY -------------------------------------------------------------------
CREATE TABLE public.inventory (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    UUID          NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  bottle_name TEXT          NOT NULL,
  size        TEXT          NOT NULL,           -- e.g. '750ml', '1L'
  quantity    INT           NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  category    bottle_category NOT NULL DEFAULT 'other',
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- DROPS -----------------------------------------------------------------------
CREATE TABLE public.drops (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id               UUID        NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  title                  TEXT        NOT NULL,
  note                   TEXT,
  audience               drop_audience NOT NULL DEFAULT 'all',
  loyalty_threshold      INT         NOT NULL DEFAULT 0
                                     CHECK (loyalty_threshold >= 0),
  drop_time              TIMESTAMPTZ NOT NULL,
  pickup_window_hours    INT         NOT NULL DEFAULT 24 CHECK (pickup_window_hours > 0),
  notify_before_minutes  INT         NOT NULL DEFAULT 30 CHECK (notify_before_minutes >= 0),
  status                 drop_status NOT NULL DEFAULT 'scheduled',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- DROP_BOTTLES ----------------------------------------------------------------
CREATE TABLE public.drop_bottles (
  id                 UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  drop_id            UUID      NOT NULL REFERENCES public.drops(id) ON DELETE CASCADE,
  bottle_name        TEXT      NOT NULL,
  size               TEXT      NOT NULL,
  quantity           INT       NOT NULL DEFAULT 1 CHECK (quantity > 0),
  quantity_remaining INT       NOT NULL DEFAULT 1 CHECK (quantity_remaining >= 0),
  price              NUMERIC(10,2) NOT NULL CHECK (price >= 0),

  CONSTRAINT quantity_remaining_lte_quantity
    CHECK (quantity_remaining <= quantity)
);

-- CLAIMS ----------------------------------------------------------------------
CREATE TABLE public.claims (
  id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  drop_bottle_id          UUID        NOT NULL REFERENCES public.drop_bottles(id),
  customer_id             UUID        NOT NULL REFERENCES public.users(id),
  store_id                UUID        NOT NULL REFERENCES public.stores(id),
  claim_code              TEXT        NOT NULL UNIQUE
                                      DEFAULT encode(gen_random_bytes(6), 'hex'),
  status                  claim_status NOT NULL DEFAULT 'active',
  holding_fee_amount      NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (holding_fee_amount >= 0),
  stripe_payment_intent_id TEXT,
  claimed_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  picked_up_at            TIMESTAMPTZ,
  expires_at              TIMESTAMPTZ NOT NULL,

  -- A customer can only hold one active claim per drop bottle at a time
  CONSTRAINT one_active_claim_per_bottle_per_customer
    EXCLUDE USING btree (drop_bottle_id WITH =, customer_id WITH =)
    WHERE (status = 'active')
);

-- WISHLIST --------------------------------------------------------------------
CREATE TABLE public.wishlist (
  id          UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID            NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  bottle_name TEXT            NOT NULL,
  category    bottle_category NOT NULL DEFAULT 'other',
  created_at  TIMESTAMPTZ     NOT NULL DEFAULT now(),

  UNIQUE (customer_id, bottle_name)
);

-- CUSTOMER_PREFERENCES --------------------------------------------------------
CREATE TABLE public.customer_preferences (
  id              UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     UUID            NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category        bottle_category NOT NULL,
  preference_name TEXT            NOT NULL,
  created_at      TIMESTAMPTZ     NOT NULL DEFAULT now(),

  UNIQUE (customer_id, category, preference_name)
);


-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

-- users
CREATE INDEX idx_users_role        ON public.users(role);
CREATE INDEX idx_users_location    ON public.users(location_lat, location_lng)
  WHERE location_lat IS NOT NULL AND location_lng IS NOT NULL;

-- stores
CREATE INDEX idx_stores_owner      ON public.stores(owner_id);
CREATE INDEX idx_stores_location   ON public.stores(lat, lng)
  WHERE lat IS NOT NULL AND lng IS NOT NULL;
CREATE INDEX idx_stores_status     ON public.stores(verification_status);

-- inventory
CREATE INDEX idx_inventory_store   ON public.inventory(store_id);
CREATE INDEX idx_inventory_cat     ON public.inventory(category);

-- drops
CREATE INDEX idx_drops_store       ON public.drops(store_id);
CREATE INDEX idx_drops_status      ON public.drops(status);
CREATE INDEX idx_drops_drop_time   ON public.drops(drop_time);

-- drop_bottles
CREATE INDEX idx_drop_bottles_drop ON public.drop_bottles(drop_id);

-- claims
CREATE INDEX idx_claims_customer   ON public.claims(customer_id);
CREATE INDEX idx_claims_store      ON public.claims(store_id);
CREATE INDEX idx_claims_bottle     ON public.claims(drop_bottle_id);
CREATE INDEX idx_claims_status     ON public.claims(status);
CREATE INDEX idx_claims_expires    ON public.claims(expires_at)
  WHERE status = 'active';

-- wishlist
CREATE INDEX idx_wishlist_customer ON public.wishlist(customer_id);
CREATE INDEX idx_wishlist_category ON public.wishlist(category);

-- customer_preferences
CREATE INDEX idx_prefs_customer    ON public.customer_preferences(customer_id);
CREATE INDEX idx_prefs_category    ON public.customer_preferences(category);


-- ---------------------------------------------------------------------------
-- Helper: role lookup (SECURITY DEFINER bypasses RLS to avoid recursion)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS user_role
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.users WHERE id = auth.uid()
$$;

-- Helper: check if current user owns a store
CREATE OR REPLACE FUNCTION public.owns_store(store_uuid UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.stores
    WHERE id = store_uuid AND owner_id = auth.uid()
  )
$$;

-- Helper: check if current user has an active claim at a store
CREATE OR REPLACE FUNCTION public.has_active_claim_at(store_uuid UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.claims
    WHERE store_id = store_uuid
      AND customer_id = auth.uid()
      AND status = 'active'
  )
$$;

-- Helper: get the store_id for a drop
CREATE OR REPLACE FUNCTION public.drop_store_id(drop_uuid UUID)
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT store_id FROM public.drops WHERE id = drop_uuid
$$;

-- Helper: get the store_id for a drop_bottle
CREATE OR REPLACE FUNCTION public.bottle_store_id(bottle_uuid UUID)
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.store_id
  FROM public.drop_bottles db
  JOIN public.drops d ON d.id = db.drop_id
  WHERE db.id = bottle_uuid
$$;


-- ---------------------------------------------------------------------------
-- Trigger: sync auth.users → public.users on sign-up
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.users (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE((NEW.raw_user_meta_data->>'role')::user_role, 'customer')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();


-- ---------------------------------------------------------------------------
-- Trigger: auto-decrement quantity_remaining when a claim is inserted
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decrement_bottle_quantity()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.drop_bottles
  SET quantity_remaining = quantity_remaining - 1
  WHERE id = NEW.drop_bottle_id
    AND quantity_remaining > 0;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No bottles remaining for drop_bottle_id %', NEW.drop_bottle_id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_claim_created_decrement
  AFTER INSERT ON public.claims
  FOR EACH ROW EXECUTE FUNCTION public.decrement_bottle_quantity();


-- ---------------------------------------------------------------------------
-- Trigger: restore quantity_remaining when a claim is cancelled/expired
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restore_bottle_quantity()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only restore if transitioning away from 'active'
  IF OLD.status = 'active' AND NEW.status IN ('expired', 'failed') THEN
    UPDATE public.drop_bottles
    SET quantity_remaining = quantity_remaining + 1
    WHERE id = NEW.drop_bottle_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_claim_cancelled_restore
  AFTER UPDATE ON public.claims
  FOR EACH ROW EXECUTE FUNCTION public.restore_bottle_quantity();


-- ---------------------------------------------------------------------------
-- Trigger: auto-expire claims past their expires_at timestamp
-- (Called by a scheduled job; also enforced inline here via status check.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_stale_claims()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.claims
  SET status = 'expired'
  WHERE status = 'active'
    AND expires_at < now();
END;
$$;


-- ===========================================================================
-- Row Level Security
-- ===========================================================================
ALTER TABLE public.users                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stores               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drops                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drop_bottles         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claims               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wishlist             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_preferences ENABLE ROW LEVEL SECURITY;


-- ---------------------------------------------------------------------------
-- USERS policies
-- ---------------------------------------------------------------------------

-- Users can read their own profile.
CREATE POLICY "users: select own"
  ON public.users FOR SELECT
  TO authenticated
  USING (id = auth.uid());

-- Store owners can read basic info for customers who have claims at their store.
-- (Needed so store staff can identify who's picking up.)
CREATE POLICY "users: store owner reads claimants"
  ON public.users FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() = 'store_owner'
    AND EXISTS (
      SELECT 1 FROM public.claims c
      JOIN public.stores s ON s.id = c.store_id
      WHERE c.customer_id = users.id
        AND s.owner_id    = auth.uid()
    )
  );

-- Users can update only their own profile.
CREATE POLICY "users: update own"
  ON public.users FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- New rows are inserted only via the auth trigger (service role);
-- no direct INSERT from the client is allowed.


-- ---------------------------------------------------------------------------
-- STORES policies
-- ---------------------------------------------------------------------------

-- Store owners can see and manage their own store at all times.
CREATE POLICY "stores: owner full access"
  ON public.stores FOR ALL
  TO authenticated
  USING  (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- A customer may read a store's details ONLY once they hold an active claim
-- at that store. This keeps address/contact info gated.
CREATE POLICY "stores: visible to active claimants"
  ON public.stores FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() = 'customer'
    AND public.has_active_claim_at(id)
  );

-- Store owners (other stores) must not see each other's details.


-- ---------------------------------------------------------------------------
-- INVENTORY policies
-- ---------------------------------------------------------------------------

-- Inventory is fully private to the store owner — customers never see it.
CREATE POLICY "inventory: owner full access"
  ON public.inventory FOR ALL
  TO authenticated
  USING  (public.owns_store(store_id))
  WITH CHECK (public.owns_store(store_id));


-- ---------------------------------------------------------------------------
-- DROPS policies
-- ---------------------------------------------------------------------------

-- All authenticated users can read drops (browse upcoming / live drops).
CREATE POLICY "drops: read by all authenticated"
  ON public.drops FOR SELECT
  TO authenticated
  USING (true);

-- Only the store owner for this drop can insert / update / delete.
CREATE POLICY "drops: owner write access"
  ON public.drops FOR INSERT
  TO authenticated
  WITH CHECK (public.owns_store(store_id));

CREATE POLICY "drops: owner update"
  ON public.drops FOR UPDATE
  TO authenticated
  USING  (public.owns_store(store_id))
  WITH CHECK (public.owns_store(store_id));

CREATE POLICY "drops: owner delete"
  ON public.drops FOR DELETE
  TO authenticated
  USING (public.owns_store(store_id));


-- ---------------------------------------------------------------------------
-- DROP_BOTTLES policies
-- ---------------------------------------------------------------------------

-- Readable by all authenticated users (they need to see what's in a drop).
CREATE POLICY "drop_bottles: read by all authenticated"
  ON public.drop_bottles FOR SELECT
  TO authenticated
  USING (true);

-- Only the store owner of the parent drop can write.
CREATE POLICY "drop_bottles: owner insert"
  ON public.drop_bottles FOR INSERT
  TO authenticated
  WITH CHECK (public.owns_store(public.drop_store_id(drop_id)));

CREATE POLICY "drop_bottles: owner update"
  ON public.drop_bottles FOR UPDATE
  TO authenticated
  USING  (public.owns_store(public.drop_store_id(drop_id)))
  WITH CHECK (public.owns_store(public.drop_store_id(drop_id)));

CREATE POLICY "drop_bottles: owner delete"
  ON public.drop_bottles FOR DELETE
  TO authenticated
  USING (public.owns_store(public.drop_store_id(drop_id)));


-- ---------------------------------------------------------------------------
-- CLAIMS policies
-- ---------------------------------------------------------------------------

-- Customers can read only their own claims.
CREATE POLICY "claims: customer reads own"
  ON public.claims FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() = 'customer'
    AND customer_id = auth.uid()
  );

-- Store owners can read all claims belonging to their store.
CREATE POLICY "claims: store owner reads store claims"
  ON public.claims FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() = 'store_owner'
    AND public.owns_store(store_id)
  );

-- Customers can create claims (the application layer validates availability).
CREATE POLICY "claims: customer insert"
  ON public.claims FOR INSERT
  TO authenticated
  WITH CHECK (
    public.current_user_role() = 'customer'
    AND customer_id = auth.uid()
  );

-- Customers can update only their own claims (e.g. cancel before pickup).
-- Store owners can update claims at their store (e.g. mark picked_up).
CREATE POLICY "claims: customer updates own"
  ON public.claims FOR UPDATE
  TO authenticated
  USING (
    public.current_user_role() = 'customer'
    AND customer_id = auth.uid()
  )
  WITH CHECK (
    public.current_user_role() = 'customer'
    AND customer_id = auth.uid()
  );

CREATE POLICY "claims: store owner updates store claims"
  ON public.claims FOR UPDATE
  TO authenticated
  USING (
    public.current_user_role() = 'store_owner'
    AND public.owns_store(store_id)
  )
  WITH CHECK (
    public.current_user_role() = 'store_owner'
    AND public.owns_store(store_id)
  );

-- No hard deletes on claims — status transitions only.


-- ---------------------------------------------------------------------------
-- WISHLIST policies
-- ---------------------------------------------------------------------------

-- Customers can only see and manage their own wishlist.
CREATE POLICY "wishlist: customer full access"
  ON public.wishlist FOR ALL
  TO authenticated
  USING  (customer_id = auth.uid())
  WITH CHECK (customer_id = auth.uid());


-- ---------------------------------------------------------------------------
-- CUSTOMER_PREFERENCES policies
-- ---------------------------------------------------------------------------

-- Customers can only see and manage their own preferences.
CREATE POLICY "preferences: customer full access"
  ON public.customer_preferences FOR ALL
  TO authenticated
  USING  (customer_id = auth.uid())
  WITH CHECK (customer_id = auth.uid());


-- ===========================================================================
-- Grant usage to authenticated role
-- ===========================================================================
GRANT USAGE  ON SCHEMA public TO authenticated;

GRANT SELECT, INSERT, UPDATE        ON public.users                TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stores              TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory           TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.drops               TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.drop_bottles        TO authenticated;
GRANT SELECT, INSERT, UPDATE         ON public.claims              TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wishlist            TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_preferences TO authenticated;

GRANT EXECUTE ON FUNCTION public.current_user_role()         TO authenticated;
GRANT EXECUTE ON FUNCTION public.owns_store(UUID)            TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_active_claim_at(UUID)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.drop_store_id(UUID)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.bottle_store_id(UUID)       TO authenticated;
