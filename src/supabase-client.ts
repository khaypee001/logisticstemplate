import { createClient, type User } from '@supabase/supabase-js';

let cachedConfig: { url: string; anonKey: string } | null = null;
let supabaseClient: any = null;
const authListeners: Array<(user: User | null) => void> = [];

export async function getSupabaseConfig(): Promise<{ url: string; anonKey: string }> {
  if (cachedConfig) return cachedConfig;

  let url = '';
  let anonKey = '';

  // 1. Check frontend/build environment variables if available
  if (typeof process !== 'undefined' && process.env) {
    url =
      process.env.SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.SUPABASE_PROJECT_URL ||
      '';
    anonKey =
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_KEY ||
      '';
  }

  // 2. Fetch from backend /api/config endpoint
  if (!url || !anonKey) {
    try {
      const res = await fetch('/api/config', { cache: 'no-store' });
      if (res.ok) {
        const cfg = await res.json();
        if (cfg.supabaseUrl) url = cfg.supabaseUrl;
        if (cfg.supabaseAnonKey) anonKey = cfg.supabaseAnonKey;
      }
    } catch (e) {
      console.warn('Unable to retrieve config from /api/config:', e);
    }
  }

  // Clean out any placeholder strings
  if (url.includes('placeholder.supabase.co')) {
    url = '';
  }
  if (anonKey === 'placeholder-key') {
    anonKey = '';
  }

  cachedConfig = { url: url.trim(), anonKey: anonKey.trim() };
  return cachedConfig;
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

export async function subscribeAuth(cb: (user: User | null) => void): Promise<() => void> {
  authListeners.push(cb);

  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    const sb = await getSupabase();

    // Handle PKCE code exchange if present in query string
    if (typeof window !== 'undefined' && window.location.search.includes('code=')) {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      if (code) {
        try {
          await sb.auth.exchangeCodeForSession(code);
          const cleanUrl = window.location.pathname + window.location.hash;
          window.history.replaceState({}, document.title, cleanUrl);
        } catch (err) {
          console.error('Error exchanging OAuth code for session:', err);
        }
      }
    }

    // Clean URL hash if OAuth access token was detected in URL
    if (typeof window !== 'undefined' && window.location.hash.includes('access_token=')) {
      setTimeout(() => {
        if (window.location.hash.includes('access_token=')) {
          window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
        }
      }, 600);
    }

    sb.auth.getSession().then(({ data: { session } }: any) => {
      cb(session?.user ?? null);
    });

    const { data: { subscription } } = sb.auth.onAuthStateChange((_event: any, session: any) => {
      cb(session?.user ?? null);
    });

    return () => {
      subscription.unsubscribe();
      const idx = authListeners.indexOf(cb);
      if (idx >= 0) authListeners.splice(idx, 1);
    };
  }

  // Local / demo preview session
  let storedUser: any = null;
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem('swiftmove_auth_user');
      if (raw) storedUser = JSON.parse(raw);
    } catch {}
  }

  cb(storedUser);

  return () => {
    const idx = authListeners.indexOf(cb);
    if (idx >= 0) authListeners.splice(idx, 1);
  };
}

