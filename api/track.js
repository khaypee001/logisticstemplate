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

const FALLBACK_SHIPMENTS = {
  'SM-204817': {
    reference: 'SM-204817',
    trackingNumber: 'SM-204817',
    mode: 'Ocean Freight (FCL 40 ft)',
    origin: 'Lagos (NGAPP)',
    destination: 'Hamburg (DEHAM)',
    currentLocation: 'North Atlantic Corridor',
    status: 'In Transit',
    progress: 62,
    eta: '06 Dec 2026',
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
  'SM-883410': {
    reference: 'SM-883410',
    trackingNumber: 'SM-883410',
    mode: 'Air Freight (Priority Express)',
    origin: 'Shanghai (PVG)',
    destination: 'London (LHR)',
    currentLocation: 'London Heathrow Cargo Hub',
    status: 'Customs Clearance',
    progress: 84,
    eta: '29 Nov 2026',
    carrierRef: 'AWB 176-48291034',
    events: [
      { title: 'Air waybill issued', location: 'Shanghai, CN', time: '26 Nov, 07:40 UTC', state: 'done' },
      { title: 'Departed Shanghai Pudong (PVG)', location: 'PVG Air Cargo', time: '26 Nov, 23:15 UTC', state: 'done' },
      { title: 'Arrived London Heathrow (LHR)', location: 'LHR Terminal', time: '27 Nov, 11:05 UTC', state: 'done' },
      { title: 'UK import customs cleared', location: 'London, UK', time: '28 Nov, 06:20 UTC', state: 'current' },
      { title: 'Out for final road delivery', location: 'London, UK', time: 'Est. 29 Nov', state: 'pending' },
    ],
  },
  'SM-519024': {
    reference: 'SM-519024',
    trackingNumber: 'SM-519024',
    mode: 'Road Transport (Full Truckload)',
    origin: 'Rotterdam, NL',
    destination: 'Munich, DE',
    currentLocation: 'Munich Distribution Dock',
    status: 'Delivered',
    progress: 100,
    eta: 'Delivered 27 Nov 2026',
    carrierRef: 'TRK-EU-9042',
    events: [
      { title: 'Trailer loaded at Rotterdam hub', location: 'Rotterdam, NL', time: '25 Nov, 08:15 CET', state: 'done' },
      { title: 'Crossed Venlo border checkpoint', location: 'Venlo, NL/DE', time: '25 Nov, 13:40 CET', state: 'done' },
      { title: 'Arrived Munich distribution dock', location: 'Munich, DE', time: '27 Nov, 09:05 CET', state: 'done' },
      { title: 'Proof of delivery signed', location: 'Munich, DE', time: '27 Nov, 09:32 CET', state: 'done' },
    ],
  },
  'SM-774192': {
    reference: 'SM-774192',
    trackingNumber: 'SM-774192',
    mode: 'Customs & Warehousing (LCL)',
    origin: 'Singapore (SGSIN)',
    destination: 'Los Angeles (USLAX)',
    currentLocation: 'Singapore Consolidation Hub',
    status: 'Booked',
    progress: 22,
    eta: '18 Dec 2026',
    carrierRef: 'LCL Consolidation #SG-119',
    events: [
      { title: 'Booking confirmed & space allocated', location: 'Singapore', time: '27 Nov, 16:00 SGT', state: 'done' },
      { title: 'Cargo consolidation at warehouse', location: 'Singapore Hub', time: 'In progress', state: 'current' },
      { title: 'Export customs clearance', location: 'Singapore (SGSIN)', time: 'Est. 30 Nov', state: 'pending' },
      { title: 'Vessel departure', location: 'Singapore Port', time: 'Est. 02 Dec', state: 'pending' },
      { title: 'Arrival & deconsolidation in LA', location: 'Los Angeles (USLAX)', time: 'Est. 18 Dec', state: 'pending' },
    ],
  },
};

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
    for (const key of Object.keys(fields)) {
      out[key] = decodeFirestoreValue(fields[key]);
    }
    return out;
  }
  return null;
}

async function fetchTrackingFromFirestore(refCode) {
  if (!firebaseConfig?.projectId || !firebaseConfig?.apiKey) return null;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/tracking/${encodeURIComponent(
    refCode
  )}?key=${encodeURIComponent(firebaseConfig.apiKey)}`;

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return null;
    const doc = await resp.json();
    if (!doc?.fields) return null;
    const decoded = {};
    for (const key of Object.keys(doc.fields)) {
      decoded[key] = decodeFirestoreValue(doc.fields[key]);
    }
    return {
      reference: decoded.trackingNumber || refCode,
      trackingNumber: decoded.trackingNumber || refCode,
      mode: decoded.mode || 'Freight',
      origin: decoded.origin || '',
      destination: decoded.destination || '',
      currentLocation: decoded.currentLocation || decoded.origin || '',
      status: decoded.status || 'In Transit',
      progress: Number(decoded.progress) || 0,
      eta: decoded.eta || 'Pending',
      carrierRef: decoded.carrierRef || '',
      events: Array.isArray(decoded.events) ? decoded.events : [],
    };
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const rawRef = typeof req.query?.ref === 'string' ? req.query.ref : '';
  const normalized = rawRef.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);

  if (!normalized || normalized.length < 4) {
    return res.status(400).json({ ok: false, error: 'Enter a valid tracking reference.' });
  }

  const liveShipment = await fetchTrackingFromFirestore(normalized);
  if (liveShipment) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true, source: 'firestore', shipment: liveShipment });
  }

  const fallback = FALLBACK_SHIPMENTS[normalized];
  if (!fallback) {
    return res.status(404).json({
      ok: false,
      error: `No shipment found for reference ${normalized}. Check the tracking number or try SM-204817.`,
    });
  }

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ ok: true, source: 'catalog', shipment: fallback });
}
