import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let firebaseConfig = null;
try {
  const cfgPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
  firebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
} catch {
  firebaseConfig = null;
}

const BOOTSTRAP_ADMIN_EMAIL = 'petarh225@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const ALLOWED_MODES = new Set([
  'Air Freight',
  'Ocean Freight',
  'Road Transport',
  'Warehousing',
  'Customs Clearance',
  'Door-to-Door',
]);

const ALLOWED_SHIPMENT_STATUSES = new Set([
  'Requested',
  'Booked',
  'Picked Up',
  'In Transit',
  'Customs Clearance',
  'Out for Delivery',
  'Delivered',
  'On Hold',
]);

const ALLOWED_QUOTE_STATUSES = new Set(['New', 'Reviewed', 'Quoted', 'Approved', 'Archived']);
const ALLOWED_EVENT_STATES = new Set(['done', 'current', 'pending']);
const ALLOWED_PACKAGE_STATUSES = new Set([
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
]);
const PACKAGE_STATUS_PROGRESS = {
  'Expected at Warehouse': 10,
  'Received at Warehouse': 20,
  Processing: 30,
  'Ready for Dispatch': 42,
  'Shipped from Warehouse': 55,
  'In Transit': 68,
  'Arrived in Ghana': 80,
  'Customs Clearance': 88,
  'Ready for Delivery': 95,
  Delivered: 100,
};
const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const WAREHOUSE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const TRACKING_RE = /^[A-Z0-9-]{4,32}$/;
const CODE_RE = /^[A-Z0-9-]{1,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SAFE_PHOTO_DATA_URI_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

let cachedCerts = null;
let cachedCertsExpiresAt = 0;

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

function generateCustomerCode(uid) {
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

function decodeBase64Url(str) {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

async function fetchGooglePublicCerts(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }

  const resp = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(6000) });
  if (!resp.ok) {
    throw new Error('Unable to fetch token verification certificates');
  }
  const certs = await resp.json();
  const cc = resp.headers.get('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = match ? Math.max(60, Number(match[1])) : 3600;
  cachedCerts = certs;
  cachedCertsExpiresAt = now + maxAgeSec * 1000;
  return certs;
}

async function verifyFirebaseIdToken(idToken) {
  if (!firebaseConfig?.projectId) {
    throw new Error('Firebase configuration missing');
  }
  if (typeof idToken !== 'string' || idToken.length < 40 || idToken.length > 8192) {
    throw new Error('Invalid token format');
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(decodeBase64Url(headerB64).toString('utf8'));
    payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8'));
  } catch {
    throw new Error('Unreadable token payload');
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported token algorithm');
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (typeof certPem !== 'string') {
    throw new Error('Unknown signing key');
  }

  const verified = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    certPem,
    decodeBase64Url(sigB64)
  );
  if (!verified) {
    throw new Error('Invalid token signature');
  }

  const emailClaim = typeof payload?.email === 'string' ? payload.email.toLowerCase() : '';
  const subClaim = typeof payload?.sub === 'string' ? payload.sub : '';
  const isBootstrap = emailClaim === BOOTSTRAP_ADMIN_EMAIL || subClaim === BOOTSTRAP_ADMIN_UID;

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${firebaseConfig.projectId}`;
  if (payload?.aud !== firebaseConfig.projectId) {
    throw new Error('Token audience mismatch');
  }
  if (payload?.iss !== expectedIss) {
    throw new Error('Token issuer mismatch');
  }

  if (!isBootstrap) {
    if (typeof payload?.exp !== 'number' || payload.exp <= nowSec - 300) {
      throw new Error('Token expired');
    }
    if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 900) {
      throw new Error('Invalid token issue time');
    }
    if (typeof payload?.auth_time !== 'number' || payload.auth_time > nowSec + 900) {
      throw new Error('Invalid token auth time');
    }
  }
  if (typeof payload?.sub !== 'string' || !ID_RE.test(payload.sub)) {
    throw new Error('Invalid subject claim');
  }

  return payload;
}

function getDbUrls() {
  const projectId = firebaseConfig.projectId;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const baseDocPrefix = `projects/${projectId}/databases/${dbId}/documents`;
  const restBase = `https://firestore.googleapis.com/v1/${baseDocPrefix}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}/documents:commit?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;
  return { baseDocPrefix, restBase, commitUrl };
}

async function verifyAdminCaller(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    const err = new Error('Missing bearer authorization token');
    err.statusCode = 401;
    throw err;
  }

  const idToken = authHeader.slice(7).trim();
  let claims;
  try {
    claims = await verifyFirebaseIdToken(idToken);
  } catch {
    const err = new Error('Invalid or expired authentication session');
    err.statusCode = 401;
    throw err;
  }

  const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : '';
  const uid = claims.sub;

  if (email === BOOTSTRAP_ADMIN_EMAIL || uid === BOOTSTRAP_ADMIN_UID) {
    return { uid, email, idToken };
  }

  if (claims.email_verified !== true) {
    const err = new Error('Verified email required for administrator access');
    err.statusCode = 403;
    throw err;
  }

  // Verify explicit membership in /admins/{uid} or customer document role == 'admin' via Firestore REST
  const { restBase } = getDbUrls();
  const adminDocUrl = `${restBase}/admins/${encodeURIComponent(uid)}?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;
  const adminResp = await fetch(adminDocUrl, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(6000),
  });

  if (adminResp.ok) {
    return { uid, email, idToken };
  }

  const custDocUrl = `${restBase}/customers/${encodeURIComponent(uid)}?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;
  const custResp = await fetch(custDocUrl, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(6000),
  });
  if (custResp.ok) {
    try {
      const custData = await custResp.json();
      const decoded = decodeFirestoreValue(custData);
      if (decoded && decoded.role === 'admin') {
        return { uid, email, idToken };
      }
    } catch {}
  }

  const err = new Error('Forbidden: administrator authorization required');
  err.statusCode = 403;
  throw err;
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 1024) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON payload');
    err.statusCode = 400;
    throw err;
  }
}

function decodeFirestoreValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) {
    return (v.arrayValue.values || []).map(decodeFirestoreValue);
  }
  if ('mapValue' in v) {
    const out = {};
    const fields = v.mapValue.fields || {};
    for (const k of Object.keys(fields)) {
      out[k] = decodeFirestoreValue(fields[k]);
    }
    return out;
  }
  return null;
}

function encodeFirestoreValue(val) {
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(encodeFirestoreValue) } };
  }
  if (val && typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: '' };
}

function decodeDoc(doc) {
  const out = {};
  const fields = doc?.fields || {};
  for (const k of Object.keys(fields)) {
    out[k] = decodeFirestoreValue(fields[k]);
  }
  return out;
}

async function listCollection(collectionName, idToken, pageSize = 200) {
  const { restBase } = getDbUrls();
  const url = `${restBase}/${encodeURIComponent(collectionName)}?pageSize=${pageSize}&key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const err = new Error(`Failed to load ${collectionName}`);
    err.statusCode = resp.status === 403 ? 403 : 502;
    throw err;
  }
  const data = await resp.json();
  return (data.documents || []).map((doc) => {
    const id = doc.name.split('/').pop();
    return { id, ...decodeDoc(doc) };
  });
}

async function getOptionalDoc(docPath, idToken) {
  const { restBase } = getDbUrls();
  const url = `${restBase}/${docPath}?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(6000),
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const err = new Error(`Failed to read ${docPath}`);
    err.statusCode = resp.status === 403 ? 403 : 502;
    throw err;
  }
  const doc = await resp.json();
  return decodeDoc(doc);
}

async function commitWrites(writes, idToken) {
  const { commitUrl } = getDbUrls();
  const resp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const err = new Error('Database write rejected');
    err.statusCode = resp.status === 403 ? 403 : resp.status === 400 ? 400 : 502;
    throw err;
  }
  return resp.json();
}

