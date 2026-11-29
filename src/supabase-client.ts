import { createClient, type User } from '@supabase/supabase-js';

let supabaseClient: any = null;

export async function getSupabase() {
  if (supabaseClient) return supabaseClient;
  let url = '';
  let key = '';
  try {
    const res = await fetch('/api/config');
    const cfg = await res.json();
    url = cfg.supabaseUrl || '';
    key = cfg.supabaseAnonKey || '';
  } catch {}

  supabaseClient = createClient(
    url || 'https://placeholder.supabase.co',
    key || 'placeholder-key',
    { auth: { persistSession: true, autoRefreshToken: true } }
  );
  return supabaseClient;
}

export async function subscribeAuth(cb: (user: User | null) => void): Promise<() => void> {
  const sb = await getSupabase();
  sb.auth.getSession().then(({ data: { session } }: any) => {
    cb(session?.user ?? null);
  });
  const { data: { subscription } } = sb.auth.onAuthStateChange((_event: any, session: any) => {
    cb(session?.user ?? null);
  });
  return () => {
    subscription.unsubscribe();
  };
}

export async function signInWithGoogle(redirectTo = window.location.origin + window.location.pathname) {
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  if (error) {
    throw new Error('Google Sign-In requires configuring the Google provider in your Supabase Dashboard (Authentication -> Providers). Please use email & password sign-in below.');
  }
  return data;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
  if (!data.user) throw new Error('Sign in failed');
  await ensureCustomerProfile(data.user);
  return data.user;
}

export async function registerWithEmail(params: {
  displayName: string;
  email: string;
  password: string;
  company?: string;
  phone?: string;
}): Promise<User> {
  const sb = await getSupabase();
  const { data, error } = await sb.auth.signUp({
    email: params.email.trim(),
    password: params.password,
    options: {
      data: {
        full_name: params.displayName.trim(),
        company: params.company?.trim() || '',
        phone: params.phone?.trim() || '',
      }
    }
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

export async function logoutUser(): Promise<void> {
  const sb = await getSupabase();
  await sb.auth.signOut();
}

export async function getFreshIdToken(): Promise<string | null> {
  const sb = await getSupabase();
  const { data: { session } } = await sb.auth.getSession();
  return session?.access_token || null;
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
    return Boolean(data?.ok && data?.authorized);
  } catch {
    return false;
  }
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user) return false;
  if ((user.email || '').toLowerCase() === 'petarh225@gmail.com') return true;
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