export async function signInWithGoogle(redirectTo?: string) {
  const targetRedirect = redirectTo || (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '');
  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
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

  // Seamless fallback for local preview environments when external Supabase is not configured:
  // Automatically provisions the appropriate demo session based on target page
  const isAdminLogin =
    targetRedirect.includes('/admin') ||
    (typeof window !== 'undefined' && window.location.pathname.includes('/admin'));

  const demoEmail = isAdminLogin ? 'petarh225@gmail.com' : 'customer@swiftmovelogistics.com';
  const demoName = isAdminLogin ? 'Lead Administrator' : 'Google Account Customer';
  const demoUid = isAdminLogin ? 'eQbKunwSRzLN16KK33PRQmMnqBD3' : 'g-customer-01';

  const mockUser: any = {
    id: demoUid,
    uid: demoUid,
    email: demoEmail,
    email_confirmed_at: new Date().toISOString(),
    user_metadata: {
      full_name: demoName,
      name: demoName,
    },
    app_metadata: {
      provider: 'google',
    },
  };

  if (typeof window !== 'undefined') {
    localStorage.setItem('swiftmove_auth_user', JSON.stringify(mockUser));
  }

  authListeners.forEach((listener) => {
    try {
      listener(mockUser);
    } catch (e) {
      console.error(e);
    }
  });

  return { provider: 'google', url: targetRedirect };
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    const sb = await getSupabase();
    const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    if (!data.user) throw new Error('Sign in failed');
    await ensureCustomerProfile(data.user);
    return data.user;
  }

  // Local fallback
  const cleanEmail = email.trim();
  const isAdmin = cleanEmail.toLowerCase() === 'petarh225@gmail.com' || cleanEmail.toLowerCase() === 'peterarnold370@gmail.com';
  const mockUser: any = {
    id: isAdmin ? 'eQbKunwSRzLN16KK33PRQmMnqBD3' : `usr-${Math.random().toString(36).slice(2, 10)}`,
    uid: isAdmin ? 'eQbKunwSRzLN16KK33PRQmMnqBD3' : `usr-${Math.random().toString(36).slice(2, 10)}`,
    email: cleanEmail,
    user_metadata: {
      full_name: cleanEmail.split('@')[0],
      name: cleanEmail.split('@')[0],
    },
  };

  if (typeof window !== 'undefined') {
    localStorage.setItem('swiftmove_auth_user', JSON.stringify(mockUser));
  }

  authListeners.forEach((listener) => listener(mockUser));
  await ensureCustomerProfile(mockUser);
  return mockUser;
}

export async function registerWithEmail(params: {
  displayName: string;
  email: string;
  password: string;
  company?: string;
  phone?: string;
}): Promise<User> {
  const { url, anonKey } = await getSupabaseConfig();

  if (url && anonKey) {
    const sb = await getSupabase();
    const { data, error } = await sb.auth.signUp({
      email: params.email.trim(),
      password: params.password,
      options: {
        data: {
          full_name: params.displayName.trim(),
          company: params.company?.trim() || '',
          phone: params.phone?.trim() || '',
        },
      },
    });
    if (error) throw error;
    if (!data.user) throw new Error('Registration failed');
    await ensureCustomerProfile(data.user, {
      displayName: params.displayName,
      company: params.company,
      phone: params.phone,
    });
    return data.user;
  }

  // Local fallback
  const mockUser: any = {
    id: `usr-${Math.random().toString(36).slice(2, 10)}`,
    uid: `usr-${Math.random().toString(36).slice(2, 10)}`,
    email: params.email.trim(),
    user_metadata: {
      full_name: params.displayName.trim(),
      company: params.company?.trim() || '',
      phone: params.phone?.trim() || '',
    },
  };

  if (typeof window !== 'undefined') {
    localStorage.setItem('swiftmove_auth_user', JSON.stringify(mockUser));
  }

  authListeners.forEach((listener) => listener(mockUser));
  await ensureCustomerProfile(mockUser, {
    displayName: params.displayName,
    company: params.company,
    phone: params.phone,
  });
  return mockUser;
}

export async function logoutUser(): Promise<void> {
  const { url, anonKey } = await getSupabaseConfig();
  if (url && anonKey) {
    try {
      const sb = await getSupabase();
      if (sb) await sb.auth.signOut();
    } catch (e) {
      console.warn('Error signing out of Supabase:', e);
    }
  }

  if (typeof window !== 'undefined') {
    localStorage.removeItem('swiftmove_auth_user');
  }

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
    const sb = await getSupabase();
    if (sb) {
      const { data: { session } } = await sb.auth.getSession();
      return session?.access_token || null;
    }
  }

  if (typeof window !== 'undefined') {
    const raw = localStorage.getItem('swiftmove_auth_user');
    if (raw) {
      try {
        const u = JSON.parse(raw);
        return 'demo-' + btoa(JSON.stringify(u));
      } catch {}
    }
  }

  return null;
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

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user) return false;
  const email = (user.email || '').toLowerCase();
  if (email === 'petarh225@gmail.com' || email === 'peterarnold370@gmail.com') return true;
  return await verifyAdminViaApi();
}

export function generateCustomerCode(uid: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let h1 = 2166136261;
  let h2 = 3735928559;
  for (let i = 0; i < uid.length; i++) {
    const ch = uid.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2 ^ (ch + i * 17), 2246822519);
  }
  let code = '';
  let state = (h1 >>> 0) ^ (h2 >>> 0);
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