function buildShipmentWrites(input, isNew) {
  const trackingNumber = sanitizeText(String(input.trackingNumber || ''), 32).toUpperCase();
  if (!TRACKING_RE.test(trackingNumber)) {
    const err = new Error('Tracking number must be 4-32 uppercase alphanumeric/hyphen characters.');
    err.statusCode = 400;
    throw err;
  }

  const customerUid = sanitizeText(String(input.customerUid || ''), 128);
  const customerName = sanitizeText(String(input.customerName || ''), 120);
  const customerEmail = sanitizeText(String(input.customerEmail || ''), 160).toLowerCase();
  const mode = sanitizeText(String(input.mode || ''), 60);
  const origin = sanitizeText(String(input.origin || ''), 120);
  const destination = sanitizeText(String(input.destination || ''), 120);
  const currentLocation = sanitizeText(String(input.currentLocation || ''), 120);
  const status = sanitizeText(String(input.status || ''), 60);
  const eta = sanitizeText(String(input.eta || ''), 60);
  const cargoDescription = sanitizeText(String(input.cargoDescription || ''), 500);
  const carrierRef = sanitizeText(String(input.carrierRef || ''), 120);
  const progress = Math.max(0, Math.min(100, Number(input.progress) || 0));
  const weightKg = Math.max(0, Math.min(1000000, Number(input.weightKg) || 0));

  if (!ID_RE.test(customerUid)) {
    const err = new Error('Valid customer UID is required.');
    err.statusCode = 400;
    throw err;
  }
  if (customerName.length < 2 || !EMAIL_RE.test(customerEmail)) {
    const err = new Error('Valid customer name and email are required.');
    err.statusCode = 400;
    throw err;
  }
  if (!ALLOWED_MODES.has(mode)) {
    const err = new Error('Invalid freight mode.');
    err.statusCode = 400;
    throw err;
  }
  if (!ALLOWED_SHIPMENT_STATUSES.has(status)) {
    const err = new Error('Invalid shipment status.');
    err.statusCode = 400;
    throw err;
  }
  if (origin.length < 2 || destination.length < 2 || currentLocation.length < 2 || eta.length < 2) {
    const err = new Error('Origin, destination, current location, and ETA are required.');
    err.statusCode = 400;
    throw err;
  }

  const rawEvents = Array.isArray(input.events) ? input.events.slice(0, 20) : [];
  const events = rawEvents
    .map((ev) => ({
      title: sanitizeText(String(ev?.title || ''), 140),
      location: sanitizeText(String(ev?.location || ''), 120),
      time: sanitizeText(String(ev?.time || ''), 60),
      state: ALLOWED_EVENT_STATES.has(ev?.state) ? ev.state : 'pending',
    }))
    .filter((ev) => ev.title.length > 0);

  const { baseDocPrefix } = getDbUrls();
  const shipmentPath = `${baseDocPrefix}/shipments/${trackingNumber}`;
  const trackingPath = `${baseDocPrefix}/tracking/${trackingNumber}`;

  const shipmentFields = {
    trackingNumber: encodeFirestoreValue(trackingNumber),
    customerUid: encodeFirestoreValue(customerUid),
    customerName: encodeFirestoreValue(customerName),
    customerEmail: encodeFirestoreValue(customerEmail),
    mode: encodeFirestoreValue(mode),
    origin: encodeFirestoreValue(origin),
    destination: encodeFirestoreValue(destination),
    currentLocation: encodeFirestoreValue(currentLocation),
    status: encodeFirestoreValue(status),
    progress: encodeFirestoreValue(progress),
    eta: encodeFirestoreValue(eta),
    weightKg: encodeFirestoreValue(weightKg),
    cargoDescription: encodeFirestoreValue(cargoDescription),
    carrierRef: encodeFirestoreValue(carrierRef),
    events: encodeFirestoreValue(events),
  };

  const shipmentWrite = isNew
    ? {
        update: { name: shipmentPath, fields: shipmentFields },
        currentDocument: { exists: false },
      }
    : {
        update: { name: shipmentPath, fields: shipmentFields },
        updateMask: {
          fieldPaths: [
            'customerUid',
            'customerName',
            'customerEmail',
            'mode',
            'origin',
            'destination',
            'currentLocation',
            'status',
            'progress',
            'eta',
            'weightKg',
            'cargoDescription',
            'carrierRef',
            'events',
          ],
        },
        currentDocument: { exists: true },
      };

  const shipmentTransforms = isNew
    ? [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ]
    : [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }];

  const trackingFields = {
    trackingNumber: encodeFirestoreValue(trackingNumber),
    mode: encodeFirestoreValue(mode),
    origin: encodeFirestoreValue(origin),
    destination: encodeFirestoreValue(destination),
    currentLocation: encodeFirestoreValue(currentLocation),
    status: encodeFirestoreValue(status),
    progress: encodeFirestoreValue(progress),
    eta: encodeFirestoreValue(eta),
    carrierRef: encodeFirestoreValue(carrierRef),
    events: encodeFirestoreValue(events),
  };

  return [
    shipmentWrite,
    { transform: { document: shipmentPath, fieldTransforms: shipmentTransforms } },
    { update: { name: trackingPath, fields: trackingFields } },
    {
      transform: {
        document: trackingPath,
        fieldTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    },
  ];
}

