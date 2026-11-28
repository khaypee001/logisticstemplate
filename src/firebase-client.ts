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
  displayName: string;
  email: string;
  company?: string;
  phone?: string;
  address?: string;
  country?: string;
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
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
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

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function subscribeAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await ensureCustomerProfile(cred.user);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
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
  const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
  const name = params.displayName.trim().slice(0, 120);
  await updateProfile(cred.user, { displayName: name });
  try {
    await sendEmailVerification(cred.user);
  } catch {
    // Non-blocking if email verification quota or template is unset
  }
  await ensureCustomerProfile(cred.user, {
    displayName: name,
    company: params.company?.trim().slice(0, 120) || '',
    phone: params.phone?.trim().slice(0, 40) || '',
  });
  return cred.user;
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email === 'petarh225@gmail.com') return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureCustomerProfile(
  user: User,
  overrides?: { displayName?: string; company?: string; phone?: string }
): Promise<CustomerProfile> {
  const path = `customers/${user.uid}`;
  const ref = doc(db, 'customers', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as CustomerProfile;
    }
    const payload: CustomerProfile = {
      uid: user.uid,
      displayName: (overrides?.displayName || user.displayName || user.email?.split('@')[0] || 'Customer').slice(0, 120),
      email: (user.email || 'unknown@swiftmovelogistics.com').slice(0, 160),
      company: (overrides?.company || '').slice(0, 120),
      phone: (overrides?.phone || '').slice(0, 40),
      address: '',
      country: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getCustomerProfile(uid: string): Promise<CustomerProfile | null> {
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
  const path = `customers/${uid}`;
  try {
    await updateDoc(doc(db, 'customers', uid), {
      displayName: updates.displayName.trim().slice(0, 120),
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
  const path = `tracking/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'tracking', normalized));
    if (!snap.exists()) return null;
    return snap.data() as TrackingPublicRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCustomerShipments(uid: string): Promise<ShipmentRecord[]> {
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
    // Fallback without orderBy if composite index isn't created yet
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

export async function loadSiteContent(): Promise<SiteContentRecord | null> {
  const path = 'siteContent/homepage';
  try {
    const snap = await getDoc(doc(db, 'siteContent', 'homepage'));
    return snap.exists() ? (snap.data() as SiteContentRecord) : null;
  } catch (error) {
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
