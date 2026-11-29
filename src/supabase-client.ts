import { createClient, type User } from '@supabase/supabase-js';

export interface AuthUser {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  user_metadata?: Record<string, any>;
  requiresEmailConfirmation?: boolean;
  [key: string]: any;
}

let cachedConfig: { url: string; anonKey: string } | null = null;
let supabaseClient: any = null;
let latestSupabaseAccessToken: string | null = null;
const authListeners: Array<(user: AuthUser | null) => void> = [];

const SOUND_PREF_KEY = 'swiftmove_notif_sound_enabled';
const SEEN_NOTIFS_KEY = 'swiftmove_seen_notif_ids_v1';
let sharedAudioCtx: AudioContext | null = null;
let audioUnlockInstalled = false;
let pendingSoundKind: 'customer' | 'admin' | null = null;

export function consumeAuthRedirectError(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const searchParams = new URLSearchParams(window.location.search);
    const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
    const hashParams = new URLSearchParams(hashRaw);
    const errDesc = searchParams.get('error_description') || hashParams.get('error_description');
    const errCode = searchParams.get('error') || hashParams.get('error');
    if (errDesc || errCode) {
      if (searchParams.has('error') || searchParams.has('error_description') || searchParams.has('error_code')) {
        searchParams.delete('error');
        searchParams.delete('error_description');
        searchParams.delete('error_code');
        const qs = searchParams.toString();
        window.history.replaceState({}, document.title, window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
      }
      if (hashParams.has('error') || hashParams.has('error_description')) {
        window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
      }
      return decodeURIComponent(String(errDesc || errCode).replace(/\+/g, ' '));
    }
  } catch {}
  return null;
}

function normalizeAuthUser(raw: any, extras?: { requiresEmailConfirmation?: boolean }): AuthUser | null {
  if (!raw) return null;
  const uid = String(raw.uid || raw.id || '');
  if (!uid) return null;
  const email = String(raw.email || '');
  const displayName = String(
    raw.displayName ||
      raw.user_metadata?.full_name ||
      raw.user_metadata?.name ||
      (email ? email.split('@')[0] : 'Customer')
  );
  const emailVerified =
    typeof raw.emailVerified === 'boolean'
      ? raw.emailVerified
      : Boolean(raw.email_confirmed_at || raw.confirmed_at);

  return {
    ...raw,
    id: uid,
    uid,
    email,
    displayName,
    emailVerified,
    ...(extras || {}),
  };
}

export async function getSupabaseConfig(): Promise<{ url: string; anonKey: string }> {
  if (cachedConfig && cachedConfig.url && cachedConfig.anonKey) {
    return cachedConfig;
  }

  let url = '';
  let anonKey = '';

  // 1. Check synchronous runtime config injected by /api/config?format=js
  if (typeof window !== 'undefined' && (window as any).__SWIFTMOVE_CONFIG__) {
    const winCfg = (window as any).__SWIFTMOVE_CONFIG__;
    if (winCfg.supabaseUrl) url = String(winCfg.supabaseUrl);
    if (winCfg.supabaseAnonKey) anonKey = String(winCfg.supabaseAnonKey);
  }

  // 2. Check frontend/build environment variables if available
  if ((!url || !anonKey) && typeof process !== 'undefined' && process.env) {
    url =
      url ||
      process.env.SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.SUPABASE_PROJECT_URL ||
      '';
    anonKey =
      anonKey ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_KEY ||
      '';
  }

  // Clean out any placeholder strings before deciding whether to fetch
  if (url.includes('placeholder.supabase.co')) url = '';
  if (anonKey === 'placeholder-key') anonKey = '';

  // 3. Fetch from backend /api/config endpoint (with retry on transient startup/network error)
  if (!url || !anonKey) {
    for (let attempt = 0; attempt < 2 && (!url || !anonKey); attempt++) {
      try {
        const res = await fetch('/api/config', { cache: 'no-store', credentials: 'same-origin' });
        if (res.ok) {
          const cfg = await res.json();
          if (cfg?.supabaseUrl) url = String(cfg.supabaseUrl);
          if (cfg?.supabaseAnonKey) anonKey = String(cfg.supabaseAnonKey);
        }
      } catch (e) {
        console.warn('Unable to retrieve config from /api/config:', e);
      }
      if (url.includes('placeholder.supabase.co')) url = '';
      if (anonKey === 'placeholder-key') anonKey = '';
      if ((!url || !anonKey) && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  const finalConfig = { url: url.trim(), anonKey: anonKey.trim() };
  if (finalConfig.url && finalConfig.anonKey) {
    cachedConfig = finalConfig;
  }
  return finalConfig;
}

export async function getSupabase() {
  if (supabaseClient) return supabaseClient;
  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    supabaseClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }

  return supabaseClient;
}

const LOCAL_SESSION_KEY = 'swiftmove_session_v2';
const LEGACY_DEMO_KEY = 'swiftmove_auth_user';

function readLocalSession(): { token: string; user: AuthUser } | null {
  if (typeof window === 'undefined') return null;
  try {
    localStorage.removeItem(LEGACY_DEMO_KEY);
    const raw = localStorage.getItem(LOCAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const normalized = normalizeAuthUser(parsed?.user);
    if (parsed && typeof parsed.token === 'string' && normalized) {
      return { token: parsed.token, user: normalized };
    }
  } catch {}
  return null;
}

function writeLocalSession(session: { token: string; user: any } | null) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_DEMO_KEY);
    if (session) {
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(LOCAL_SESSION_KEY);
    }
  } catch {}
}