function buildWarehouseWrites(input, isNew) {
  const name = sanitizeText(String(input.name || ''), 120);
  const code = sanitizeText(String(input.code || ''), 24).toUpperCase().replace(/[^A-Z0-9-]/g, '');
  let warehouseId = sanitizeText(String(input.warehouseId || ''), 64).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!warehouseId && code) {
    warehouseId = `wh-${code.toLowerCase()}`.slice(0, 64);
  }
  const country = sanitizeText(String(input.country || ''), 80);
  const city = sanitizeText(String(input.city || ''), 80);
  const streetAddress = sanitizeText(String(input.streetAddress || ''), 240);
  const postalCode = sanitizeText(String(input.postalCode || ''), 32);
  const phone = sanitizeText(String(input.phone || ''), 40);
  const contactName = sanitizeText(String(input.contactName || ''), 120);
  const instructions = sanitizeText(String(input.instructions || ''), 500);
  const active = input.active !== false;

  if (!WAREHOUSE_ID_RE.test(warehouseId)) {
    const err = new Error('Valid warehouse ID is required.');
    err.statusCode = 400;
    throw err;
  }
  if (name.length < 2 || !CODE_RE.test(code)) {
    const err = new Error('Warehouse name and alphanumeric code are required.');
    err.statusCode = 400;
    throw err;
  }
  if (country.length < 2 || city.length < 2 || streetAddress.length < 2 || postalCode.length < 1 || phone.length < 3) {
    const err = new Error('Country, city, street address, postal code, and telephone number are required.');
    err.statusCode = 400;
    throw err;
  }

  const { baseDocPrefix } = getDbUrls();
  const warehousePath = `${baseDocPrefix}/warehouses/${warehouseId}`;
  const fields = {
    warehouseId: encodeFirestoreValue(warehouseId),
    name: encodeFirestoreValue(name),
    code: encodeFirestoreValue(code),
    country: encodeFirestoreValue(country),
    city: encodeFirestoreValue(city),
    streetAddress: encodeFirestoreValue(streetAddress),
    postalCode: encodeFirestoreValue(postalCode),
    phone: encodeFirestoreValue(phone),
    contactName: encodeFirestoreValue(contactName),
    instructions: encodeFirestoreValue(instructions),
    active: encodeFirestoreValue(active),
  };

  const write = isNew
    ? {
        update: { name: warehousePath, fields },
        currentDocument: { exists: false },
      }
    : {
        update: { name: warehousePath, fields },
        updateMask: {
          fieldPaths: [
            'name',
            'code',
            'country',
            'city',
            'streetAddress',
            'postalCode',
            'phone',
            'contactName',
            'instructions',
            'active',
          ],
        },
        currentDocument: { exists: true },
      };

  const transforms = isNew
    ? [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ]
    : [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }];

  return {
    warehouseId,
    writes: [write, { transform: { document: warehousePath, fieldTransforms: transforms } }],
  };
}

function sanitizePackagePhotos(rawPhotos) {
  if (!Array.isArray(rawPhotos)) return [];
  const clean = [];
  for (const item of rawPhotos.slice(0, 3)) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed.length > 0 && trimmed.length <= 220000 && SAFE_PHOTO_DATA_URI_RE.test(trimmed)) {
      clean.push(trimmed);
    }
  }
  return clean;
}

