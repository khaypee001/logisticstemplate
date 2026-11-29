import { eq, desc } from 'drizzle-orm';
import { db, schema } from '../src/db/index.ts';
import { verifySupabaseToken } from '../src/lib/supabase-admin.ts';

const BOOTSTRAP_ADMIN_EMAILS = new Set(['petarh225@gmail.com', 'peterarnold370@gmail.com']);
const BOOTSTRAP_ADMIN_UID = 'eQbKunwSRzLN16KK33PRQmMnqBD3';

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
    claims = await verifySupabaseToken(idToken);
  } catch {
    const err = new Error('Invalid or expired authentication session');
    err.statusCode = 401;
    throw err;
  }

  const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : '';
  const uid = claims.sub || claims.uid;

  if (BOOTSTRAP_ADMIN_EMAILS.has(email) || uid === BOOTSTRAP_ADMIN_UID) {
    return { uid, email, idToken };
  }

  const adminRows = await db.select().from(schema.admins).where(eq(schema.admins.uid, uid)).limit(1);
  if (adminRows.length > 0 && adminRows[0].role === 'admin') {
    return { uid, email, idToken };
  }

  if (email) {
    const adminByEmail = await db.select().from(schema.admins).where(eq(schema.admins.email, email)).limit(1);
    if (adminByEmail.length > 0 && adminByEmail[0].role === 'admin') {
      return { uid, email, idToken };
    }
  }

  const userRows = await db.select().from(schema.users).where(eq(schema.users.uid, uid)).limit(1);
  if (userRows.length > 0 && userRows[0].role === 'admin') {
    return { uid, email, idToken };
  }

  const err = new Error('Forbidden: administrator authorization required');
  err.statusCode = 403;
  throw err;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  let adminUser;
  try {
    adminUser = await verifyAdminCaller(req);
  } catch (err) {
    const status = err.statusCode || 401;
    return res.status(status).json({ ok: false, error: err.message || 'Unauthorized' });
  }

  const action = typeof req.query?.action === 'string' ? req.query.action : '';

  try {
    if (req.method === 'GET' && action === 'verify') {
      return res.status(200).json({
        ok: true,
        admin: true,
        authorized: true,
        uid: adminUser.uid,
        email: adminUser.email,
        source: 'cloudsql',
      });
    }

    if (req.method === 'GET' && action === 'overview') {
      const [allShipments, allQuotes, allCustomers, allWarehouses, allPackages, contentRows] =
        await Promise.all([
          db.select().from(schema.shipments).orderBy(desc(schema.shipments.createdAt)),
          db.select().from(schema.quotes).orderBy(desc(schema.quotes.createdAt)),
          db.select().from(schema.users).orderBy(desc(schema.users.createdAt)),
          db.select().from(schema.warehouses).orderBy(desc(schema.warehouses.createdAt)),
          db.select().from(schema.packages).orderBy(desc(schema.packages.createdAt)),
          db.select().from(schema.siteContent).where(eq(schema.siteContent.key, 'homepage')).limit(1),
        ]);

      return res.status(200).json({
        ok: true,
        shipments: allShipments,
        quotes: allQuotes,
        customers: allCustomers,
        warehouses: allWarehouses,
        packages: allPackages,
        siteContent: contentRows[0] || null,
        source: 'cloudsql',
      });
    }

    if (action === 'save-shipment') {
      const body = req.body || {};
      const s = body.shipment;
      if (!s || !s.trackingNumber) {
        return res.status(400).json({ ok: false, error: 'Tracking number is required' });
      }

      await db
        .insert(schema.shipments)
        .values({
          trackingNumber: s.trackingNumber.trim().toUpperCase(),
          customerUid: s.customerUid || null,
          customerName: s.customerName || '',
          customerEmail: s.customerEmail || '',
          mode: s.mode || 'Freight',
          origin: s.origin || '',
          destination: s.destination || '',
          currentLocation: s.currentLocation || '',
          status: s.status || 'Requested',
          progress: Number(s.progress) || 0,
          eta: s.eta || '',
          weightKg: Number(s.weightKg) || 0,
          carrierRef: s.carrierRef || '',
          cargoDescription: s.cargoDescription || '',
          events: Array.isArray(s.events) ? s.events : [],
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.shipments.trackingNumber,
          set: {
            customerUid: s.customerUid || null,
            customerName: s.customerName || '',
            customerEmail: s.customerEmail || '',
            mode: s.mode || 'Freight',
            origin: s.origin || '',
            destination: s.destination || '',
            currentLocation: s.currentLocation || '',
            status: s.status || 'Requested',
            progress: Number(s.progress) || 0,
            eta: s.eta || '',
            weightKg: Number(s.weightKg) || 0,
            carrierRef: s.carrierRef || '',
            cargoDescription: s.cargoDescription || '',
            events: Array.isArray(s.events) ? s.events : [],
            updatedAt: new Date(),
          },
        });

      return res.status(200).json({ ok: true, saved: s.trackingNumber });
    }

    if (action === 'delete-shipment') {
      const body = req.body || {};
      const trackingNumber = (body.trackingNumber || '').trim().toUpperCase();
      if (!trackingNumber) {
        return res.status(400).json({ ok: false, error: 'Tracking number required' });
      }
      await db.delete(schema.shipments).where(eq(schema.shipments.trackingNumber, trackingNumber));
      return res.status(200).json({ ok: true, deleted: trackingNumber });
    }

    if (action === 'seed-shipments') {
      const initial = [
        {
          trackingNumber: 'SM-204817',
          customerUid: adminUser.uid,
          customerName: 'Nordic Trade Imports',
          customerEmail: adminUser.email,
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
          customerUid: adminUser.uid,
          customerName: 'MedTech Distribution UK',
          customerEmail: adminUser.email,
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
          customerUid: adminUser.uid,
          customerName: 'Bavaria Retail Supply',
          customerEmail: adminUser.email,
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

      for (const item of initial) {
        await db
          .insert(schema.shipments)
          .values(item)
          .onConflictDoNothing();
      }

      return res.status(200).json({ ok: true, seeded: initial.length });
    }

    if (action === 'update-quote') {
      const body = req.body || {};
      const ref = (body.referenceId || '').trim();
      if (!ref) {
        return res.status(400).json({ ok: false, error: 'Reference ID required' });
      }

      await db
        .update(schema.quotes)
        .set({
          status: body.status || 'Reviewed',
          quotedAmount: body.quotedAmount || '',
          adminNotes: body.adminNotes || '',
          updatedAt: new Date(),
        })
        .where(eq(schema.quotes.referenceId, ref));

      return res.status(200).json({ ok: true, updated: ref });
    }

    if (action === 'save-site-content') {
      const body = req.body || {};
      await db
        .insert(schema.siteContent)
        .values({
          key: 'homepage',
          heroHeadlinePrefix: body.heroHeadlinePrefix || 'Moving Your World.',
          heroHeadlineAccent: body.heroHeadlineAccent || 'Delivering Confidence.',
          heroSubtitle: body.heroSubtitle || '',
          announcementActive: Boolean(body.announcementActive),
          announcementText: body.announcementText || '',
          statShipments: body.statShipments || '',
          statCountries: body.statCountries || '',
          statOnTime: body.statOnTime || '',
          statSupport: body.statSupport || '',
          updatedBy: adminUser.email,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.siteContent.key,
          set: {
            heroHeadlinePrefix: body.heroHeadlinePrefix || 'Moving Your World.',
            heroHeadlineAccent: body.heroHeadlineAccent || 'Delivering Confidence.',
            heroSubtitle: body.heroSubtitle || '',
            announcementActive: Boolean(body.announcementActive),
            announcementText: body.announcementText || '',
            statShipments: body.statShipments || '',
            statCountries: body.statCountries || '',
            statOnTime: body.statOnTime || '',
            statSupport: body.statSupport || '',
            updatedBy: adminUser.email,
            updatedAt: new Date(),
          },
        });

      return res.status(200).json({ ok: true });
    }

    if (action === 'save-warehouse') {
      const body = req.body || {};
      const wh = body.warehouse;
      if (!wh || !wh.warehouseId || !wh.name || !wh.code) {
        return res.status(400).json({ ok: false, error: 'Valid warehouse required' });
      }

      await db
        .insert(schema.warehouses)
        .values({
          warehouseId: wh.warehouseId,
          name: wh.name,
          code: wh.code,
          country: wh.country || '',
          city: wh.city || '',
          streetAddress: wh.streetAddress || '',
          postalCode: wh.postalCode || '',
          phone: wh.phone || '',
          contactName: wh.contactName || '',
          instructions: wh.instructions || '',
          active: wh.active !== false,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.warehouses.warehouseId,
          set: {
            name: wh.name,
            code: wh.code,
            country: wh.country || '',
            city: wh.city || '',
            streetAddress: wh.streetAddress || '',
            postalCode: wh.postalCode || '',
            phone: wh.phone || '',
            contactName: wh.contactName || '',
            instructions: wh.instructions || '',
            active: wh.active !== false,
            updatedAt: new Date(),
          },
        });

      return res.status(200).json({ ok: true, saved: wh.warehouseId });
    }

    if (action === 'delete-warehouse') {
      const body = req.body || {};
      const id = (body.warehouseId || '').trim();
      if (!id) return res.status(400).json({ ok: false, error: 'Warehouse ID required' });
      await db.delete(schema.warehouses).where(eq(schema.warehouses.warehouseId, id));
      return res.status(200).json({ ok: true, deleted: id });
    }

    if (action === 'save-package') {
      const body = req.body || {};
      const p = body.pkg;
      if (!p || !p.packageCode) {
        return res.status(400).json({ ok: false, error: 'Package code required' });
      }

      const packageCode = p.packageCode.trim().toUpperCase();
      await db
        .insert(schema.packages)
        .values({
          packageCode,
          customerUid: p.customerUid || null,
          customerCode: p.customerCode || '',
          customerName: p.customerName || '',
          customerEmail: p.customerEmail || '',
          warehouseId: p.warehouseId || '',
          warehouseName: p.warehouseName || '',
          sellerTrackingNumber: p.sellerTrackingNumber || '',
          status: p.status || 'Received at Warehouse',
          progress: Number(p.progress) || 20,
          currentLocation: p.currentLocation || '',
          eta: p.eta || '',
          weightKg: Number(p.weightKg) || 0,
          dimensions: p.dimensions || '',
          description: p.description || '',
          notes: p.notes || '',
          photos: Array.isArray(p.photos) ? p.photos : [],
          events: Array.isArray(p.events) ? p.events : [],
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.packages.packageCode,
          set: {
            customerUid: p.customerUid || null,
            customerCode: p.customerCode || '',
            customerName: p.customerName || '',
            customerEmail: p.customerEmail || '',
            warehouseId: p.warehouseId || '',
            warehouseName: p.warehouseName || '',
            sellerTrackingNumber: p.sellerTrackingNumber || '',
            status: p.status || 'Received at Warehouse',
            progress: Number(p.progress) || 20,
            currentLocation: p.currentLocation || '',
            eta: p.eta || '',
            weightKg: Number(p.weightKg) || 0,
            dimensions: p.dimensions || '',
            description: p.description || '',
            notes: p.notes || '',
            photos: Array.isArray(p.photos) ? p.photos : [],
            events: Array.isArray(p.events) ? p.events : [],
            updatedAt: new Date(),
          },
        });

      let notified = false;
      if (p.customerUid) {
        try {
          const notifId = `notif-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
          await db.insert(schema.notifications).values({
            notificationId: notifId,
            customerUid: p.customerUid,
            title: `Package ${packageCode} Updated: ${p.status}`,
            message: `Your incoming parcel (${p.description || packageCode}) status updated to ${p.status} at ${p.currentLocation || 'warehouse'}.`,
            packageCode,
            read: false,
          });
          notified = true;
        } catch (e) {
          console.error('Notification creation error:', e);
        }
      }

      return res.status(200).json({ ok: true, saved: packageCode, notified });
    }

    if (action === 'delete-package') {
      const body = req.body || {};
      const code = (body.packageCode || '').trim().toUpperCase();
      if (!code) return res.status(400).json({ ok: false, error: 'Package code required' });
      await db.delete(schema.packages).where(eq(schema.packages.packageCode, code));
      return res.status(200).json({ ok: true, deleted: code });
    }

    return res.status(400).json({ ok: false, error: `Unknown admin action: ${action}` });
  } catch (err) {
    console.error('Admin API error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Admin operation failed' });
  }
}
