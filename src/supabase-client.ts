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
  if (!res.ok) throw new Error('Failed to submit quote');
  return res.json();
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
