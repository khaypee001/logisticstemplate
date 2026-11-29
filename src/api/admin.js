import { eq, desc, and, inArray } from 'drizzle-orm';
import { db, schema } from '../db/index.ts';
import { verifySupabaseToken } from '../lib/supabase-admin.ts';
import { createAndBroadcastNotification, broadcastSiteStatsUpdated } from '../lib/realtime-hub.ts';
import {
  computeItemFeeCents,
  computeServiceFeeCents,
  formatMoneyCents,
  generateInvoiceNumber,
  generateTestPaymentReference,
  normalizeCurrency,
} from '../lib/billing.ts';

const BOOTSTRAP_ADMIN_EMAILS = new Set(['petarh225@gmail.com', 'peterarnold370@gmail.com']);
const BOOTSTRAP_ADMIN_UID = 'eQbKunwSRzLN16KK33PRQmMnqBD3';

async function resolveCustomerUid({ customerUid, customerEmail, customerCode }) {
  if (customerUid && String(customerUid).trim()) {
    return String(customerUid).trim();
  }
  const email = String(customerEmail || '').trim().toLowerCase();
  if (email) {
    try {
      const byEmail = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
      if (byEmail.length > 0 && byEmail[0].uid) return byEmail[0].uid;
    } catch {}
  }
  const code = String(customerCode || '').trim().toUpperCase();
  if (code) {
    try {
      const byCode = await db.select().from(schema.users).where(eq(schema.users.customerCode, code)).limit(1);
      if (byCode.length > 0 && byCode[0].uid) return byCode[0].uid;
    } catch {}
  }
  return null;
}

function incrementFormattedStat(raw, delta = 1) {
  const str = String(raw || '').trim() || '48,000+';
  const kMatch = str.match(/^([\d,.]+)\s*k(\+?)$/i);
  if (kMatch) {
    const base = Math.round(Number(kMatch[1].replace(/,/g, '')) * 1000);
    if (!Number.isNaN(base)) {
      return `${(base + delta).toLocaleString('en-US')}${kMatch[2] || '+'}`;
    }
  }
  const numMatch = str.match(/^([^\d]*)([\d,]+)(\+?)$/);
  if (numMatch) {
    const base = Number(numMatch[2].replace(/,/g, ''));
    if (!Number.isNaN(base)) {
      return `${numMatch[1]}${(base + delta).toLocaleString('en-US')}${numMatch[3]}`;
    }
  }
  return str;
}

