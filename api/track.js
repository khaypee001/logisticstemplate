const SHIPMENTS = {
  'SM-204817': {
    reference: 'SM-204817',
    mode: 'Ocean freight (FCL 40 ft)',
    origin: 'Lagos (NGAPP)',
    destination: 'Hamburg (DEHAM)',
    status: 'In transit by sea',
    progress: 62,
    eta: '06 Dec 2026',
    carrierRef: 'MV Nordic Horizon · V.418E',
    events: [
      { title: 'Booking confirmed', time: '10 Nov, 09:12 UTC', state: 'done' },
      { title: 'Container gated in at origin', time: '12 Nov, 14:30 UTC', state: 'done' },
      { title: 'Vessel departed Lagos', time: '15 Nov, 22:05 UTC', state: 'done' },
      { title: 'In transit — North Atlantic corridor', time: 'Live status', state: 'current' },
      { title: 'Import customs pre-clearance', time: 'Est. 03 Dec', state: 'pending' },
      { title: 'Final delivery to consignee', time: 'Est. 06 Dec', state: 'pending' },
    ],
  },
  'SM-883410': {
    reference: 'SM-883410',
    mode: 'Air freight (Priority Express)',
    origin: 'Shanghai (PVG)',
    destination: 'London (LHR)',
    status: 'Customs cleared',
    progress: 84,
    eta: '29 Nov 2026',
    carrierRef: 'AWB 176-48291034',
    events: [
      { title: 'Air waybill issued', time: '26 Nov, 07:40 UTC', state: 'done' },
      { title: 'Departed Shanghai Pudong (PVG)', time: '26 Nov, 23:15 UTC', state: 'done' },
      { title: 'Arrived London Heathrow (LHR)', time: '27 Nov, 11:05 UTC', state: 'done' },
      { title: 'UK import customs cleared', time: '28 Nov, 06:20 UTC', state: 'current' },
      { title: 'Out for final road delivery', time: 'Est. 29 Nov', state: 'pending' },
    ],
  },
  'SM-519024': {
    reference: 'SM-519024',
    mode: 'Road delivery (Full Truckload)',
    origin: 'Rotterdam, NL',
    destination: 'Munich, DE',
    status: 'Delivered',
    progress: 100,
    eta: 'Delivered 27 Nov 2026',
    carrierRef: 'TRK-EU-9042',
    events: [
      { title: 'Trailer loaded at Rotterdam hub', time: '25 Nov, 08:15 CET', state: 'done' },
      { title: 'Crossed Venlo border checkpoint', time: '25 Nov, 13:40 CET', state: 'done' },
      { title: 'Arrived Munich distribution dock', time: '27 Nov, 09:05 CET', state: 'done' },
      { title: 'Proof of delivery signed', time: '27 Nov, 09:32 CET', state: 'done' },
    ],
  },
  'SM-774192': {
    reference: 'SM-774192',
    mode: 'Customs & Warehousing (LCL)',
    origin: 'Singapore (SGSIN)',
    destination: 'Los Angeles (USLAX)',
    status: 'Booked & awaiting pickup',
    progress: 22,
    eta: '18 Dec 2026',
    carrierRef: 'LCL Consolidation #SG-119',
    events: [
      { title: 'Booking confirmed & space allocated', time: '27 Nov, 16:00 SGT', state: 'done' },
      { title: 'Cargo consolidation at warehouse', time: 'In progress', state: 'current' },
      { title: 'Export customs clearance', time: 'Est. 30 Nov', state: 'pending' },
      { title: 'Vessel departure', time: 'Est. 02 Dec', state: 'pending' },
      { title: 'Arrival & deconsolidation in LA', time: 'Est. 18 Dec', state: 'pending' },
    ],
  },
};

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const rawRef = typeof req.query?.ref === 'string' ? req.query.ref : '';
  const normalized = rawRef.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);

  if (!normalized) {
    return res.status(400).json({ ok: false, error: 'Enter a valid tracking reference.' });
  }

  const shipment = SHIPMENTS[normalized];
  if (!shipment) {
    return res.status(404).json({
      ok: false,
      error: `No shipment found for reference ${normalized}. Check the code or try SM-204817.`,
    });
  }

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ ok: true, shipment });
}