export async function subscribeAuth(cb: (user: AuthUser | null) => void): Promise<() => void> {
  authListeners.push(cb);

  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(LEGACY_DEMO_KEY);
    } catch {}
  }

  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    const sb = await getSupabase();

    let initialResolved = false;

    const { data: { subscription } } = sb.auth.onAuthStateChange((event: any, session: any) => {
      latestSupabaseAccessToken = session?.access_token || null;
      if (event === 'INITIAL_SESSION' && initialResolved) return;
      initialResolved = true;
      cb(normalizeAuthUser(session?.user));
    });

    sb.auth.getSession().then(({ data: { session } }: any) => {
      latestSupabaseAccessToken = session?.access_token || null;
      if (!initialResolved) {
        initialResolved = true;
        cb(normalizeAuthUser(session?.user));
      }
    });

    return () => {
      subscription.unsubscribe();
      const idx = authListeners.indexOf(cb);
      if (idx >= 0) authListeners.splice(idx, 1);
    };
  }

  // Local auth mode: validate any existing signed session against the server; never auto-login
  const existing = readLocalSession();
  if (existing) {
    try {
      const checkRes = await fetch('/api/portal?action=profile', {
        headers: { Authorization: `Bearer ${existing.token}` },
        cache: 'no-store',
      });
      if (checkRes.ok) {
        cb(existing.user);
      } else {
        writeLocalSession(null);
        cb(null);
      }
    } catch {
      writeLocalSession(null);
      cb(null);
    }
  } else {
    cb(null);
  }

  return () => {
    const idx = authListeners.indexOf(cb);
    if (idx >= 0) authListeners.splice(idx, 1);
  };
}

export async function signInWithGoogle(redirectTo?: string) {
  const targetRedirect = redirectTo || (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '');
  const { url, anonKey } = await getSupabaseConfig();

  if (!url || !anonKey) {
    throw new Error(
      'Google Sign-In requires configuring SUPABASE_URL and SUPABASE_ANON_KEY with the Google provider enabled in Supabase. Please sign in or create an account with email & password below.'
    );
  }

  const sb = await getSupabase();
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: targetRedirect,
    },
  });

  if (error) {
    throw error;
  }

  if (data?.url && typeof window !== 'undefined') {
    window.location.href = data.url;
  }
  return data;
}

export async function signInWithEmail(email: string, password: string): Promise<AuthUser> {
  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    const sb = await getSupabase();
    const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    const normalized = normalizeAuthUser(data.user);
    if (!normalized) throw new Error('Sign in failed');
    latestSupabaseAccessToken = data.session?.access_token || latestSupabaseAccessToken;
    await ensureCustomerProfile(normalized);
    return normalized;
  }

  const res = await fetch('/api/portal?action=auth-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password }),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  const normalized = normalizeAuthUser(data?.user);
  if (!res.ok || !data?.ok || !data?.token || !normalized) {
    const err: any = new Error(data?.error || 'Invalid email or password.');
    if (data?.code) err.code = data.code;
    throw err;
  }

  writeLocalSession({ token: data.token, user: normalized });
  authListeners.forEach((listener) => listener(normalized));
  return normalized;
}

export async function registerWithEmail(params: {
  displayName: string;
  email: string;
  password: string;
  company?: string;
  phone?: string;
}): Promise<AuthUser> {
  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    const sb = await getSupabase();
    const emailRedirectTo =
      typeof window !== 'undefined' ? window.location.origin + window.location.pathname : undefined;
    const { data, error } = await sb.auth.signUp({
      email: params.email.trim(),
      password: params.password,
      options: {
        emailRedirectTo,
        data: {
          full_name: params.displayName.trim(),
          company: params.company?.trim() || '',
          phone: params.phone?.trim() || '',
        },
      },
    });
    if (error) throw error;
    if (!data.user) throw new Error('Registration failed');

    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      const err: any = new Error('An account already exists with this email address. Switch to Sign In instead.');
      err.code = 'auth/email-already-in-use';
      throw err;
    }

    const requiresEmailConfirmation = !data.session;
    const normalized = normalizeAuthUser(data.user, { requiresEmailConfirmation })!;
    if (data.session) {
      latestSupabaseAccessToken = data.session.access_token || latestSupabaseAccessToken;
      await ensureCustomerProfile(normalized, {
        displayName: params.displayName,
        company: params.company,
        phone: params.phone,
      });
    }
    return normalized;
  }

  const res = await fetch('/api/portal?action=auth-register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: params.displayName.trim(),
      email: params.email.trim(),
      password: params.password,
      company: params.company?.trim() || '',
      phone: params.phone?.trim() || '',
    }),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  const normalized = normalizeAuthUser(data?.user);
  if (!res.ok || !data?.ok || !data?.token || !normalized) {
    const err: any = new Error(data?.error || 'Registration failed.');
    if (data?.code) err.code = data.code;
    throw err;
  }

  writeLocalSession({ token: data.token, user: normalized });
  authListeners.forEach((listener) => listener(normalized));
  return normalized;
}

