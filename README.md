# Burbo

A React Native Expo app for connecting local stores with customers through time-limited food/product drops.

## Tech Stack

| Package | Purpose |
|---|---|
| Expo SDK 54 + Expo Router | Navigation (file-based routing) |
| Supabase | Auth, database, real-time |
| Stripe React Native | Payments |
| NativeWind v4 | Tailwind CSS styling |
| React Native Reanimated | Animations |
| expo-camera | QR code scanning |
| expo-notifications | Push notifications |
| expo-location | Geolocation |

## Project Structure

```
app/
  _layout.tsx            Root layout (StripeProvider, Supabase auth)
  (auth)/
    login.tsx
    signup-customer.tsx
    signup-store.tsx
  (customer)/
    _layout.tsx          Tab navigator
    index.tsx            Home feed – active drops
    drop/[id].tsx        Drop detail + Stripe payment
    claims.tsx           Customer's claimed drops + QR codes
    wishlist.tsx         Followed stores
    profile.tsx
  (store)/
    _layout.tsx          Tab navigator
    index.tsx            Dashboard with stats
    drops.tsx            Manage drops
    inventory.tsx        Manage inventory
    customers.tsx        Customer list
    pickup.tsx           QR scanner for pickup confirmation
components/
  Button.tsx             Reusable button
lib/
  supabase.ts            Supabase client
  stripe.ts              Stripe helpers
  types.ts               Shared TypeScript types
```

## Getting Started

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and fill in your keys:

```bash
cp .env.example .env
```

```env
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_your-stripe-key
EXPO_PUBLIC_API_URL=https://your-api.example.com
```

### 3. Set up Supabase

Create the following tables in your Supabase project:

**profiles** — created automatically via auth trigger
```sql
create table profiles (
  id uuid references auth.users primary key,
  display_name text,
  email text,
  role text check (role in ('customer', 'store')),
  avatar_url text,
  created_at timestamptz default now()
);
```

**stores**
```sql
create table stores (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references profiles(id),
  name text not null,
  description text,
  logo_url text,
  address text not null,
  latitude float8 not null default 0,
  longitude float8 not null default 0,
  created_at timestamptz default now()
);
```

**drops**
```sql
create table drops (
  id uuid primary key default gen_random_uuid(),
  store_id uuid references stores(id) on delete cascade,
  title text not null,
  description text,
  image_url text,
  original_price numeric not null,
  drop_price numeric not null,
  quantity_total int not null,
  quantity_remaining int not null,
  status text check (status in ('scheduled','active','claimed','expired')) default 'scheduled',
  available_from timestamptz not null,
  available_until timestamptz not null,
  pickup_deadline timestamptz not null,
  created_at timestamptz default now()
);
```

**claims**
```sql
create table claims (
  id uuid primary key default gen_random_uuid(),
  drop_id uuid references drops(id) on delete cascade,
  customer_id uuid references profiles(id),
  status text check (status in ('pending','paid','ready','picked_up','expired')) default 'pending',
  qr_code text unique not null,
  payment_intent_id text,
  claimed_at timestamptz default now(),
  picked_up_at timestamptz
);
```

**wishlist**
```sql
create table wishlist (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references profiles(id),
  store_id uuid references stores(id) on delete cascade,
  created_at timestamptz default now(),
  unique(customer_id, store_id)
);
```

**inventory**
```sql
create table inventory (
  id uuid primary key default gen_random_uuid(),
  store_id uuid references stores(id) on delete cascade,
  name text not null,
  description text,
  image_url text,
  sku text,
  quantity int not null default 0,
  unit_cost numeric not null default 0,
  created_at timestamptz default now()
);
```

### 4. Set up Stripe backend

The app calls `EXPO_PUBLIC_API_URL/payments/create-intent` to create a `PaymentIntent`. Your backend should:

1. Receive `{ amount, currency }` in the request body
2. Create a Stripe `PaymentIntent` server-side using your secret key
3. Return `{ clientSecret }` in the response

### 5. Run the app

```bash
# iOS simulator (macOS only)
npm run ios

# Android emulator
npm run android

# Web
npm run web
```

## Push Notifications

To enable push notifications, register device tokens via `expo-notifications` and store them in a `push_tokens` table, then trigger them from your backend or Supabase Edge Functions when a new drop goes live.

## Deep Linking

The app scheme is `burbo://`. Expo Router handles deep links automatically based on the file structure.
