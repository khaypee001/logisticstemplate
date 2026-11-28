import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendEmailVerification,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  type Firestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface TrackingEvent {
  title: string;
  location: string;
  time: string;
  state: 'done' | 'current' | 'pending';
}

export interface ShipmentRecord {
  id?: string;
  trackingNumber: string;
  customerUid: string;
  customerName: string;
  customerEmail: string;
  mode: string;
  origin: string;
  destination: string;
  currentLocation: string;
  status: string;
  progress: number;
  eta: string;
  weightKg?: number;
  cargoDescription?: string;
  carrierRef?: string;
  events: TrackingEvent[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingPublicRecord {
  trackingNumber: string;
  mode: string;
  origin: string;
  destination: string;
  currentLocation: string;
  status: string;
  progress: number;
  eta: string;
  carrierRef?: string;
  events: TrackingEvent[];
  updatedAt?: unknown;
}

export interface CustomerProfile {
  uid: string;
  customerCode?: string;
  displayName: string;
  email: string;
  company?: string;
  phone?: string;
  address?: string;
  country?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const PACKAGE_STATUSES = [
  'Expected at Warehouse',
  'Received at Warehouse',
  'Processing',
  'Ready for Dispatch',
  'Shipped from Warehouse',
  'In Transit',
  'Arrived in Ghana',
  'Customs Clearance',
  'Ready for Delivery',
  'Delivered',
] as const;

export type PackageStatus = (typeof PACKAGE_STATUSES)[number];

export const PACKAGE_STATUS_PROGRESS: Record<PackageStatus, number> = {
  'Expected at Warehouse': 10,
  'Received at Warehouse': 20,
  'Processing': 30,
  'Ready for Dispatch': 42,
  'Shipped from Warehouse': 55,
  'In Transit': 68,
  'Arrived in Ghana': 80,
  'Customs Clearance': 88,
  'Ready for Delivery': 95,
  'Delivered': 100,
};

export interface WarehouseRecord {
  id?: string;
  warehouseId: string;
  name: string;
  code: string;
  country: string;
  city: string;
  streetAddress: string;
  postalCode: string;
  phone: string;
  contactName?: string;
  instructions?: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PackageRecord {
  id?: string;
  packageCode: string;
  customerUid: string;
  customerCode: string;
  customerName: string;
  customerEmail: string;
  warehouseId: string;
  warehouseName: string;
  sellerTrackingNumber: string;
  description: string;
  status: PackageStatus;
  progress: number;
  currentLocation: string;
  eta: string;
  weightKg: number;
  dimensions?: string;
  notes?: string;
  photos: string[];
  events: TrackingEvent[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationRecord {
  id?: string;
  notificationId: string;
  customerUid: string;
  packageCode: string;
  title: string;
  message: string;
  status: string;
  read: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuoteRecord {
  id?: string;
  referenceId: string;
  customerUid: string;
  name: string;
  email: string;
  company?: string;
  phone?: string;
  service: string;
  origin?: string;
  destination?: string;
  weight?: string;
  message: string;
  status: 'New' | 'Reviewed' | 'Quoted' | 'Approved' | 'Archived';
  quotedAmount?: string;
  adminNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SiteContentRecord {
  heroHeadlinePrefix: string;
  heroHeadlineAccent: string;
  heroSubtitle: string;
  announcementText?: string;
  announcementActive: boolean;
  statShipments?: string;
  statCountries?: string;
  statOnTime?: string;
  statSupport?: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

const app = initializeApp(firebaseConfig);
function createFirestoreDb(): Firestore {
  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (!isBrowser) {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  try {
    return initializeFirestore(
      app,
      { experimentalForceLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}
export const db = createFirestoreDb();
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function isOfflineError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return msg.includes('offline') || msg.includes('unavailable') || msg.includes('network');
}

function decodeRestValue(v: unknown): unknown {
  if (!v || typeof v !== 'object') return null;
  const obj = v as Record<string, unknown>;
  if ('stringValue' in obj) return obj.stringValue;
  if ('integerValue' in obj) return Number(obj.integerValue);
  if ('doubleValue' in obj) return Number(obj.doubleValue);
  if ('booleanValue' in obj) return Boolean(obj.booleanValue);
  if ('timestampValue' in obj) return obj.timestampValue;
  if ('arrayValue' in obj && obj.arrayValue && typeof obj.arrayValue === 'object') {
    const arr = (obj.arrayValue as { values?: unknown[] }).values || [];
    return arr.map(decodeRestValue);
  }
  if ('mapValue' in obj && obj.mapValue && typeof obj.mapValue === 'object') {
    const out: Record<string, unknown> = {};
    const fields = (obj.mapValue as { fields?: Record<string, unknown> }).fields || {};
    for (const k of Object.keys(fields)) {
      out[k] = decodeRestValue(fields[k]);
    }
    return out;
  }
  return null;
}

async function fetchPublicDocViaRest<T>(docPath: string): Promise<{ found: boolean; forbidden: boolean; data: T | null }> {
  if (!firebaseConfig.projectId || !firebaseConfig.apiKey) {
    return { found: false, forbidden: false, data: null };
  }
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/${docPath}?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;
  const resp = await fetch(url);
  if (resp.status === 404) {
    return { found: false, forbidden: false, data: null };
  }
  if (resp.status === 403 || resp.status === 401) {
    return { found: false, forbidden: true, data: null };
  }
  if (!resp.ok) {
    throw new Error(`Firestore REST error: ${resp.status}`);
  }
  const raw = (await resp.json()) as { fields?: Record<string, unknown> };
  if (!raw?.fields) {
    return { found: false, forbidden: false, data: null };
  }
  const decoded: Record<string, unknown> = {};
  for (const k of Object.keys(raw.fields)) {
    decoded[k] = decodeRestValue(raw.fields[k]);
  }
  return { found: true, forbidden: false, data: decoded as T };
}

// Connection test silenced to prevent startup warning noise

export function subscribeAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

interface ProfileOverrides {
  displayName?: string;
  company?: string;
  phone?: string;
}

const pendingRegistrationOverrides = new Map<string, ProfileOverrides>();
const inFlightProfileEnsures = new Map<string, Promise<CustomerProfile>>();

function normalizeDisplayName(raw: string | null | undefined, email?: string | null): string {
  const cleaned = String(raw || '').trim().slice(0, 120);
  if (cleaned.length >= 2) return cleaned;
  const emailPrefix = String(email || '').split('@')[0]?.trim().slice(0, 120) || '';
  if (emailPrefix.length >= 2) return emailPrefix;
  if (cleaned.length === 1) return `${cleaned} User`;
  return 'SwiftMove Customer';
}

function normalizeEmail(raw: string | null | undefined): string {
  const cleaned = String(raw || '').trim().slice(0, 160);
  return cleaned.length >= 5 && cleaned.includes('@') ? cleaned : 'customer@swiftmovelogistics.com';
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await cred.user.getIdToken();
  await ensureCustomerProfile(cred.user);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  await cred.user.getIdToken();
  await ensureCustomerProfile(cred.user);
  return cred.user;
}

export async function registerWithEmail(params: {
  displayName: string;
  email: string;
  password: string;
  company?: string;
  phone?: string;
}): Promise<User> {
  const trimmedEmail = params.email.trim();
  const normalizedEmailKey = trimmedEmail.toLowerCase();
  const name = normalizeDisplayName(params.displayName, trimmedEmail);
  const overrides: ProfileOverrides = {
    displayName: name,
    company: params.company?.trim().slice(0, 120) || '',
    phone: params.phone?.trim().slice(0, 40) || '',
  };
  pendingRegistrationOverrides.set(normalizedEmailKey, overrides);
  try {
    const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, params.password);
    try {
      await updateProfile(cred.user, { displayName: name });
    } catch {
      // Non-blocking if auth profile update fails
    }
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // Non-blocking if email verification quota or template is unset
    }
    await cred.user.getIdToken();
    await ensureCustomerProfile(cred.user, overrides);
    return cred.user;
  } finally {
    pendingRegistrationOverrides.delete(normalizedEmailKey);
  }
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

export async function getFreshIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
}

export async function verifyAdminViaApi(): Promise<boolean> {
  const token = await getFreshIdToken(false);
  if (!token) return false;
  try {
    const resp = await fetch('/api/admin?action=verify', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!resp.ok) return false;
    const data = (await resp.json()) as { ok?: boolean; authorized?: boolean };
    return Boolean(data?.ok && data?.authorized);
  } catch {
    return false;
  }
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user) return false;
  if ((user.email || '').toLowerCase() === 'petarh225@gmail.com') return true;
  if (!user.emailVerified) return false;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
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

async function readCustomerDocLive(ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromServer(ref);
  } catch (err) {
    if (isOfflineError(err)) {
      return await getDoc(ref);
    }
    throw err;
  }
}

async function ensureCustomerProfileInternal(
  user: User,
  overrides?: ProfileOverrides
): Promise<CustomerProfile> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.uid || currentUser.uid !== user.uid) {
    throw new Error('Please sign in with your own account before saving your customer profile.');
  }
  const targetUid = currentUser.uid;
  try {
    await currentUser.getIdToken();
  } catch {
    // Proceed with active auth session token
  }

  const emailKey = (user.email || '').trim().toLowerCase();
  const queuedOverrides = emailKey ? pendingRegistrationOverrides.get(emailKey) : undefined;
  const effectiveOverrides: ProfileOverrides | undefined = overrides || queuedOverrides;

  const path = `customers/${targetUid}`;
  const ref = doc(db, 'customers', targetUid);
  const generatedCode = generateCustomerCode(targetUid);
  const safeDisplayName = normalizeDisplayName(
    effectiveOverrides?.displayName || user.displayName,
    user.email
  );
  const safeEmail = normalizeEmail(user.email);

  const applyExistingProfileUpdates = async (
    existingData: Partial<CustomerProfile>
  ): Promise<CustomerProfile> => {
    const hasValidCode =
      typeof existingData.customerCode === 'string' &&
      /^[A-Z0-9-]{4,24}$/.test(existingData.customerCode);
    const patch: Record<string, unknown> = {};

    try {
      await user.getIdToken();
    } catch {
      // Proceed with active session token
    }

    if (!hasValidCode) {
      patch.customerCode = generatedCode;
    }
    if (existingData.uid !== targetUid) {
      patch.uid = targetUid;
    }
    if (!existingData.createdAt) {
      patch.createdAt = serverTimestamp();
    }
    if (!existingData.displayName || String(existingData.displayName).trim().length < 2) {
      patch.displayName = safeDisplayName;
    } else if (
      effectiveOverrides?.displayName &&
      effectiveOverrides.displayName !== existingData.displayName
    ) {
      patch.displayName = normalizeDisplayName(effectiveOverrides.displayName, safeEmail);
    }
    if (!existingData.email || String(existingData.email).trim().length < 5) {
      patch.email = safeEmail;
    }
    if (existingData.company !== undefined && typeof existingData.company !== 'string') {
      patch.company = '';
    }
    if (existingData.phone !== undefined && typeof existingData.phone !== 'string') {
      patch.phone = '';
    }
    if (existingData.address !== undefined && typeof existingData.address !== 'string') {
      patch.address = '';
    }
    if (existingData.country !== undefined && typeof existingData.country !== 'string') {
      patch.country = '';
    }
    if (effectiveOverrides?.company && !existingData.company) {
      patch.company = effectiveOverrides.company.trim().slice(0, 120);
    }
    if (effectiveOverrides?.phone && !existingData.phone) {
      patch.phone = effectiveOverrides.phone.trim().slice(0, 40);
    }

    if (Object.keys(patch).length > 0) {
      patch.updatedAt = serverTimestamp();
      try {
        await updateDoc(ref, patch);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }

    return {
      uid: targetUid,
      customerCode: (hasValidCode ? existingData.customerCode : generatedCode) as string,
      displayName: String(patch.displayName ?? existingData.displayName ?? safeDisplayName),
      email: String(patch.email ?? existingData.email ?? safeEmail),
      company: String(patch.company ?? existingData.company ?? ''),
      phone: String(patch.phone ?? existingData.phone ?? ''),
      address: String(patch.address ?? existingData.address ?? ''),
      country: String(patch.country ?? existingData.country ?? ''),
      createdAt: existingData.createdAt ?? patch.createdAt,
      updatedAt: patch.updatedAt ?? existingData.updatedAt,
    };
  };

  let snap;
  try {
    snap = await readCustomerDocLive(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (snap.exists()) {
    return await applyExistingProfileUpdates(snap.data() as Partial<CustomerProfile>);
  }

  const isBootstrapAdmin =
    safeEmail.toLowerCase() === 'petarh225@gmail.com' || targetUid === 'eQbKunwSRzLN16KK33PRQmMnqBD3';
  if (isBootstrapAdmin) {
    try {
      await setDoc(
        doc(db, 'admins', targetUid),
        {
          uid: targetUid,
          email: safeEmail,
          grantedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Non-blocking if rules delay
    }
  }

  const payload: CustomerProfile & { role?: string } = {
    uid: targetUid,
    customerCode: generatedCode,
    displayName: safeDisplayName,
    email: safeEmail,
    company: (effectiveOverrides?.company || '').trim().slice(0, 120),
    phone: (effectiveOverrides?.phone || '').trim().slice(0, 40),
    address: '',
    country: '',
    ...(isBootstrapAdmin ? { role: 'admin' } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return payload;
  } catch (writeErr) {
    // Handle cross-tab race where another tab created the document simultaneously
    const latestSnap = await readCustomerDocLive(ref).catch(() => null);
    if (latestSnap && latestSnap.exists()) {
      return await applyExistingProfileUpdates(latestSnap.data() as Partial<CustomerProfile>);
    }
    handleFirestoreError(writeErr, OperationType.CREATE, path);
  }
}

async function portalApiFetch<T = any>(action: string, options: RequestInit = {}): Promise<T> {
  const token = await getFreshIdToken(false);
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

export async function ensureCustomerProfile(
  user: User,
  overrides?: ProfileOverrides
): Promise<CustomerProfile> {
  try {
    const res = await portalApiFetch<{ ok: boolean; profile: CustomerProfile }>('profile');
    if (res?.ok && res.profile) {
      if (overrides && (overrides.company || overrides.phone || overrides.displayName)) {
        await updateCustomerProfile(user.uid, {
          displayName: overrides.displayName || res.profile.displayName,
          company: overrides.company || res.profile.company,
          phone: overrides.phone || res.profile.phone,
        });
        return {
          ...res.profile,
          displayName: overrides.displayName || res.profile.displayName,
          company: overrides.company || res.profile.company,
          phone: overrides.phone || res.profile.phone,
        };
      }
      return res.profile;
    }
  } catch {
    // Fallback to Firestore below
  }

  const targetUid = auth.currentUser?.uid || user.uid;
  const existingFlight = inFlightProfileEnsures.get(targetUid);
  if (existingFlight) {
    const baseProfile = await existingFlight;
    if (!overrides) {
      return baseProfile;
    }
  }

  const flight = ensureCustomerProfileInternal(user, overrides).finally(() => {
    if (inFlightProfileEnsures.get(targetUid) === flight) {
      inFlightProfileEnsures.delete(targetUid);
    }
  });
  inFlightProfileEnsures.set(targetUid, flight);
  return flight;
}

export async function getCustomerProfile(uid: string): Promise<CustomerProfile | null> {
  try {
    const res = await portalApiFetch<{ ok: boolean; profile: CustomerProfile }>('profile');
    if (res?.ok && res.profile) return res.profile;
  } catch {
    // Fallback to Firestore below
  }
  const path = `customers/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'customers', uid));
    return snap.exists() ? (snap.data() as CustomerProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateCustomerProfile(
  uid: string,
  updates: { displayName: string; company?: string; phone?: string; address?: string; country?: string }
): Promise<void> {
  const cleanName = updates.displayName.trim().slice(0, 120);
  if (cleanName.length < 2) {
    throw new Error('Full name must be at least 2 characters.');
  }

  try {
    const res = await portalApiFetch<{ ok: boolean; profile: CustomerProfile }>('update-profile', {
      method: 'POST',
      body: JSON.stringify({
        displayName: cleanName,
        company: (updates.company || '').trim().slice(0, 120),
        phone: (updates.phone || '').trim().slice(0, 40),
        address: (updates.address || '').trim().slice(0, 240),
        country: (updates.country || '').trim().slice(0, 80),
      }),
    });
    if (res?.ok) return;
  } catch {
    // Fallback to Firestore below
  }

  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    throw new Error('You can only update your own customer profile.');
  }
  const path = `customers/${uid}`;
  try {
    await updateDoc(doc(db, 'customers', uid), {
      displayName: cleanName,
      company: (updates.company || '').trim().slice(0, 120),
      phone: (updates.phone || '').trim().slice(0, 40),
      address: (updates.address || '').trim().slice(0, 240),
      country: (updates.country || '').trim().slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function lookupPublicTracking(rawRef: string): Promise<TrackingPublicRecord | null> {
  const normalized = rawRef.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);
  if (!normalized || normalized.length < 4) return null;

  try {
    const res = await fetch(`/api/track?ref=${encodeURIComponent(normalized)}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data?.shipment) {
        return data.shipment as TrackingPublicRecord;
      }
    }
  } catch {
    // Fall through to Firestore
  }

  const path = `tracking/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'tracking', normalized));
    if (!snap.exists()) return null;
    return snap.data() as TrackingPublicRecord;
  } catch (error) {
    if (isOfflineError(error)) {
      try {
        const restRes = await fetchPublicDocViaRest<TrackingPublicRecord>(path);
        if (!restRes.forbidden) {
          return restRes.found ? restRes.data : null;
        }
      } catch {
        // Fall through
      }
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCustomerShipments(uid: string): Promise<ShipmentRecord[]> {
  try {
    const res = await portalApiFetch<{ ok: boolean; shipments: ShipmentRecord[] }>('shipments');
    if (res?.ok && Array.isArray(res.shipments)) {
      return res.shipments;
    }
  } catch {
    // Fallback to Firestore
  }

  const path = 'shipments';
  try {
    const q = query(
      collection(db, 'shipments'),
      where('customerUid', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(100)
    );
    const snaps = await getDocs(q);
    return snaps.docs.map((d) => ({ id: d.id, ...(d.data() as ShipmentRecord) }));
  } catch (error) {
    try {
      const qFallback = query(collection(db, 'shipments'), where('customerUid', '==', uid), limit(100));
      const snaps = await getDocs(qFallback);
      return snaps.docs
        .map((d) => ({ id: d.id, ...(d.data() as ShipmentRecord) }))
        .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
    } catch (innerError) {
      handleFirestoreError(innerError || error, OperationType.LIST, path);
    }
  }
}

export async function requestCustomerShipment(input: {
  mode: string;
  origin: string;
  destination: string;
  weightKg: number;
  cargoDescription: string;
  eta?: string;
}): Promise<ShipmentRecord> {
  try {
    const res = await portalApiFetch<{ ok: boolean; shipment: ShipmentRecord }>('request-shipment', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (res?.ok && res.shipment) {
      return res.shipment;
    }
  } catch {
    // Fallback to Firestore
  }

  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  const trackingNumber = `SM-${Math.floor(100000 + Math.random() * 900000)}`;
  const path = `shipments/${trackingNumber}`;
  const nowStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const profile = await getCustomerProfile(user.uid);
  const record: ShipmentRecord = {
    trackingNumber,
    customerUid: user.uid,
    customerName: (profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Customer').slice(0, 120),
    customerEmail: (user.email || 'unknown@swiftmovelogistics.com').slice(0, 160),
    mode: input.mode,
    origin: input.origin.trim().slice(0, 120),
    destination: input.destination.trim().slice(0, 120),
    currentLocation: input.origin.trim().slice(0, 120),
    status: 'Requested',
    progress: 10,
    eta: (input.eta || 'Pending confirmation').trim().slice(0, 60),
    weightKg: Math.max(0, Math.min(1000000, Number(input.weightKg) || 0)),
    cargoDescription: input.cargoDescription.trim().slice(0, 500),
    carrierRef: 'Assigned upon booking confirmation',
    events: [
      {
        title: 'Shipment request submitted by customer',
        location: input.origin.trim().slice(0, 120),
        time: nowStr,
        state: 'current',
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'shipments', trackingNumber), record);
    return { id: trackingNumber, ...record };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCustomerQuotes(uid: string): Promise<QuoteRecord[]> {
  try {
    const res = await portalApiFetch<{ ok: boolean; quotes: QuoteRecord[] }>('quotes');
    if (res?.ok && Array.isArray(res.quotes)) {
      return res.quotes;
    }
  } catch {
    // Fallback to Firestore
  }

  const path = 'quotes';
  try {
    const q = query(collection(db, 'quotes'), where('customerUid', '==', uid), limit(100));
    const snaps = await getDocs(q);
    return snaps.docs
      .map((d) => ({ id: d.id, ...(d.data() as QuoteRecord) }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function submitQuoteToFirestore(input: {
  referenceId: string;
  name: string;
  email: string;
  company?: string;
  phone?: string;
  service: string;
  origin?: string;
  destination?: string;
  weight?: string;
  message: string;
}): Promise<void> {
  try {
    const res = await fetch('/api/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (res.ok) return;
  } catch {
    // Fallback to Firestore below
  }

  const path = `quotes/${input.referenceId}`;
  const uid = auth.currentUser?.uid || '';
  try {
    await setDoc(doc(db, 'quotes', input.referenceId), {
      referenceId: input.referenceId,
      customerUid: uid,
      name: input.name.trim().slice(0, 120),
      email: input.email.trim().toLowerCase().slice(0, 160),
      company: (input.company || '').trim().slice(0, 120),
      phone: (input.phone || '').trim().slice(0, 40),
      service: input.service.trim().slice(0, 80),
      origin: (input.origin || '').trim().slice(0, 120),
      destination: (input.destination || '').trim().slice(0, 120),
      weight: (input.weight || '').trim().slice(0, 60),
      message: input.message.trim().slice(0, 2500),
      status: 'New',
      quotedAmount: '',
      adminNotes: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listActiveWarehouses(): Promise<WarehouseRecord[]> {
  try {
    const res = await fetch('/api/portal?action=warehouses', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && Array.isArray(data.warehouses)) {
        return data.warehouses;
      }
    }
  } catch {
    // Fallback to Firestore
  }

  const path = 'warehouses';
  try {
    const q = query(collection(db, 'warehouses'), where('active', '==', true), limit(50));
    const snaps = await getDocs(q);
    return snaps.docs
      .map((d) => ({ id: d.id, ...(d.data() as WarehouseRecord) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listCustomerPackages(uid: string): Promise<PackageRecord[]> {
  try {
    const res = await portalApiFetch<{ ok: boolean; packages: PackageRecord[] }>('packages');
    if (res?.ok && Array.isArray(res.packages)) {
      return res.packages;
    }
  } catch {
    // Fallback to Firestore
  }

  const path = 'packages';
  try {
    const q = query(collection(db, 'packages'), where('customerUid', '==', uid), limit(150));
    const snaps = await getDocs(q);
    return snaps.docs
      .map((d) => ({ id: d.id, ...(d.data() as PackageRecord) }))
      .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function preAlertCustomerPackage(input: {
  warehouse: WarehouseRecord;
  sellerTrackingNumber: string;
  description: string;
  notes?: string;
}): Promise<PackageRecord> {
  try {
    const res = await portalApiFetch<{ ok: boolean; pkg: PackageRecord }>('pre-alert', {
      method: 'POST',
      body: JSON.stringify({
        warehouseId: input.warehouse.warehouseId,
        sellerTrackingNumber: input.sellerTrackingNumber,
        description: input.description,
        notes: input.notes,
      }),
    });
    if (res?.ok && res.pkg) {
      return res.pkg;
    }
  } catch {
    // Fallback to Firestore
  }

  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  const profile = await ensureCustomerProfile(user);
  const customerCode = profile.customerCode || generateCustomerCode(user.uid);
  const packageCode = `PKG-${Math.floor(100000 + Math.random() * 900000)}`;
  const path = `packages/${packageCode}`;
  const nowStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const sellerRef = input.sellerTrackingNumber.trim().slice(0, 80);
  const warehouseLabel = input.warehouse.name.trim().slice(0, 120);
  const warehouseCity = `${input.warehouse.city}, ${input.warehouse.country}`.slice(0, 120);

  const initialEvents: TrackingEvent[] = [
    {
      title: 'Expected package registered by customer',
      location: warehouseLabel,
      time: nowStr,
      state: 'current',
    },
  ];

  const pkgRecord: PackageRecord = {
    packageCode,
    customerUid: user.uid,
    customerCode,
    customerName: (profile.displayName || user.displayName || user.email?.split('@')[0] || 'Customer').slice(0, 120),
    customerEmail: (user.email || profile.email || 'unknown@swiftmovelogistics.com').slice(0, 160),
    warehouseId: input.warehouse.warehouseId,
    warehouseName: warehouseLabel,
    sellerTrackingNumber: sellerRef,
    description: input.description.trim().slice(0, 500),
    status: 'Expected at Warehouse',
    progress: 10,
    currentLocation: `Awaiting arrival at ${warehouseLabel}`.slice(0, 120),
    eta: 'Awaiting warehouse receipt',
    weightKg: 0,
    dimensions: '',
    notes: (input.notes || '').trim().slice(0, 500),
    photos: [],
    events: initialEvents,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const trackingProjection: TrackingPublicRecord = {
    trackingNumber: packageCode,
    mode: `Warehouse Package (${warehouseLabel})`.slice(0, 60),
    origin: warehouseCity,
    destination: 'Ghana (Customer Delivery)',
    currentLocation: pkgRecord.currentLocation,
    status: 'Expected at Warehouse',
    progress: 10,
    eta: pkgRecord.eta,
    carrierRef: `Seller Ref: ${sellerRef}`.slice(0, 120),
    events: initialEvents,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'packages', packageCode), pkgRecord);
    batch.set(doc(db, 'tracking', packageCode), trackingProjection);
    await batch.commit();
    return { id: packageCode, ...pkgRecord };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCustomerNotifications(uid: string): Promise<NotificationRecord[]> {
  try {
    const res = await portalApiFetch<{ ok: boolean; notifications: NotificationRecord[] }>('notifications');
    if (res?.ok && Array.isArray(res.notifications)) {
      return res.notifications;
    }
  } catch {
    // Fallback to Firestore
  }

  const path = 'notifications';
  try {
    const q = query(collection(db, 'notifications'), where('customerUid', '==', uid), limit(100));
    const snaps = await getDocs(q);
    return snaps.docs
      .map((d) => ({ id: d.id, ...(d.data() as NotificationRecord) }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await portalApiFetch('mark-notification-read', {
      method: 'POST',
      body: JSON.stringify({ notificationId }),
    });
    return;
  } catch {
    // Fallback to Firestore
  }

  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(notificationIds: string[]): Promise<void> {
  if (!notificationIds.length) return;
  try {
    await portalApiFetch('mark-all-notifications-read', {
      method: 'POST',
      body: JSON.stringify({ notificationIds }),
    });
    return;
  } catch {
    // Fallback to Firestore
  }

  const path = 'notifications';
  try {
    const batch = writeBatch(db);
    notificationIds.slice(0, 50).forEach((id) => {
      batch.update(doc(db, 'notifications', id), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadSiteContent(): Promise<SiteContentRecord | null> {
  try {
    const res = await fetch('/api/portal?action=site-content', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.content) {
        return data.content as SiteContentRecord;
      }
    }
  } catch {
    // Fallback
  }

  const path = 'siteContent/homepage';
  try {
    const snap = await getDoc(doc(db, 'siteContent', 'homepage'));
    return snap.exists() ? (snap.data() as SiteContentRecord) : null;
  } catch (error) {
    if (isOfflineError(error)) {
      try {
        const restRes = await fetchPublicDocViaRest<SiteContentRecord>(path);
        if (!restRes.forbidden) {
          return restRes.found ? restRes.data : null;
        }
      } catch {
        // Fall through
      }
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// --- Admin Operations ---

export async function adminListAllShipments(): Promise<ShipmentRecord[]> {
  const path = 'shipments';
  try {
    const snaps = await getDocs(query(collection(db, 'shipments'), limit(200)));
    return snaps.docs
      .map((d) => ({ id: d.id, ...(d.data() as ShipmentRecord) }))
      .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminSaveShipment(
  shipment: Omit<ShipmentRecord, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const id = shipment.trackingNumber.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);
  const shipmentPath = `shipments/${id}`;
  const trackingPath = `tracking/${id}`;

  const events: TrackingEvent[] = (shipment.events || []).slice(0, 20).map((ev): TrackingEvent => ({
    title: String(ev.title || '').slice(0, 140),
    location: String(ev.location || '').slice(0, 120),
    time: String(ev.time || '').slice(0, 60),
    state: ev.state === 'done' ? 'done' : ev.state === 'current' ? 'current' : 'pending',
  }));

  const normalizedTracking = id;
  const publicProjection: TrackingPublicRecord = {
    trackingNumber: normalizedTracking,
    mode: shipment.mode.slice(0, 60),
    origin: shipment.origin.trim().slice(0, 120),
    destination: shipment.destination.trim().slice(0, 120),
    currentLocation: shipment.currentLocation.trim().slice(0, 120),
    status: shipment.status.slice(0, 60),
    progress: Math.max(0, Math.min(100, Number(shipment.progress) || 0)),
    eta: shipment.eta.trim().slice(0, 60),
    carrierRef: (shipment.carrierRef || '').trim().slice(0, 120),
    events,
    updatedAt: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(doc(db, 'shipments', id), {
        trackingNumber: normalizedTracking,
        customerUid: shipment.customerUid.trim().slice(0, 128),
        customerName: shipment.customerName.trim().slice(0, 120),
        customerEmail: shipment.customerEmail.trim().slice(0, 160),
        mode: shipment.mode,
        origin: publicProjection.origin,
        destination: publicProjection.destination,
        currentLocation: publicProjection.currentLocation,
        status: shipment.status,
        progress: publicProjection.progress,
        eta: publicProjection.eta,
        weightKg: Math.max(0, Math.min(1000000, Number(shipment.weightKg) || 0)),
        cargoDescription: (shipment.cargoDescription || '').trim().slice(0, 500),
        carrierRef: publicProjection.carrierRef,
        events,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'shipments', id), {
        customerUid: shipment.customerUid.trim().slice(0, 128),
        customerName: shipment.customerName.trim().slice(0, 120),
        customerEmail: shipment.customerEmail.trim().slice(0, 160),
        mode: shipment.mode,
        origin: publicProjection.origin,
        destination: publicProjection.destination,
        currentLocation: publicProjection.currentLocation,
        status: shipment.status,
        progress: publicProjection.progress,
        eta: publicProjection.eta,
        weightKg: Math.max(0, Math.min(1000000, Number(shipment.weightKg) || 0)),
        cargoDescription: (shipment.cargoDescription || '').trim().slice(0, 500),
        carrierRef: publicProjection.carrierRef,
        events,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, shipmentPath);
  }

  try {
    await setDoc(doc(db, 'tracking', id), publicProjection);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, trackingPath);
  }
}

export async function adminDeleteShipment(trackingNumber: string): Promise<void> {
  const id = trackingNumber.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);
  try {
    await deleteDoc(doc(db, 'shipments', id));
    await deleteDoc(doc(db, 'tracking', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `shipments/${id}`);
  }
}

export async function adminListAllCustomers(): Promise<CustomerProfile[]> {
  const path = 'customers';
  try {
    const snaps = await getDocs(query(collection(db, 'customers'), limit(200)));
    return snaps.docs
      .map((d) => d.data() as CustomerProfile)
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminListAllQuotes(): Promise<QuoteRecord[]> {
  const path = 'quotes';
  try {
    const snaps = await getDocs(query(collection(db, 'quotes'), limit(200)));
    return snaps.docs
      .map((d) => ({ id: d.id, ...(d.data() as QuoteRecord) }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminUpdateQuote(
  quoteId: string,
  updates: { status: QuoteRecord['status']; quotedAmount: string; adminNotes: string }
): Promise<void> {
  const path = `quotes/${quoteId}`;
  try {
    await updateDoc(doc(db, 'quotes', quoteId), {
      status: updates.status,
      quotedAmount: updates.quotedAmount.trim().slice(0, 60),
      adminNotes: updates.adminNotes.trim().slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminSaveSiteContent(content: Omit<SiteContentRecord, 'updatedAt' | 'updatedBy'>): Promise<void> {
  const path = 'siteContent/homepage';
  try {
    await setDoc(doc(db, 'siteContent', 'homepage'), {
      heroHeadlinePrefix: content.heroHeadlinePrefix.trim().slice(0, 120),
      heroHeadlineAccent: content.heroHeadlineAccent.trim().slice(0, 120),
      heroSubtitle: content.heroSubtitle.trim().slice(0, 300),
      announcementText: (content.announcementText || '').trim().slice(0, 220),
      announcementActive: Boolean(content.announcementActive),
      statShipments: (content.statShipments || '').trim().slice(0, 40),
      statCountries: (content.statCountries || '').trim().slice(0, 40),
      statOnTime: (content.statOnTime || '').trim().slice(0, 40),
      statSupport: (content.statSupport || '').trim().slice(0, 40),
      updatedBy: (auth.currentUser?.email || 'admin').slice(0, 160),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminSeedDefaultShipments(): Promise<number> {
  const defaults: Omit<ShipmentRecord, 'createdAt' | 'updatedAt'>[] = [
    {
      trackingNumber: 'SM-204817',
      customerUid: auth.currentUser?.uid || 'admin-seed',
      customerName: 'Nordic Trade Imports',
      customerEmail: auth.currentUser?.email || 'operations@swiftmovelogistics.com',
      mode: 'Ocean Freight',
      origin: 'Lagos (NGAPP)',
      destination: 'Hamburg (DEHAM)',
      currentLocation: 'North Atlantic Corridor',
      status: 'In Transit',
      progress: 62,
      eta: '06 Dec 2026',
      weightKg: 18400,
      cargoDescription: '40 ft High Cube Container — Industrial Machinery',
      carrierRef: 'MV Nordic Horizon · V.418E',
      events: [
        { title: 'Booking confirmed', location: 'Lagos, NG', time: '10 Nov, 09:12 UTC', state: 'done' },
        { title: 'Container gated in at origin', location: 'Apapa Terminal', time: '12 Nov, 14:30 UTC', state: 'done' },
        { title: 'Vessel departed Lagos', location: 'Lagos (NGAPP)', time: '15 Nov, 22:05 UTC', state: 'done' },
        { title: 'In transit — North Atlantic corridor', location: 'At Sea', time: 'Live status', state: 'current' },
        { title: 'Import customs pre-clearance', location: 'Hamburg (DEHAM)', time: 'Est. 03 Dec', state: 'pending' },
        { title: 'Final delivery to consignee', location: 'Hamburg Hub', time: 'Est. 06 Dec', state: 'pending' },
      ],
    },
    {
      trackingNumber: 'SM-883410',
      customerUid: auth.currentUser?.uid || 'admin-seed',
      customerName: 'MedTech Distribution UK',
      customerEmail: auth.currentUser?.email || 'operations@swiftmovelogistics.com',
      mode: 'Air Freight',
      origin: 'Shanghai (PVG)',
      destination: 'London (LHR)',
      currentLocation: 'London Heathrow Cargo Hub',
      status: 'Customs Clearance',
      progress: 84,
      eta: '29 Nov 2026',
      weightKg: 640,
      cargoDescription: 'Temperature-Controlled Diagnostic Components',
      carrierRef: 'AWB 176-48291034',
      events: [
        { title: 'Air waybill issued', location: 'Shanghai, CN', time: '26 Nov, 07:40 UTC', state: 'done' },
        { title: 'Departed Shanghai Pudong (PVG)', location: 'PVG Air Cargo', time: '26 Nov, 23:15 UTC', state: 'done' },
        { title: 'Arrived London Heathrow (LHR)', location: 'LHR Terminal', time: '27 Nov, 11:05 UTC', state: 'done' },
        { title: 'UK import customs cleared', location: 'London, UK', time: '28 Nov, 06:20 UTC', state: 'current' },
        { title: 'Out for final road delivery', location: 'London, UK', time: 'Est. 29 Nov', state: 'pending' },
      ],
    },
    {
      trackingNumber: 'SM-519024',
      customerUid: auth.currentUser?.uid || 'admin-seed',
      customerName: 'Bavaria Retail Supply',
      customerEmail: auth.currentUser?.email || 'operations@swiftmovelogistics.com',
      mode: 'Road Transport',
      origin: 'Rotterdam, NL',
      destination: 'Munich, DE',
      currentLocation: 'Munich Distribution Dock',
      status: 'Delivered',
      progress: 100,
      eta: 'Delivered 27 Nov 2026',
      weightKg: 11200,
      cargoDescription: '24 Euro Pallets — Packaged Consumer Goods',
      carrierRef: 'TRK-EU-9042',
      events: [
        { title: 'Trailer loaded at Rotterdam hub', location: 'Rotterdam, NL', time: '25 Nov, 08:15 CET', state: 'done' },
        { title: 'Crossed Venlo border checkpoint', location: 'Venlo, NL/DE', time: '25 Nov, 13:40 CET', state: 'done' },
        { title: 'Arrived Munich distribution dock', location: 'Munich, DE', time: '27 Nov, 09:05 CET', state: 'done' },
        { title: 'Proof of delivery signed', location: 'Munich, DE', time: '27 Nov, 09:32 CET', state: 'done' },
      ],
    },
  ];

  for (const item of defaults) {
    await adminSaveShipment(item, true);
  }
  return defaults.length;
}

export function formatTimestamp(value: unknown): string {
  if (!value) return '—';
  if (value instanceof Timestamp) {
    return value.toDate().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const sec = Number((value as { seconds: number }).seconds);
    return new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return '—';
}

function toMillis(value: unknown): number {
  if (!value) return 0;
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    return Number((value as { seconds: number }).seconds) * 1000;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}