export async function logoutUser(): Promise<void> {
  latestSupabaseAccessToken = null;
  const { url, anonKey } = await getSupabaseConfig();
  if (url && anonKey) {
    try {
      const sb = await getSupabase();
      if (sb) await sb.auth.signOut();
    } catch (e) {
      console.warn('Error signing out of Supabase:', e);
    }
  }

  writeLocalSession(null);

  authListeners.forEach((cb) => {
    try {
      cb(null);
    } catch (e) {
      console.error(e);
    }
  });
}

export async function getFreshIdToken(forceRefresh = false): Promise<string | null> {
  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    if (latestSupabaseAccessToken && !forceRefresh) {
      return latestSupabaseAccessToken;
    }
    const sb = await getSupabase();
    if (sb) {
      const { data: { session } } = await sb.auth.getSession();
      latestSupabaseAccessToken = session?.access_token || null;
      return latestSupabaseAccessToken;
    }
  }

  const session = readLocalSession();
  return session?.token || null;
}

export async function verifyAdminViaApi(): Promise<boolean> {
  const token = await getFreshIdToken();
  if (!token) return false;
  try {
    const resp = await fetch('/api/admin?action=verify', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    return Boolean(data?.ok && (data?.authorized || data?.admin));
  } catch {
    return false;
  }
}

export async function checkIsAdmin(user: AuthUser | User | null): Promise<boolean> {
  if (!user) return false;
  const email = (user.email || '').toLowerCase();
  if (email === 'petarh225@gmail.com' || email === 'peterarnold370@gmail.com') return true;
  return await verifyAdminViaApi();
}

export function generateCustomerCode(uid: string): string {
  if (!uid) return 'SM-GUEST';
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let h1 = 2166136261;
  let h2 = 3735928559;
  for (let i = 0; i < uid.length; i++) {
    const ch = uid.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2 ^ (ch + i * 17), 2246822519);
  }
  let code = '';
  let state = ((h1 >>> 0) ^ (h2 >>> 0)) >>> 0;
  for (let i = 0; i < 6; i++) {
    code += alphabet[state % alphabet.length];
    state = Math.imul(state ^ (h1 >>> (i * 3)), 2654435761) >>> 0;
  }
  return `SM-${code}`;
}