async function recordSuccessfulDeliveryStats({ destination = '', isNewHub = false, updatedBy = 'system' }) {
  try {
    const rows = await db
      .select()
      .from(schema.siteContent)
      .where(eq(schema.siteContent.key, 'homepage'))
      .limit(1);
    const current = rows[0] || {
      key: 'homepage',
      heroHeadlinePrefix: 'Moving Your World.',
      heroHeadlineAccent: 'Delivering Confidence.',
      heroSubtitle: 'Reliable freight forwarding and logistics solutions connecting your business to the world.',
      announcementActive: false,
      announcementText: '',
      statShipments: '48,000+',
      statCountries: '120+',
      statOnTime: '98.6%',
      statSupport: '24/7',
    };

    const nextShipments = incrementFormattedStat(current.statShipments || '48,000+', 1);
    const nextCountries = isNewHub
      ? incrementFormattedStat(current.statCountries || '120+', 1)
      : current.statCountries || '120+';

    // Update on-time percentage gently on milestones up to 99.9%
    let nextOnTime = current.statOnTime || '98.6%';
    const pctMatch = String(nextOnTime).match(/^([\d.]+)%$/);
    const shipCountNum = Number(nextShipments.replace(/[^\d]/g, '')) || 0;
    if (pctMatch && shipCountNum > 0 && shipCountNum % 5 === 0) {
      const pct = Number(pctMatch[1]);
      if (!Number.isNaN(pct) && pct < 99.9) {
        nextOnTime = `${Math.min(99.9, +(pct + 0.1).toFixed(1))}%`;
      }
    }

    const updatedRows = await db
      .insert(schema.siteContent)
      .values({
        key: 'homepage',
        heroHeadlinePrefix: current.heroHeadlinePrefix || 'Moving Your World.',
        heroHeadlineAccent: current.heroHeadlineAccent || 'Delivering Confidence.',
        heroSubtitle: current.heroSubtitle || '',
        announcementActive: Boolean(current.announcementActive),
        announcementText: current.announcementText || '',
        statShipments: nextShipments,
        statCountries: nextCountries,
        statOnTime: nextOnTime,
        statSupport: current.statSupport || '24/7',
        updatedBy,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.siteContent.key,
        set: {
          statShipments: nextShipments,
          statCountries: nextCountries,
          statOnTime: nextOnTime,
          updatedBy,
          updatedAt: new Date(),
        },
      })
      .returning();

    const savedContent = updatedRows[0] || {
      ...current,
      statShipments: nextShipments,
      statCountries: nextCountries,
      statOnTime: nextOnTime,
    };

    broadcastSiteStatsUpdated(savedContent);
    return savedContent;
  } catch (err) {
    console.error('Failed to update delivery stats:', err);
    return null;
  }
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
      const [allShipments, allQuotes, allCustomers, allWarehouses, allPackages, contentRows, adminNotifs, allInvoices] =
        await Promise.all([
          db.select().from(schema.shipments).orderBy(desc(schema.shipments.createdAt)),
          db.select().from(schema.quotes).orderBy(desc(schema.quotes.createdAt)),
          db.select().from(schema.users).orderBy(desc(schema.users.createdAt)),
          db.select().from(schema.warehouses).orderBy(desc(schema.warehouses.createdAt)),
          db.select().from(schema.packages).orderBy(desc(schema.packages.createdAt)),
          db.select().from(schema.siteContent).where(eq(schema.siteContent.key, 'homepage')).limit(1),
          db
            .select()
            .from(schema.notifications)
            .where(eq(schema.notifications.customerUid, '__ADMIN__'))
            .orderBy(desc(schema.notifications.createdAt)),
          db.select().from(schema.invoices).orderBy(desc(schema.invoices.createdAt)),
        ]);

      return res.status(200).json({
        ok: true,
        shipments: allShipments,
        quotes: allQuotes,
        customers: allCustomers,
        warehouses: allWarehouses,
        packages: allPackages,
        siteContent: contentRows[0] || null,
        notifications: adminNotifs,
        invoices: allInvoices,
        source: 'cloudsql',
      });
    }

    if (req.method === 'GET' && action === 'notifications') {
      const list = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.customerUid, '__ADMIN__'))
        .orderBy(desc(schema.notifications.createdAt));
      return res.status(200).json({ ok: true, notifications: list });
    }

    if (req.method === 'POST' && action === 'mark-notification-read') {
      const body = req.body || {};
      const id = body.notificationId;
      if (id) {
        await db
          .update(schema.notifications)
          .set({ read: true })
          .where(
            and(
              eq(schema.notifications.notificationId, id),
              eq(schema.notifications.customerUid, '__ADMIN__')
            )
          );
      }
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'POST' && action === 'mark-all-notifications-read') {
      const body = req.body || {};
      const ids = Array.isArray(body.notificationIds) ? body.notificationIds : [];
      if (ids.length > 0) {
        await db
          .update(schema.notifications)
          .set({ read: true })
          .where(
            and(
              inArray(schema.notifications.notificationId, ids),
              eq(schema.notifications.customerUid, '__ADMIN__')
            )
          );
      } else {
        await db
          .update(schema.notifications)
          .set({ read: true })
          .where(eq(schema.notifications.customerUid, '__ADMIN__'));
      }
      return res.status(200).json({ ok: true });
    }

    if (action === 'save-shipment') {
      const body = req.body || {};
      const s = body.shipment;
      if (!s || !s.trackingNumber) {
        return res.status(400).json({ ok: false, error: 'Tracking number is required' });
      }

      const trackingNumber = s.trackingNumber.trim().toUpperCase();
      const targetUid = await resolveCustomerUid({
        customerUid: s.customerUid,
        customerEmail: s.customerEmail,
      });

      const existingShipRows = await db
        .select()
        .from(schema.shipments)
        .where(eq(schema.shipments.trackingNumber, trackingNumber))
        .limit(1);
      const prevStatus = existingShipRows[0]?.status || '';
      const becameDelivered = (s.status || '') === 'Delivered' && prevStatus !== 'Delivered';

      let isNewHub = false;
      if (becameDelivered && s.destination) {
        const destNorm = String(s.destination).trim().toLowerCase();
        const otherShips = await db.select().from(schema.shipments);
        isNewHub = !otherShips.some(
          (item) =>
            item.trackingNumber !== trackingNumber &&
            String(item.destination || '').trim().toLowerCase() === destNorm
        );
      }

      await db
        .insert(schema.shipments)
        .values({
          trackingNumber,
          customerUid: targetUid || null,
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
          feeCents: Math.max(0, Math.round(Number(s.feeCents) || 0)),
          feeCurrency: normalizeCurrency(s.feeCurrency || 'GHS'),
          carrierRef: s.carrierRef || '',
          cargoDescription: s.cargoDescription || '',
          events: Array.isArray(s.events) ? s.events : [],
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.shipments.trackingNumber,
          set: {
            customerUid: targetUid || null,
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
            feeCents: Math.max(0, Math.round(Number(s.feeCents) || 0)),
            feeCurrency: normalizeCurrency(s.feeCurrency || 'GHS'),
            carrierRef: s.carrierRef || '',
            cargoDescription: s.cargoDescription || '',
            events: Array.isArray(s.events) ? s.events : [],
            updatedAt: new Date(),
          },
        });

      let notification = null;
      if (targetUid) {
        notification = await createAndBroadcastNotification({
          customerUid: targetUid,
          title: `Shipment ${trackingNumber}: ${s.status || 'Updated'}`,
          message: `Shipment ${trackingNumber} (${s.origin || 'Origin'} → ${s.destination || 'Destination'}) is ${s.status || 'updated'}${s.currentLocation ? ` at ${s.currentLocation}` : ''}.`,
          packageCode: trackingNumber,
        });
      }

      let updatedSiteContent = null;
      if (becameDelivered) {
        updatedSiteContent = await recordSuccessfulDeliveryStats({
          destination: s.destination || '',
          isNewHub,
          updatedBy: adminUser.email,
        });
      }

      return res.status(200).json({
        ok: true,
        saved: s.trackingNumber,
        notified: Boolean(notification),
        notification,
        siteContent: updatedSiteContent,
      });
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

      const existingQuotes = await db
        .select()
        .from(schema.quotes)
        .where(eq(schema.quotes.referenceId, ref))
        .limit(1);
      const quoteRow = existingQuotes[0] || null;

      await db
        .update(schema.quotes)
        .set({
          status: body.status || 'Reviewed',
          quotedAmount: body.quotedAmount || '',
          adminNotes: body.adminNotes || '',
          updatedAt: new Date(),
        })
        .where(eq(schema.quotes.referenceId, ref));

      let notification = null;
      if (quoteRow) {
        const targetUid = await resolveCustomerUid({
          customerUid: quoteRow.customerUid,
          customerEmail: quoteRow.email,
        });
        if (targetUid) {
          notification = await createAndBroadcastNotification({
            customerUid: targetUid,
            title: `Quote ${ref}: ${body.status || 'Reviewed'}`,
            message: `${body.quotedAmount ? `Quoted ${body.quotedAmount}. ` : ''}${body.adminNotes || 'Your quote request has been updated by SwiftMove operations.'}`,
            packageCode: ref,
          });
        }
      }

      return res.status(200).json({ ok: true, updated: ref, notified: Boolean(notification), notification });
    }

    if (action === 'save-site-content') {
      const body = req.body || {};
      const savedRows = await db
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
        })
        .returning();

      const savedContent = savedRows[0] || null;
      if (savedContent) broadcastSiteStatsUpdated(savedContent);

      return res.status(200).json({ ok: true, siteContent: savedContent });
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
      const targetUid = await resolveCustomerUid({
        customerUid: p.customerUid,
        customerEmail: p.customerEmail,
        customerCode: p.customerCode,
      });

      const existingPkgRows = await db
        .select()
        .from(schema.packages)
        .where(eq(schema.packages.packageCode, packageCode))
        .limit(1);
      const prevPkgStatus = existingPkgRows[0]?.status || '';
      const becameDelivered = (p.status || '') === 'Delivered' && prevPkgStatus !== 'Delivered';

      await db
        .insert(schema.packages)
        .values({
          packageCode,
          customerUid: targetUid || null,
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
          feeCents: Math.max(0, Math.round(Number(p.feeCents) || 0)),
          feeCurrency: normalizeCurrency(p.feeCurrency || 'GHS'),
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
            customerUid: targetUid || null,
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
            feeCents: Math.max(0, Math.round(Number(p.feeCents) || 0)),
            feeCurrency: normalizeCurrency(p.feeCurrency || 'GHS'),
            dimensions: p.dimensions || '',
            description: p.description || '',
            notes: p.notes || '',
            photos: Array.isArray(p.photos) ? p.photos : [],
            events: Array.isArray(p.events) ? p.events : [],
            updatedAt: new Date(),
          },
        });

      let notification = null;
      if (targetUid) {
        notification = await createAndBroadcastNotification({
          customerUid: targetUid,
          title: `Package ${packageCode} Updated: ${p.status}`,
          message: `Your incoming parcel (${p.description || packageCode}) status updated to ${p.status} at ${p.currentLocation || 'warehouse'}.`,
          packageCode,
        });
      }

      let updatedSiteContent = null;
      if (becameDelivered) {
        updatedSiteContent = await recordSuccessfulDeliveryStats({
          destination: p.currentLocation || '',
          isNewHub: false,
          updatedBy: adminUser.email,
        });
      }

      return res.status(200).json({
        ok: true,
        saved: packageCode,
        notified: Boolean(notification),
        notification,
        siteContent: updatedSiteContent,
      });
    }

    if (action === 'delete-package') {
      const body = req.body || {};
      const code = (body.packageCode || '').trim().toUpperCase();
      if (!code) return res.status(400).json({ ok: false, error: 'Package code required' });
      await db.delete(schema.packages).where(eq(schema.packages.packageCode, code));
      return res.status(200).json({ ok: true, deleted: code });
    }

    if (req.method === 'GET' && action === 'invoices') {
      const list = await db.select().from(schema.invoices).orderBy(desc(schema.invoices.createdAt));
      return res.status(200).json({ ok: true, invoices: list });
    }

    if (req.method === 'POST' && action === 'confirm-payment') {
      const body = req.body || {};
      const invoiceNumber = String(body.invoiceNumber || '').trim().toUpperCase();
      if (!invoiceNumber) {
        return res.status(400).json({ ok: false, error: 'Invoice number is required.' });
      }

      const rows = await db
        .select()
        .from(schema.invoices)
        .where(eq(schema.invoices.invoiceNumber, invoiceNumber))
        .limit(1);
      const existing = rows[0];
      if (!existing) {
        return res.status(404).json({ ok: false, error: `Invoice ${invoiceNumber} not found.` });
      }

      if (existing.status === 'Confirmed & Invoiced') {
        return res.status(200).json({ ok: true, invoice: existing, alreadyConfirmed: true });
      }

      const now = new Date();
      const dateStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
      const updatedRows = await db
        .update(schema.invoices)
        .set({
          status: 'Confirmed & Invoiced',
          confirmedBy: adminUser.email,
          confirmedAt: now,
          updatedAt: now,
        })
        .where(eq(schema.invoices.invoiceNumber, invoiceNumber))
        .returning();

      const confirmedInvoice = updatedRows[0] || {
        ...existing,
        status: 'Confirmed & Invoiced',
        confirmedBy: adminUser.email,
        confirmedAt: now,
      };

      const lineItems = Array.isArray(confirmedInvoice.lineItems) ? confirmedInvoice.lineItems : [];
      for (const item of lineItems) {
        const code = String(item.code || '').trim().toUpperCase();
        if (!code) continue;
        if (item.itemType === 'shipment') {
          try {
            const shipRows = await db
              .select()
              .from(schema.shipments)
              .where(eq(schema.shipments.trackingNumber, code))
              .limit(1);
            const ship = shipRows[0];
            if (ship) {
              const events = Array.isArray(ship.events) ? [...ship.events] : [];
              events.push({
                title: `Pickup payment confirmed (${invoiceNumber})`,
                location: ship.currentLocation || 'SwiftMove Pickup Desk',
                time: dateStr,
                state: ship.status === 'Delivered' ? 'done' : 'current',
              });
              await db
                .update(schema.shipments)
                .set({
                  status: ship.status === 'Delivered' ? 'Delivered' : 'Out for Delivery',
                  progress: ship.status === 'Delivered' ? 100 : Math.max(Number(ship.progress) || 0, 95),
                  events,
                  updatedAt: now,
                })
                .where(eq(schema.shipments.trackingNumber, code));
            }
          } catch {}
        } else {
          try {
            const pkgRows = await db
              .select()
              .from(schema.packages)
              .where(eq(schema.packages.packageCode, code))
              .limit(1);
            const pkg = pkgRows[0];
            if (pkg) {
              const events = Array.isArray(pkg.events) ? [...pkg.events] : [];
              events.push({
                title: `Payment confirmed & Invoice ${invoiceNumber} issued`,
                location: pkg.currentLocation || 'SwiftMove Pickup Desk',
                time: dateStr,
                state: pkg.status === 'Delivered' ? 'done' : 'current',
              });
              await db
                .update(schema.packages)
                .set({
                  status: pkg.status === 'Delivered' ? 'Delivered' : 'Ready for Delivery',
                  progress: pkg.status === 'Delivered' ? 100 : Math.max(Number(pkg.progress) || 0, 95),
                  events,
                  updatedAt: now,
                })
                .where(eq(schema.packages.packageCode, code));
            }
          } catch {}
        }
      }

      let notification = null;
      if (confirmedInvoice.customerUid) {
        notification = await createAndBroadcastNotification({
          customerUid: confirmedInvoice.customerUid,
          title: `Payment Confirmed · Invoice ${invoiceNumber}`,
          message: `Your payment of ${formatMoneyCents(confirmedInvoice.totalCents, confirmedInvoice.currency)} (${confirmedInvoice.paymentReference}) is confirmed. Your official invoice is ready in your portal.`,
          packageCode: invoiceNumber,
        });
      }

      return res.status(200).json({
        ok: true,
        invoice: confirmedInvoice,
        notified: Boolean(notification),
        notification,
      });
    }

    if (req.method === 'POST' && action === 'reject-payment') {
      const body = req.body || {};
      const invoiceNumber = String(body.invoiceNumber || '').trim().toUpperCase();
      const reason = String(body.reason || 'Payment reference could not be verified.').trim().slice(0, 300);
      if (!invoiceNumber) {
        return res.status(400).json({ ok: false, error: 'Invoice number is required.' });
      }

      const updatedRows = await db
        .update(schema.invoices)
        .set({
          status: 'Rejected',
          pickupNotes: reason,
          updatedAt: new Date(),
        })
        .where(eq(schema.invoices.invoiceNumber, invoiceNumber))
        .returning();

      const updated = updatedRows[0];
      if (!updated) {
        return res.status(404).json({ ok: false, error: `Invoice ${invoiceNumber} not found.` });
      }

      let notification = null;
      if (updated.customerUid) {
        notification = await createAndBroadcastNotification({
          customerUid: updated.customerUid,
          title: `Payment Review Required (${invoiceNumber})`,
          message: reason,
          packageCode: invoiceNumber,
        });
      }

      return res.status(200).json({ ok: true, invoice: updated, notification });
    }

    if (req.method === 'POST' && action === 'create-invoice') {
      const body = req.body || {};
      const customerUid = await resolveCustomerUid({
        customerUid: body.customerUid,
        customerEmail: body.customerEmail,
        customerCode: body.customerCode,
      });
      if (!customerUid) {
        return res.status(400).json({ ok: false, error: 'Registered customer is required.' });
      }

      const userRows = await db.select().from(schema.users).where(eq(schema.users.uid, customerUid)).limit(1);
      const cust = userRows[0] || {};
      const itemCode = String(body.itemCode || '').trim().toUpperCase() || `CUSTOM-${Date.now().toString().slice(-4)}`;
      const description = String(body.description || 'Cargo Clearance & Pickup Handling').trim().slice(0, 220);
      const currency = normalizeCurrency(body.currency || 'GHS');
      const customAmountCents = Math.round((Number(body.amount) || 0) * 100);
      if (customAmountCents <= 0) {
        return res.status(400).json({ ok: false, error: 'Enter a valid amount greater than 0.' });
      }

      const serviceFeeCents = body.includeServiceFee ? computeServiceFeeCents(customAmountCents) : 0;
      const totalCents = customAmountCents + serviceFeeCents;
      const invoiceNumber = generateInvoiceNumber();
      const paymentReference = generateTestPaymentReference();
      const confirmImmediately = body.confirmImmediately !== false;
      const now = new Date();

      const inserted = await db
        .insert(schema.invoices)
        .values({
          invoiceNumber,
          paymentReference,
          customerUid,
          customerCode: cust.customerCode || body.customerCode || '',
          customerName: cust.displayName || body.customerName || 'Customer',
          customerEmail: cust.email || body.customerEmail || '',
          customerPhone: String(body.customerPhone || cust.phone || '').trim().slice(0, 40),
          itemType: body.itemType || 'package',
          itemCodes: [itemCode],
          lineItems: [
            {
              code: itemCode,
              itemType: body.itemType || 'package',
              description,
              weightKg: Number(body.weightKg) || 0,
              amountCents: customAmountCents,
            },
          ],
          subtotalCents: customAmountCents,
          serviceFeeCents,
          totalCents,
          currency,
          paymentProvider: 'test_mode',
          paymentMethod: String(body.paymentMethod || 'Test Mode / Counter Desk').slice(0, 80),
          pickupSchedule: String(body.pickupSchedule || 'Ready for Pickup').slice(0, 120),
          pickupNotes: String(body.pickupNotes || '').slice(0, 400),
          status: confirmImmediately ? 'Confirmed & Invoiced' : 'Pending Admin Confirmation',
          confirmedBy: confirmImmediately ? adminUser.email : null,
          confirmedAt: confirmImmediately ? now : null,
          paidAt: now,
        })
        .returning();

      const invoice = inserted[0];
      const notification = await createAndBroadcastNotification({
        customerUid,
        title: confirmImmediately
          ? `Official Invoice ${invoiceNumber} Issued`
          : `Pickup Invoice ${invoiceNumber} Ready for Payment`,
        message: `${formatMoneyCents(totalCents, currency)} for ${description} (${itemCode}).`,
        packageCode: invoiceNumber,
      });

      return res.status(200).json({ ok: true, invoice, notification });
    }

    return res.status(400).json({ ok: false, error: `Unknown admin action: ${action}` });
  } catch (err) {
    console.error('Admin API error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Admin operation failed' });
  }
}
