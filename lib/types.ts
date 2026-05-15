// ─── User ────────────────────────────────────────────────────────────────────

export type UserRole = 'customer' | 'store';

export interface UserProfile {
  id: string;
  email: string;
  role: UserRole;
  display_name: string;
  avatar_url?: string;
  created_at: string;
}

// ─── Store ───────────────────────────────────────────────────────────────────

export interface Store {
  id: string;
  owner_id: string;
  name: string;
  description?: string;
  logo_url?: string;
  address: string;
  latitude: number;
  longitude: number;
  created_at: string;
}

// ─── Drop ────────────────────────────────────────────────────────────────────

export type DropStatus = 'scheduled' | 'active' | 'claimed' | 'expired';

export interface Drop {
  id: string;
  store_id: string;
  store?: Store;
  title: string;
  description?: string;
  image_url?: string;
  original_price: number;
  drop_price: number;
  quantity_total: number;
  quantity_remaining: number;
  status: DropStatus;
  available_from: string;
  available_until: string;
  pickup_deadline: string;
  created_at: string;
}

// ─── Claim ───────────────────────────────────────────────────────────────────

export type ClaimStatus = 'pending' | 'paid' | 'ready' | 'picked_up' | 'expired';

export interface Claim {
  id: string;
  drop_id: string;
  drop?: Drop;
  customer_id: string;
  status: ClaimStatus;
  qr_code: string;
  payment_intent_id?: string;
  claimed_at: string;
  picked_up_at?: string;
}

// ─── Wishlist ─────────────────────────────────────────────────────────────────

export interface WishlistItem {
  id: string;
  customer_id: string;
  store_id: string;
  store?: Store;
  created_at: string;
}

// ─── Inventory ───────────────────────────────────────────────────────────────

export interface InventoryItem {
  id: string;
  store_id: string;
  name: string;
  description?: string;
  image_url?: string;
  sku?: string;
  quantity: number;
  unit_cost: number;
  created_at: string;
}

// ─── Navigation ──────────────────────────────────────────────────────────────

export type AuthStackParamList = {
  login: undefined;
  'signup-customer': undefined;
  'signup-store': undefined;
};

export type CustomerStackParamList = {
  index: undefined;
  'drop/[id]': { id: string };
  claims: undefined;
  wishlist: undefined;
  profile: undefined;
};

export type StoreStackParamList = {
  index: undefined;
  drops: undefined;
  inventory: undefined;
  customers: undefined;
  pickup: undefined;
};