async function portalApiFetch<T = any>(action: string, options: RequestInit = {}): Promise<T> {
  const token = await getFreshIdToken();
  const headers: Record<string, string> = {
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (options.body && typeof options.body === 'string') {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`/api/portal?action=${encodeURIComponent(action)}`, {
    ...options,
    headers,
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = 'Portal request failed';
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error) msg = parsed.error;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

async function adminApiFetch<T = any>(action: string, options: RequestInit = {}): Promise<T> {
  const token = await getFreshIdToken();
  const headers: Record<string, string> = {
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (options.body && typeof options.body === 'string') {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`/api/admin?action=${encodeURIComponent(action)}`, {
    ...options,
    headers,
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = 'Admin request failed';
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error) msg = parsed.error;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

export async function ensureCustomerProfile(user: any, overrides?: any) {
  try {
    const res = await portalApiFetch('profile');
    if (res?.ok && res.profile) {
      if (overrides && (overrides.company || overrides.phone || overrides.displayName)) {
        await updateCustomerProfile(user.id || user.uid, overrides);
      }
      return res.profile;
    }
  } catch {}
  return {
    uid: user.id || user.uid,
    email: user.email,
    displayName: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Customer',
  };
}

export async function getCustomerProfile(uid: string) {
  try {
    const res = await portalApiFetch('profile');
    if (res?.ok) return res.profile;
  } catch {}
  return null;
}

export async function updateCustomerProfile(uid: string, updates: any) {
  await portalApiFetch('update-profile', {
    method: 'POST',
    body: JSON.stringify(updates),
  });
}

export async function lookupPublicTracking(ref: string) {
  const normalized = ref.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);
  if (!normalized) return null;
  try {
    const res = await fetch(`/api/track?ref=${encodeURIComponent(normalized)}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data?.shipment) return data.shipment;
    }
  } catch {}
  return null;
}

export async function listCustomerShipments(uid: string) {
  try {
    const res = await portalApiFetch('shipments');
    return res?.shipments || [];
  } catch {
    return [];
  }
}

export async function requestCustomerShipment(input: any) {
  const res = await portalApiFetch('request-shipment', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (res?.adminNotification) {
    void relayRealtimeBroadcast(res.adminNotification);
  }
  return res.shipment;
}

export async function listCustomerQuotes(uid: string) {
  try {
    const res = await portalApiFetch('quotes');
    return res?.quotes || [];
  } catch {
    return [];
  }
}

export async function submitQuoteToFirestore(input: any) {
  const res = await fetch('/api/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) throw new Error(data?.error || 'Failed to submit quote');
  if (data?.adminNotification) {
    void relayRealtimeBroadcast(data.adminNotification);
  }
  return data;
}

export async function listActiveWarehouses() {
  try {
    const res = await fetch('/api/portal?action=warehouses', { cache: 'no-store' });
    const data = await res.json();
    return data?.warehouses || [];
  } catch {
    return [];
  }
}

export async function listCustomerPackages(uid: string) {
  try {
    const res = await portalApiFetch('packages');
    return res?.packages || [];
  } catch {
    return [];
  }
}

export async function preAlertCustomerPackage(input: any) {
  const res = await portalApiFetch('pre-alert', {
    method: 'POST',
    body: JSON.stringify({
      warehouseId: input.warehouse.warehouseId,
      sellerTrackingNumber: input.sellerTrackingNumber,
      description: input.description,
      notes: input.notes,
    }),
  });
  if (res?.adminNotification) {
    void relayRealtimeBroadcast(res.adminNotification);
  }
  return res.pkg;
}

export async function listCustomerNotifications(uid: string) {
  try {
    const res = await portalApiFetch('notifications');
    return res?.notifications || [];
  } catch {
    return [];
  }
}

export async function markNotificationRead(notificationId: string) {
  await portalApiFetch('mark-notification-read', {
    method: 'POST',
    body: JSON.stringify({ notificationId }),
  });
}

export async function markAllNotificationsRead(notificationIds: string[]) {
  await portalApiFetch('mark-all-notifications-read', {
    method: 'POST',
    body: JSON.stringify({ notificationIds }),
  });
}

export async function loadSiteContent() {
  try {
    const res = await fetch('/api/portal?action=site-content', { cache: 'no-store' });
    const data = await res.json();
    return data?.content || null;
  } catch {
    return null;
  }
}

// Admin operations
export async function adminListAllShipments() {
  const res = await adminApiFetch('shipments');
  return res?.shipments || [];
}

export async function adminSaveShipment(shipment: any, isNew: boolean) {
  await adminApiFetch('save-shipment', {
    method: 'POST',
    body: JSON.stringify({ shipment, isNew }),
  });
}

export async function adminDeleteShipment(trackingNumber: string) {
  await adminApiFetch('delete-shipment', {
    method: 'POST',
    body: JSON.stringify({ trackingNumber }),
  });
}

export async function adminListAllCustomers() {
  const res = await adminApiFetch('customers');
  return res?.customers || [];
}

export async function adminSaveWarehouse(warehouse: any, isNew: boolean) {
  await adminApiFetch('save-warehouse', {
    method: 'POST',
    body: JSON.stringify({ warehouse, isNew }),
  });
}

export async function adminDeleteWarehouse(warehouseId: string) {
  await adminApiFetch('delete-warehouse', {
    method: 'POST',
    body: JSON.stringify({ warehouseId }),
  });
}

export async function adminSavePackage(pkg: any, isNew: boolean) {
  await adminApiFetch('save-package', {
    method: 'POST',
    body: JSON.stringify({ pkg, isNew }),
  });
}

export async function adminDeletePackage(packageCode: string) {
  await adminApiFetch('delete-package', {
    method: 'POST',
    body: JSON.stringify({ packageCode }),
  });
}

export async function adminListAllQuotes() {
  const res = await adminApiFetch('quotes');
  return res?.quotes || [];
}

export async function adminUpdateQuoteStatus(referenceId: string, status: string, quotedAmount?: string, adminNotes?: string) {
  await adminApiFetch('update-quote', {
    method: 'POST',
    body: JSON.stringify({ referenceId, status, quotedAmount, adminNotes }),
  });
}

export async function adminListAllWarehouses() {
  const res = await adminApiFetch('warehouses');
  return res?.warehouses || [];
}

export async function adminListAllPackages() {
  const res = await adminApiFetch('packages');
  return res?.packages || [];
}

export async function adminListAllNotifications() {
  try {
    const res = await adminApiFetch('notifications');
    return res?.notifications || [];
  } catch {
    return [];
  }
}

export async function adminMarkNotificationRead(notificationId: string) {
  await adminApiFetch('mark-notification-read', {
    method: 'POST',
    body: JSON.stringify({ notificationId }),
  });
}

export async function adminMarkAllNotificationsRead(notificationIds: string[] = []) {
  await adminApiFetch('mark-all-notifications-read', {
    method: 'POST',
    body: JSON.stringify({ notificationIds }),
  });
}

export async function adminSendNotification(input: any) {
  await adminApiFetch('send-notification', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function adminSaveSiteContent(content: any) {
  await adminApiFetch('save-site-content', {
    method: 'POST',
    body: JSON.stringify(content),
  });
}

// --- Pickup Billing & Official Invoices ---

export function normalizeCurrency(raw?: string | null): string {
  const code = String(raw || 'GHS').trim().toUpperCase();
  return code === 'USD' || code === 'GHS' ? code : 'GHS';
}

export function computeItemFeeCents(item: {
  feeCents?: number | null;
  weightKg?: number | null;
  itemType?: 'package' | 'shipment';
}): number {
  const configured = Number(item?.feeCents) || 0;
  if (configured > 0) return Math.round(configured);
  const weight = Math.max(1, Number(item?.weightKg) || 1);
  if (item?.itemType === 'shipment') {
    return Math.min(2500000, Math.max(25000, Math.round(weight * 4500)));
  }
  return Math.min(1500000, Math.max(15000, Math.round(10000 + weight * 6500)));
}

export function computeServiceFeeCents(subtotalCents: number): number {
  if (subtotalCents <= 0) return 0;
  return Math.round(subtotalCents * 0.015);
}

export function formatMoneyCents(amountCents: number, currency = 'GHS'): string {
  const cur = normalizeCurrency(currency);
  const amount = (Number(amountCents) || 0) / 100;
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${cur} ${formatted}`;
}

export async function listCustomerInvoices() {
  try {
    const res = await portalApiFetch('invoices');
    return res?.invoices || [];
  } catch {
    return [];
  }
}

export async function submitCustomerPickupPayment(payload: {
  items: Array<{ type: 'package' | 'shipment'; code: string }>;
  paymentMethod: string;
  customerPhone?: string;
  pickupSchedule?: string;
  pickupNotes?: string;
}) {
  const res = await portalApiFetch('submit-pickup-payment', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (res?.adminNotification) {
    void relayRealtimeBroadcast(res.adminNotification);
  }
  return res.invoice;
}

export async function adminListInvoices() {
  const res = await adminApiFetch('invoices');
  return res?.invoices || [];
}

export async function adminConfirmPayment(invoiceNumber: string) {
  const res = await adminApiFetch('confirm-payment', {
    method: 'POST',
    body: JSON.stringify({ invoiceNumber }),
  });
  if (res?.notification) {
    void relayRealtimeBroadcast(res.notification);
  }
  return res.invoice;
}

export async function adminRejectPayment(invoiceNumber: string, reason: string) {
  const res = await adminApiFetch('reject-payment', {
    method: 'POST',
    body: JSON.stringify({ invoiceNumber, reason }),
  });
  if (res?.notification) {
    void relayRealtimeBroadcast(res.notification);
  }
  return res.invoice;
}

export async function adminCreateInvoice(payload: any) {
  const res = await adminApiFetch('create-invoice', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (res?.notification) {
    void relayRealtimeBroadcast(res.notification);
  }
  return res.invoice;
}

export function formatTimestamp(ts: any) {
  if (!ts) return 'Recent';
  try {
    const d = new Date(ts);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
  } catch {}
  return String(ts);
}

export const PACKAGE_STATUS_PROGRESS: Record<string, number> = {
  'Expected at Warehouse': 10,
  'Received at Warehouse': 30,
  'Processing for Dispatch': 50,
  'In Transit': 70,
  'Customs Clearance': 85,
  'Out for Delivery': 95,
  'Delivered': 100,
};

// --- Real-Time Notification Sound & WebSocket / Supabase Realtime Engine ---

export function isNotificationSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(SOUND_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function ensureAudioUnlocked() {
  if (typeof window === 'undefined' || audioUnlockInstalled) return;
  audioUnlockInstalled = true;

  const unlock = () => {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (pendingSoundKind) {
            const kind = pendingSoundKind;
            pendingSoundKind = null;
            void playNotificationSound(kind);
          }
        })
        .catch(() => {});
    } else if (pendingSoundKind) {
      const kind = pendingSoundKind;
      pendingSoundKind = null;
      void playNotificationSound(kind);
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('click', unlock, { passive: true });
}

export async function playNotificationSound(kind: 'customer' | 'admin' = 'customer'): Promise<boolean> {
  if (!isNotificationSoundEnabled()) return false;
  ensureAudioUnlocked();

  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      pendingSoundKind = kind;
      return false;
    }
  }

  if (ctx.state !== 'running') {
    pendingSoundKind = kind;
    return false;
  }

  try {
    const now = ctx.currentTime;
    const notes =
      kind === 'admin'
        ? [
            { freq: 659.25, delay: 0, duration: 0.14 },
            { freq: 987.77, delay: 0.11, duration: 0.16 },
            { freq: 1318.51, delay: 0.22, duration: 0.24 },
          ]
        : [
            { freq: 587.33, delay: 0, duration: 0.14 },
            { freq: 783.99, delay: 0.11, duration: 0.16 },
            { freq: 1046.5, delay: 0.22, duration: 0.26 },
          ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.delay);

      gain.gain.setValueAtTime(0.0001, now + note.delay);
      gain.gain.exponentialRampToValueAtTime(0.18, now + note.delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.delay + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.delay);
      osc.stop(now + note.delay + note.duration + 0.02);
    }
    pendingSoundKind = null;
    return true;
  } catch {
    return false;
  }
}

export function setNotificationSoundEnabled(
  enabled: boolean,
  previewRole: 'customer' | 'admin' = 'customer'
): boolean {
  if (typeof window === 'undefined') return enabled;
  try {
    localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
  } catch {}
  if (enabled) {
    void playNotificationSound(previewRole);
  } else {
    pendingSoundKind = null;
  }
  return enabled;
}

type RealtimeAudience = 'customer' | 'admin';

export interface RealtimeNotificationEvent {
  notification: {
    notificationId: string;
    customerUid: string;
    title: string;
    message: string;
    packageCode?: string | null;
    read?: boolean;
    createdAt?: string | Date;
  };
  audience: RealtimeAudience;
}

const realtimeSubscribers = new Set<(event: RealtimeNotificationEvent) => void>();
const statsSubscribers = new Set<(content: any) => void>();
let realtimeStarted = false;
let authStateInitialized = false;
let realtimeActiveUser: AuthUser | null = null;
let realtimeIsAdmin = false;
let realtimeWs: WebSocket | null = null;
let realtimeWsMode: 'none' | 'public' | 'auth' = 'none';
let realtimeWsReconnectTimer: any = null;
let realtimeWsPingTimer: any = null;
let realtimeWsAttempts = 0;
let realtimeWsSupported = true;
let realtimeChannel: any = null;
let seenLoaded = false;
const seenNotificationIds = new Set<string>();
const initialSeededAudiences = new Set<string>();

function loadSeenNotificationIds() {
  if (seenLoaded || typeof window === 'undefined') return;
  seenLoaded = true;
  try {
    const raw = sessionStorage.getItem(SEEN_NOTIFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.slice(-200).forEach((id) => seenNotificationIds.add(String(id)));
      }
    }
  } catch {}
}

function saveSeenNotificationId(id: string) {
  if (!id) return;
  loadSeenNotificationIds();
  seenNotificationIds.add(id);
  if (typeof window === 'undefined') return;
  try {
    const list = Array.from(seenNotificationIds).slice(-200);
    sessionStorage.setItem(SEEN_NOTIFS_KEY, JSON.stringify(list));
  } catch {}
}

function escToast(s: any): string {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] || c));
}

export function showSiteNotificationToast(event: RealtimeNotificationEvent) {
  if (typeof document === 'undefined') return;
  let stack = document.getElementById('sm-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'sm-toast-stack';
    stack.className = 'sm-toast-stack';
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }

  const { notification, audience } = event;
  const targetHref = audience === 'admin' ? '/admin' : '/portal';
  const toast = document.createElement('div');
  toast.className = `sm-toast ${audience === 'admin' ? 'sm-toast-admin' : ''}`;
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <div class="sm-toast-body">
      <div class="sm-toast-kicker">${audience === 'admin' ? 'Operations Alert' : 'Live Update'}</div>
      <strong class="sm-toast-title">${escToast(notification.title)}</strong>
      <p class="sm-toast-msg">${escToast(notification.message)}</p>
    </div>
    <div class="sm-toast-actions">
      <a class="btn sm" href="${targetHref}">View</a>
      <button type="button" class="sm-toast-close" aria-label="Dismiss notification">&times;</button>
    </div>
  `;

  const removeToast = () => {
    toast.classList.add('sm-toast-out');
    setTimeout(() => toast.remove(), 220);
  };

  toast.querySelector('.sm-toast-close')?.addEventListener('click', removeToast);
  stack.prepend(toast);

  // Cap stack at 4 visible toasts
  while (stack.children.length > 4) {
    stack.lastElementChild?.remove();
  }

  setTimeout(removeToast, 9500);
}

function dispatchIncomingNotification(notification: any, audience: RealtimeAudience, playAudio = true) {
  if (!notification || !notification.notificationId) return;
  loadSeenNotificationIds();
  if (seenNotificationIds.has(notification.notificationId)) return;
  saveSeenNotificationId(notification.notificationId);

  const event: RealtimeNotificationEvent = { notification, audience };
  if (playAudio) {
    void playNotificationSound(audience);
  }
  showSiteNotificationToast(event);

  realtimeSubscribers.forEach((cb) => {
    try {
      cb(event);
    } catch (err) {
      console.error('Notification subscriber error:', err);
    }
  });
}

function dispatchSiteStatsUpdate(content: any) {
  if (!content || typeof content !== 'object') return;
  statsSubscribers.forEach((cb) => {
    try {
      cb(content);
    } catch (err) {
      console.error('Site stats subscriber error:', err);
    }
  });
}

async function syncServerNotifications(seedOnly = false) {
  if (!realtimeActiveUser) return;
  loadSeenNotificationIds();
  const uid = realtimeActiveUser.uid || realtimeActiveUser.id;
  if (!uid) return;

  try {
    const customerList = await listCustomerNotifications(uid);
    const seedKey = `customer:${uid}`;
    const isInitialSeed = seedOnly && !initialSeededAudiences.has(seedKey);
    for (const n of customerList) {
      if (!n?.notificationId) continue;
      if (isInitialSeed || n.read) {
        saveSeenNotificationId(n.notificationId);
      } else if (!seenNotificationIds.has(n.notificationId)) {
        dispatchIncomingNotification(n, 'customer', true);
      }
    }
    initialSeededAudiences.add(seedKey);
  } catch {}

  if (realtimeIsAdmin) {
    try {
      const adminList = await adminListAllNotifications();
      const seedKey = `admin:${uid}`;
      const isInitialSeed = seedOnly && !initialSeededAudiences.has(seedKey);
      for (const n of adminList) {
        if (!n?.notificationId) continue;
        if (isInitialSeed || n.read) {
          saveSeenNotificationId(n.notificationId);
        } else if (!seenNotificationIds.has(n.notificationId)) {
          dispatchIncomingNotification(n, 'admin', true);
        }
      }
      initialSeededAudiences.add(seedKey);
    } catch {}
  }
}

function cleanupRealtimeConnections() {
  if (realtimeWsReconnectTimer) {
    clearTimeout(realtimeWsReconnectTimer);
    realtimeWsReconnectTimer = null;
  }
  if (realtimeWsPingTimer) {
    clearInterval(realtimeWsPingTimer);
    realtimeWsPingTimer = null;
  }
  if (realtimeWs) {
    try {
      realtimeWs.onclose = null;
      realtimeWs.onerror = null;
      realtimeWs.onmessage = null;
      realtimeWs.close();
    } catch {}
    realtimeWs = null;
  }
  realtimeWsMode = 'none';
  if (realtimeChannel && supabaseClient) {
    try {
      void supabaseClient.removeChannel(realtimeChannel);
    } catch {}
    realtimeChannel = null;
  }
}

async function connectLocalWebSocket() {
  if (typeof window === 'undefined' || !realtimeWsSupported) return;
  const hasStatsInterest = statsSubscribers.size > 0;
  if (!realtimeActiveUser && !hasStatsInterest) return;

  const token = realtimeActiveUser ? await getFreshIdToken(false).catch(() => null) : null;
  const desiredMode: 'auth' | 'public' | null = token ? 'auth' : hasStatsInterest ? 'public' : null;
  if (!desiredMode) return;

  if (realtimeWs && (realtimeWs.readyState === WebSocket.OPEN || realtimeWs.readyState === WebSocket.CONNECTING)) {
    if (realtimeWsMode === 'public' && desiredMode === 'auth' && token && realtimeWs.readyState === WebSocket.OPEN) {
      try {
        realtimeWsMode = 'auth';
        realtimeWs.send(JSON.stringify({ type: 'auth', token }));
      } catch {}
    }
    return;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/ws/notifications`;

  let opened = false;
  try {
    const ws = new WebSocket(wsUrl);
    realtimeWs = ws;
    realtimeWsMode = desiredMode;

    ws.onopen = () => {
      opened = true;
      realtimeWsAttempts = 0;
      if (desiredMode === 'auth' && token) {
        ws.send(JSON.stringify({ type: 'auth', token }));
      } else {
        ws.send(JSON.stringify({ type: 'subscribe:public' }));
      }
      if (realtimeWsPingTimer) clearInterval(realtimeWsPingTimer);
      realtimeWsPingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
    };

    ws.onmessage = (msgEvent) => {
      try {
        const data = JSON.parse(String(msgEvent.data));
        if (!data || typeof data !== 'object') return;
        if (data.type === 'auth:ok') {
          void syncServerNotifications(false);
          return;
        }
        if (data.type === 'stats:updated' && data.content) {
          dispatchSiteStatsUpdate(data.content);
          return;
        }
        if (data.type === 'notification:created' && data.notification && realtimeActiveUser) {
          const audience: RealtimeAudience =
            data.audience === 'admin' || data.notification.customerUid === '__ADMIN__' ? 'admin' : 'customer';
          dispatchIncomingNotification(data.notification, audience, true);
        }
      } catch {}
    };

    ws.onerror = () => {
      // Handled in onclose
    };

    ws.onclose = () => {
      if (realtimeWsPingTimer) {
        clearInterval(realtimeWsPingTimer);
        realtimeWsPingTimer = null;
      }
      if (realtimeWs === ws) {
        realtimeWs = null;
        realtimeWsMode = 'none';
      }
      if (!realtimeActiveUser && statsSubscribers.size === 0) return;

      realtimeWsAttempts += 1;
      if (!opened && realtimeWsAttempts >= 2) {
        // Serverless host without WS upgrade (e.g. Vercel): stop WS retries and rely on Supabase Realtime
        realtimeWsSupported = false;
        return;
      }

      const delay = Math.min(15000, 1500 * Math.pow(2, Math.min(realtimeWsAttempts - 1, 3)));
      realtimeWsReconnectTimer = setTimeout(() => {
        void connectLocalWebSocket();
      }, delay);
    };
  } catch {
    realtimeWsSupported = false;
  }
}

async function connectSupabaseRealtimeChannel() {
  if (!realtimeActiveUser && statsSubscribers.size === 0) return;
  const { url, anonKey } = await getSupabaseConfig();
  if (!url || !anonKey) return;

  const sb = await getSupabase();
  if (!sb || (!realtimeActiveUser && statsSubscribers.size === 0)) return;
  if (realtimeChannel) return;

  try {
    realtimeChannel = sb
      .channel('swiftmove-notifications', {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'notification:created' }, (msg: any) => {
        const payload = msg?.payload;
        if (!payload || !realtimeActiveUser) return;
        const myUid = realtimeActiveUser.uid || realtimeActiveUser.id;
        const matchesCustomer = payload.audience === 'customer' && payload.targetUid === myUid;
        const matchesAdmin = payload.audience === 'admin' && realtimeIsAdmin;
        if (!matchesCustomer && !matchesAdmin) return;
        void syncServerNotifications(false);
      })
      .on('broadcast', { event: 'stats:updated' }, (msg: any) => {
        const content = msg?.payload?.content || msg?.payload;
        if (content && typeof content === 'object') {
          dispatchSiteStatsUpdate(content);
        }
      })
      .subscribe();
  } catch {}
}

async function broadcastEventToSupabaseChannel(event: string, payload: any) {
  try {
    if (realtimeChannel) {
      await realtimeChannel.send({
        type: 'broadcast',
        event,
        payload,
      });
      return;
    }
    const { url, anonKey } = await getSupabaseConfig();
    if (!url || !anonKey) return;
    const sb = await getSupabase();
    if (!sb) return;
    const tempChannel = sb.channel('swiftmove-notifications');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1500);
      tempChannel.subscribe(async (status: string) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timer);
          try {
            await tempChannel.send({
              type: 'broadcast',
              event,
              payload,
            });
          } catch {}
          try {
            await sb.removeChannel(tempChannel);
          } catch {}
          resolve();
        }
      });
    });
  } catch {}
}