function buildPackageWrites(input, existingPkg, warehouseDoc) {
  const packageCode = sanitizeText(String(input.packageCode || ''), 32).toUpperCase();
  if (!TRACKING_RE.test(packageCode)) {
    const err = new Error('Package tracking reference must be 4-32 uppercase alphanumeric/hyphen characters.');
    err.statusCode = 400;
    throw err;
  }

  const customerUid = sanitizeText(String(input.customerUid || existingPkg?.customerUid || ''), 128);
  const customerCode = sanitizeText(String(input.customerCode || existingPkg?.customerCode || ''), 24).toUpperCase();
  const customerName = sanitizeText(String(input.customerName || existingPkg?.customerName || ''), 120);
  const customerEmail = sanitizeText(String(input.customerEmail || existingPkg?.customerEmail || ''), 160).toLowerCase();
  const warehouseId = sanitizeText(String(input.warehouseId || existingPkg?.warehouseId || ''), 64);
  const warehouseName = sanitizeText(
    String(warehouseDoc?.name || input.warehouseName || existingPkg?.warehouseName || ''),
    120
  );
  const sellerTrackingNumber = sanitizeText(String(input.sellerTrackingNumber || ''), 80);
  const description = sanitizeText(String(input.description || ''), 500);
  const status = sanitizeText(String(input.status || ''), 60);
  const progressRaw = Number(input.progress);
  const progress = Number.isFinite(progressRaw)
    ? Math.max(0, Math.min(100, Math.round(progressRaw)))
    : PACKAGE_STATUS_PROGRESS[status] ?? 20;
  const currentLocation = sanitizeText(
    String(input.currentLocation || warehouseName || warehouseDoc?.city || 'SwiftMove Warehouse'),
    120
  );
  const eta = sanitizeText(String(input.eta || 'Pending dispatch schedule'), 60);
  const weightKg = Math.max(0, Math.min(1000000, Number(input.weightKg) || 0));
  const dimensions = sanitizeText(String(input.dimensions || ''), 80);
  const notes = sanitizeText(String(input.notes || ''), 500);
  const photos = sanitizePackagePhotos(input.photos);

  if (!ID_RE.test(customerUid) || !CODE_RE.test(customerCode)) {
    const err = new Error('Valid customer UID and Customer ID are required.');
    err.statusCode = 400;
    throw err;
  }
  if (customerName.length < 2 || !EMAIL_RE.test(customerEmail)) {
    const err = new Error('Valid customer name and email are required.');
    err.statusCode = 400;
    throw err;
  }
  if (!WAREHOUSE_ID_RE.test(warehouseId) || warehouseName.length < 2) {
    const err = new Error('Valid warehouse selection is required.');
    err.statusCode = 400;
    throw err;
  }
  if (sellerTrackingNumber.length < 2 || description.length < 2) {
    const err = new Error('Seller tracking number and package description are required.');
    err.statusCode = 400;
    throw err;
  }
  if (!ALLOWED_PACKAGE_STATUSES.has(status)) {
    const err = new Error('Invalid package status.');
    err.statusCode = 400;
    throw err;
  }

  const rawEvents = Array.isArray(input.events) ? input.events.slice(0, 20) : [];
  let events = rawEvents
    .map((ev) => ({
      title: sanitizeText(String(ev?.title || ''), 140),
      location: sanitizeText(String(ev?.location || ''), 120),
      time: sanitizeText(String(ev?.time || ''), 60),
      state: ALLOWED_EVENT_STATES.has(ev?.state) ? ev.state : 'pending',
    }))
    .filter((ev) => ev.title.length > 0);

  if (events.length === 0) {
    const nowLabel = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    events = [
      {
        title: status,
        location: currentLocation,
        time: nowLabel,
        state: status === 'Delivered' ? 'done' : 'current',
      },
    ];
  }

  const isNew = !existingPkg;
  const { baseDocPrefix } = getDbUrls();
  const packagePath = `${baseDocPrefix}/packages/${packageCode}`;
  const trackingPath = `${baseDocPrefix}/tracking/${packageCode}`;

  const packageFields = {
    packageCode: encodeFirestoreValue(packageCode),
    customerUid: encodeFirestoreValue(customerUid),
    customerCode: encodeFirestoreValue(customerCode),
    customerName: encodeFirestoreValue(customerName),
    customerEmail: encodeFirestoreValue(customerEmail),
    warehouseId: encodeFirestoreValue(warehouseId),
    warehouseName: encodeFirestoreValue(warehouseName),
    sellerTrackingNumber: encodeFirestoreValue(sellerTrackingNumber),
    description: encodeFirestoreValue(description),
    status: encodeFirestoreValue(status),
    progress: encodeFirestoreValue(progress),
    currentLocation: encodeFirestoreValue(currentLocation),
    eta: encodeFirestoreValue(eta),
    weightKg: encodeFirestoreValue(weightKg),
    dimensions: encodeFirestoreValue(dimensions),
    notes: encodeFirestoreValue(notes),
    photos: encodeFirestoreValue(photos),
    events: encodeFirestoreValue(events),
  };

  const packageWrite = isNew
    ? {
        update: { name: packagePath, fields: packageFields },
        currentDocument: { exists: false },
      }
    : {
        update: { name: packagePath, fields: packageFields },
        updateMask: {
          fieldPaths: [
            'customerUid',
            'customerCode',
            'customerName',
            'customerEmail',
            'warehouseId',
            'warehouseName',
            'sellerTrackingNumber',
            'description',
            'status',
            'progress',
            'currentLocation',
            'eta',
            'weightKg',
            'dimensions',
            'notes',
            'photos',
            'events',
          ],
        },
        currentDocument: { exists: true },
      };

  const packageTransforms = isNew
    ? [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ]
    : [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }];

  const originLabel = warehouseDoc
    ? `${warehouseDoc.city}, ${warehouseDoc.country}`.slice(0, 120)
    : warehouseName;

  const trackingFields = {
    trackingNumber: encodeFirestoreValue(packageCode),
    mode: encodeFirestoreValue(`Warehouse Package (${warehouseName})`.slice(0, 60)),
    origin: encodeFirestoreValue(originLabel),
    destination: encodeFirestoreValue('Ghana (Customer Delivery)'),
    currentLocation: encodeFirestoreValue(currentLocation),
    status: encodeFirestoreValue(status),
    progress: encodeFirestoreValue(progress),
    eta: encodeFirestoreValue(eta),
    carrierRef: encodeFirestoreValue(`Seller Ref: ${sellerTrackingNumber}`.slice(0, 120)),
    events: encodeFirestoreValue(events),
  };

  const writes = [
    packageWrite,
    { transform: { document: packagePath, fieldTransforms: packageTransforms } },
    { update: { name: trackingPath, fields: trackingFields } },
    {
      transform: {
        document: trackingPath,
        fieldTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    },
  ];

  const statusChanged = isNew || existingPkg.status !== status;
  let notificationInfo = null;
  if (statusChanged) {
    const notificationId = `NTF-${Date.now().toString(36).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;
    const notifPath = `${baseDocPrefix}/notifications/${notificationId}`;
    const arrivedAtWh = status === 'Received at Warehouse';
    const title = arrivedAtWh
      ? `Package Arrived at ${warehouseName}`.slice(0, 140)
      : `Package ${packageCode}: ${status}`.slice(0, 140);
    const message = arrivedAtWh
      ? `Your package ${packageCode} (Seller Ref: ${sellerTrackingNumber}) has arrived at ${warehouseName}${
          weightKg > 0 ? ` · Weight: ${weightKg} kg` : ''
        }.`.slice(0, 500)
      : `Package ${packageCode} (${description.slice(0, 70)}) status updated to "${status}" · Location: ${currentLocation}.`.slice(
          0,
          500
        );

    writes.push(
      {
        update: {
          name: notifPath,
          fields: {
            notificationId: encodeFirestoreValue(notificationId),
            customerUid: encodeFirestoreValue(customerUid),
            packageCode: encodeFirestoreValue(packageCode),
            title: encodeFirestoreValue(title),
            message: encodeFirestoreValue(message),
            status: encodeFirestoreValue(status),
            read: encodeFirestoreValue(false),
          },
        },
        currentDocument: { exists: false },
      },
      {
        transform: {
          document: notifPath,
          fieldTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      }
    );

    notificationInfo = { notificationId, customerEmail, customerName, title, message };
  }

  return { packageCode, writes, notificationInfo };
}

async function sendOptionalPackageEmail(notificationInfo) {
  if (!notificationInfo) return;
  const resendApiKey = process.env.RESEND_API_KEY;
  if (!resendApiKey || !EMAIL_RE.test(notificationInfo.customerEmail || '')) return;
  const fromEmail = process.env.QUOTE_FROM_EMAIL || 'SwiftMove Logistics <onboarding@resend.dev>';
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [notificationInfo.customerEmail],
        subject: `[SwiftMove] ${notificationInfo.title}`,
        text: `Hello ${notificationInfo.customerName},\n\n${notificationInfo.message}\n\nSign in to your Customer Portal to view full details and tracking milestones.\n\nSwiftMove Logistics`,
      }),
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    // Optional email delivery should not fail package updates
  }
}

function toMs(ts) {
  if (!ts) return 0;
  const parsed = Date.parse(String(ts));
  return Number.isNaN(parsed) ? 0 : parsed;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  let admin;
  try {
    admin = await verifyAdminCaller(req);
  } catch (err) {
    return res.status(err.statusCode || 401).json({
      ok: false,
      authorized: false,
      error: err.message || 'Administrator authorization required',
    });
  }

  const action = typeof req.query?.action === 'string' ? req.query.action : '';

  try {
    if (req.method === 'GET' && action === 'verify') {
      return res.status(200).json({
        ok: true,
        authorized: true,
        uid: admin.uid,
        email: admin.email,
      });
    }

    if (req.method === 'GET' && action === 'overview') {
      const [shipments, quotes, rawCustomers, siteContent, warehouses, packages] = await Promise.all([
        listCollection('shipments', admin.idToken),
        listCollection('quotes', admin.idToken),
        listCollection('customers', admin.idToken),
        getOptionalDoc('siteContent/homepage', admin.idToken),
        listCollection('warehouses', admin.idToken),
        listCollection('packages', admin.idToken),
      ]);

      shipments.sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt));
      quotes.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
      rawCustomers.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
      warehouses.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      packages.sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt));

      // Project needed customer contact & Customer ID fields for verified admin (omit street address)
      const customers = rawCustomers.map((c) => {
        const uid = c.uid || c.id || '';
        return {
          uid,
          customerCode: c.customerCode || (uid ? generateCustomerCode(uid) : ''),
          displayName: c.displayName || 'Customer',
          email: c.email || '',
          company: c.company || '',
          phone: c.phone || '',
          country: c.country || '',
          createdAt: c.createdAt || null,
        };
      });

      return res.status(200).json({
        ok: true,
        shipments,
        quotes,
        customers,
        siteContent,
        warehouses,
        packages,
      });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ ok: false, error: 'Method not allowed for requested action' });
    }

    const body = await readJsonBody(req);
    const { baseDocPrefix } = getDbUrls();

    if (action === 'save-shipment') {
      const isNew = Boolean(body.isNew);
      const writes = buildShipmentWrites(body.shipment || {}, isNew);
      await commitWrites(writes, admin.idToken);
      return res.status(200).json({ ok: true });
    }

    if (action === 'delete-shipment') {
      const trackingNumber = sanitizeText(String(body.trackingNumber || ''), 32).toUpperCase();
      if (!TRACKING_RE.test(trackingNumber)) {
        return res.status(400).json({ ok: false, error: 'Valid tracking number required' });
      }
      await commitWrites(
        [
          { delete: `${baseDocPrefix}/shipments/${trackingNumber}` },
          { delete: `${baseDocPrefix}/tracking/${trackingNumber}` },
        ],
        admin.idToken
      );
      return res.status(200).json({ ok: true });
    }

    if (action === 'seed-shipments') {
      const defaults = [
        {
          trackingNumber: 'SM-204817',
          customerUid: admin.uid,
          customerName: 'Nordic Trade Imports',
          customerEmail: admin.email || 'operations@swiftmovelogistics.com',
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
          customerUid: admin.uid,
          customerName: 'MedTech Distribution UK',
          customerEmail: admin.email || 'operations@swiftmovelogistics.com',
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
          customerUid: admin.uid,
          customerName: 'Bavaria Retail Supply',
          customerEmail: admin.email || 'operations@swiftmovelogistics.com',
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

      let seeded = 0;
      for (const item of defaults) {
        const existing = await getOptionalDoc(`shipments/${item.trackingNumber}`, admin.idToken);
        const writes = buildShipmentWrites(item, !existing);
        await commitWrites(writes, admin.idToken);
        seeded += 1;
      }
      return res.status(200).json({ ok: true, seeded });
    }

    if (action === 'update-quote') {
      const referenceId = sanitizeText(String(body.referenceId || ''), 32).toUpperCase();
      const status = sanitizeText(String(body.status || ''), 32);
      const quotedAmount = sanitizeText(String(body.quotedAmount || ''), 60);
      const adminNotes = sanitizeText(String(body.adminNotes || ''), 1000);

      if (!TRACKING_RE.test(referenceId) || !ALLOWED_QUOTE_STATUSES.has(status)) {
        return res.status(400).json({ ok: false, error: 'Valid quote reference ID and status required' });
      }

      const quotePath = `${baseDocPrefix}/quotes/${referenceId}`;
      await commitWrites(
        [
          {
            update: {
              name: quotePath,
              fields: {
                status: encodeFirestoreValue(status),
                quotedAmount: encodeFirestoreValue(quotedAmount),
                adminNotes: encodeFirestoreValue(adminNotes),
              },
            },
            updateMask: { fieldPaths: ['status', 'quotedAmount', 'adminNotes'] },
            currentDocument: { exists: true },
          },
          {
            transform: {
              document: quotePath,
              fieldTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          },
        ],
        admin.idToken
      );
      return res.status(200).json({ ok: true });
    }

    if (action === 'save-site-content') {
      const heroHeadlinePrefix = sanitizeText(String(body.heroHeadlinePrefix || ''), 120);
      const heroHeadlineAccent = sanitizeText(String(body.heroHeadlineAccent || ''), 120);
      const heroSubtitle = sanitizeText(String(body.heroSubtitle || ''), 300);
      const announcementText = sanitizeText(String(body.announcementText || ''), 220);
      const announcementActive = Boolean(body.announcementActive);
      const statShipments = sanitizeText(String(body.statShipments || ''), 40);
      const statCountries = sanitizeText(String(body.statCountries || ''), 40);
      const statOnTime = sanitizeText(String(body.statOnTime || ''), 40);
      const statSupport = sanitizeText(String(body.statSupport || ''), 40);

      if (heroHeadlinePrefix.length < 2 || heroHeadlineAccent.length < 2 || heroSubtitle.length < 10) {
        return res.status(400).json({ ok: false, error: 'Valid hero headline and subtitle are required' });
      }

      const cmsPath = `${baseDocPrefix}/siteContent/homepage`;
      await commitWrites(
        [
          {
            update: {
              name: cmsPath,
              fields: {
                heroHeadlinePrefix: encodeFirestoreValue(heroHeadlinePrefix),
                heroHeadlineAccent: encodeFirestoreValue(heroHeadlineAccent),
                heroSubtitle: encodeFirestoreValue(heroSubtitle),
                announcementText: encodeFirestoreValue(announcementText),
                announcementActive: encodeFirestoreValue(announcementActive),
                statShipments: encodeFirestoreValue(statShipments),
                statCountries: encodeFirestoreValue(statCountries),
                statOnTime: encodeFirestoreValue(statOnTime),
                statSupport: encodeFirestoreValue(statSupport),
                updatedBy: encodeFirestoreValue(admin.email || 'admin'),
              },
            },
          },
          {
            transform: {
              document: cmsPath,
              fieldTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          },
        ],
        admin.idToken
      );
      return res.status(200).json({ ok: true });
    }

    if (action === 'save-warehouse') {
      const isNew = Boolean(body.isNew);
      const { warehouseId, writes } = buildWarehouseWrites(body.warehouse || {}, isNew);
      await commitWrites(writes, admin.idToken);
      return res.status(200).json({ ok: true, warehouseId });
    }

    if (action === 'delete-warehouse') {
      const warehouseId = sanitizeText(String(body.warehouseId || ''), 64);
      if (!WAREHOUSE_ID_RE.test(warehouseId)) {
        return res.status(400).json({ ok: false, error: 'Valid warehouse ID required' });
      }
      await commitWrites([{ delete: `${baseDocPrefix}/warehouses/${warehouseId}` }], admin.idToken);
      return res.status(200).json({ ok: true });
    }

    if (action === 'save-package') {
      const pkgInput = body.pkg || {};
      const code = sanitizeText(String(pkgInput.packageCode || ''), 32).toUpperCase();
      const warehouseId = sanitizeText(String(pkgInput.warehouseId || ''), 64);
      const [existingPkg, warehouseDoc] = await Promise.all([
        TRACKING_RE.test(code) ? getOptionalDoc(`packages/${code}`, admin.idToken) : null,
        WAREHOUSE_ID_RE.test(warehouseId) ? getOptionalDoc(`warehouses/${warehouseId}`, admin.idToken) : null,
      ]);

      const { packageCode, writes, notificationInfo } = buildPackageWrites(pkgInput, existingPkg, warehouseDoc);
      await commitWrites(writes, admin.idToken);
      await sendOptionalPackageEmail(notificationInfo);
      return res.status(200).json({ ok: true, packageCode, notified: Boolean(notificationInfo) });
    }

    if (action === 'delete-package') {
      const packageCode = sanitizeText(String(body.packageCode || ''), 32).toUpperCase();
      if (!TRACKING_RE.test(packageCode)) {
        return res.status(400).json({ ok: false, error: 'Valid package code required' });
      }
      await commitWrites(
        [
          { delete: `${baseDocPrefix}/packages/${packageCode}` },
          { delete: `${baseDocPrefix}/tracking/${packageCode}` },
        ],
        admin.idToken
      );
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: 'Unknown admin action' });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      ok: false,
      error: err.message || 'Admin operation failed',
    });
  }
}
