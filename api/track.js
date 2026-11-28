import { eq } from 'drizzle-orm';
import { db, schema } from '../src/db/index.ts';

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
};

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

  try {
    const shipRows = await db
      .select()
      .from(schema.shipments)
      .where(eq(schema.shipments.trackingNumber, normalized))
      .limit(1);

    if (shipRows.length > 0) {
      const s = shipRows[0];
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        ok: true,
        source: 'cloudsql',
        shipment: {
          reference: s.trackingNumber,
          trackingNumber: s.trackingNumber,
          mode: s.mode || 'Freight',
          origin: s.origin || '',
          destination: s.destination || '',
          currentLocation: s.currentLocation || s.origin || '',
          status: s.status || 'In Transit',
          progress: Number(s.progress) || 0,
          eta: s.eta || 'Pending',
          carrierRef: s.carrierRef || '',
          cargoDescription: s.cargoDescription || '',
          events: Array.isArray(s.events) ? s.events : [],
        },
      });
    }

    const pkgRows = await db
      .select()
      .from(schema.packages)
      .where(eq(schema.packages.packageCode, normalized))
      .limit(1);

    if (pkgRows.length > 0) {
      const p = pkgRows[0];
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        ok: true,
        source: 'cloudsql',
        shipment: {
          reference: p.packageCode,
          trackingNumber: p.packageCode,
          mode: 'Parcel Consolidation',
          origin: p.warehouseName || 'Warehouse',
          destination: 'Destination Hub',
          currentLocation: p.currentLocation || p.warehouseName || '',
          status: p.status || 'Received at Warehouse',
          progress: Number(p.progress) || 20,
          eta: p.eta || 'Pending',
          carrierRef: p.sellerTrackingNumber || '',
          cargoDescription: p.description || '',
          events: Array.isArray(p.events) ? p.events : [],
        },
      });
    }
  } catch (err) {
    console.error('Tracking query error:', err);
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