export async function relayRealtimeBroadcast(notification: any) {
  if (!notification) return;
  const isAdminNotif = notification.customerUid === '__ADMIN__';
  const payload = {
    notificationId: notification.notificationId,
    audience: isAdminNotif ? 'admin' : 'customer',
    targetUid: notification.customerUid,
    title: notification.title,
  };
  await broadcastEventToSupabaseChannel('notification:created', payload);
}

export async function relaySiteStatsBroadcast(content: any) {
  if (!content || typeof content !== 'object') return;
  await broadcastEventToSupabaseChannel('stats:updated', content);
}

export function subscribeSiteStatsUpdates(onStats: (content: any) => void): () => void {
  if (typeof onStats === 'function') {
    statsSubscribers.add(onStats);
  }
  startRealtimeNotifications();

  if (authStateInitialized) {
    void connectLocalWebSocket();
    void connectSupabaseRealtimeChannel();
  }

  return () => {
    if (typeof onStats === 'function') {
      statsSubscribers.delete(onStats);
    }
  };
}

export function startRealtimeNotifications(onNotification?: (event: RealtimeNotificationEvent) => void): () => void {
  if (onNotification) {
    realtimeSubscribers.add(onNotification);
  }
  ensureAudioUnlocked();

  if (!realtimeStarted && typeof window !== 'undefined') {
    realtimeStarted = true;

    window.addEventListener('focus', () => {
      if (realtimeActiveUser) void syncServerNotifications(false);
    });
    window.addEventListener('online', () => {
      if (realtimeActiveUser || statsSubscribers.size > 0) {
        void connectLocalWebSocket();
        void connectSupabaseRealtimeChannel();
      }
      if (realtimeActiveUser) {
        void syncServerNotifications(false);
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && realtimeActiveUser) {
        void syncServerNotifications(false);
      }
    });

    void subscribeAuth(async (user) => {
      authStateInitialized = true;
      realtimeActiveUser = user;
      if (!user) {
        realtimeIsAdmin = false;
        cleanupRealtimeConnections();
        if (statsSubscribers.size > 0) {
          await connectLocalWebSocket();
          await connectSupabaseRealtimeChannel();
        }
        return;
      }

      realtimeIsAdmin = await checkIsAdmin(user).catch(() => false);
      if (realtimeIsAdmin) {
        realtimeIsAdmin = await verifyAdminViaApi().catch(() => false);
      }

      await syncServerNotifications(true);
      await connectLocalWebSocket();
      await connectSupabaseRealtimeChannel();
    });
  }

  return () => {
    if (onNotification) {
      realtimeSubscribers.delete(onNotification);
    }
  };
}

export function getCurrentAuthUser(): AuthUser | null {
  return realtimeActiveUser;
}
