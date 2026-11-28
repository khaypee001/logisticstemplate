import { eq, and, desc, inArray } from 'drizzle-orm';
import { db, schema } from '../src/db/index.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';
import { getOrCreateUser, generateCustomerCode } from '../src/db/users.ts';

async function authenticateCaller(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    const err = new Error('Missing bearer authorization token');
    err.statusCode = 401;
    throw err;
  }

  const idToken = authHeader.slice(7).trim();
  try {
    const claims = await adminAuth.verifyIdToken(idToken);
    return {
      uid: claims.sub || claims.uid,
      email: claims.email || '',
      emailVerified: Boolean(claims.email_verified),
      name: claims.name || '',
    };
  } catch {
    const err = new Error('Invalid or expired authentication session');
    err.statusCode = 401;
    throw err;
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const action = typeof req.query?.action === 'string' ? req.query.action : '';

  // Public portal actions
  if (req.method === 'GET' && action === 'site-content') {
    try {
      const rows = await db
        .select()
        .from(schema.siteContent)
        .where(eq(schema.siteContent.key, 'homepage'))
        .limit(1);
      return res.status(200).json({ ok: true, content: rows[0] || null });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  if (req.method === 'GET' && action === 'warehouses') {
    try {
      const rows = await db
        .select()
        .from(schema.warehouses)
        .where(eq(schema.warehouses.active, true))
        .orderBy(desc(schema.warehouses.createdAt));
      return res.status(200).json({ ok: true, warehouses: rows });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  // Authenticated customer actions
  let user;
  try {
    user = await authenticateCaller(req);
  } catch (err) {
    const status = err.statusCode || 401;
    return res.status(status).json({ ok: false, error: err.message || 'Unauthorized' });
  }

  try {
    if (req.method === 'GET' && action === 'profile') {
      const profile = await getOrCreateUser(user.uid, user.email, user.name);
      return res.status(200).json({ ok: true, profile });
    }

    if (req.method === 'POST' && action === 'update-profile') {
      const body = req.body || {};
      const updated = await db
        .update(schema.users)
        .set({
          displayName: body.displayName || undefined,
          company: body.company || undefined,
          phone: body.phone || undefined,
          country: body.country || undefined,
          address: body.address || undefined,
          updatedAt: new Date(),
        })
        .where(eq(schema.users.uid, user.uid))
        .returning();

      return res.status(200).json({ ok: true, profile: updated[0] });
    }

    if (req.method === 'GET' && action === 'shipments') {
      const list = await db
        .select()
        .from(schema.shipments)
        .where(eq(schema.shipments.customerUid, user.uid))
        .orderBy(desc(schema.shipments.createdAt));
      return res.status(200).json({ ok: true, shipments: list });
    }

    if (req.method === 'POST' && action === 'request-shipment') {
      const body = req.body || {};
      const trackingNumber = `SM-${Math.floor(100000 + Math.random() * 900000)}`;
      const profile = await getOrCreateUser(user.uid, user.email, user.name);

      const created = await db
        .insert(schema.shipments)
        .values({
          trackingNumber,
          customerUid: user.uid,
          customerName: profile?.displayName || user.name || 'Customer',
          customerEmail: user.email,
          mode: body.mode || 'Freight',
          origin: body.origin || '',
          destination: body.destination || '',
          currentLocation: body.origin || '',
          status: 'Requested',
          progress: 5,
          eta: 'Pending booking review',
          weightKg: Number(body.weightKg) || 0,
          cargoDescription: body.cargoDescription || '',
          events: [
            {
              title: 'Shipment request submitted',
              location: body.origin || 'Customer origin',
              time: 'Received',
              state: 'done',
            },
            {
              title: 'Awaiting dispatch confirmation & rate quotation',
              location: 'Operations Hub',
              time: 'Pending',
              state: 'current',
            },
          ],
        })
        .returning();

      return res.status(200).json({ ok: true, shipment: created[0] });
    }

    if (req.method === 'GET' && action === 'quotes') {
      const list = await db
        .select()
        .from(schema.quotes)
        .where(eq(schema.quotes.customerUid, user.uid))
        .orderBy(desc(schema.quotes.createdAt));
      return res.status(200).json({ ok: true, quotes: list });
    }

    if (req.method === 'GET' && action === 'packages') {
      const list = await db
        .select()
        .from(schema.packages)
        .where(eq(schema.packages.customerUid, user.uid))
        .orderBy(desc(schema.packages.createdAt));
      return res.status(200).json({ ok: true, packages: list });
    }

    if (req.method === 'POST' && action === 'pre-alert') {
      const body = req.body || {};
      const packageCode = `PKG-${Math.floor(100000 + Math.random() * 900000)}`;
      const profile = await getOrCreateUser(user.uid, user.email, user.name);
      const whRows = await db
        .select()
        .from(schema.warehouses)
        .where(eq(schema.warehouses.warehouseId, body.warehouseId || ''))
        .limit(1);
      const wh = whRows[0] || null;

      const created = await db
        .insert(schema.packages)
        .values({
          packageCode,
          customerUid: user.uid,
          customerCode: profile?.customerCode || generateCustomerCode(user.uid),
          customerName: profile?.displayName || user.name || 'Customer',
          customerEmail: user.email,
          warehouseId: body.warehouseId || '',
          warehouseName: wh?.name || 'Warehouse',
          sellerTrackingNumber: body.sellerTrackingNumber || '',
          status: 'Expected at Warehouse',
          progress: 10,
          currentLocation: wh?.name || 'Expected at warehouse',
          eta: 'Awaiting delivery',
          weightKg: Number(body.estimatedWeightKg) || 0,
          description: body.description || '',
          notes: body.notes || '',
          events: [
            {
              title: 'Customer pre-alert submitted',
              location: wh?.name || 'Warehouse Hub',
              time: 'Registered',
              state: 'done',
            },
            {
              title: 'Awaiting inbound courier delivery',
              location: wh?.city || 'Warehouse',
              time: 'Pending',
              state: 'current',
            },
          ],
        })
        .returning();

      return res.status(200).json({ ok: true, pkg: created[0] });
    }

    if (req.method === 'GET' && action === 'notifications') {
      const list = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.customerUid, user.uid))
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
              eq(schema.notifications.customerUid, user.uid)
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
              eq(schema.notifications.customerUid, user.uid)
            )
          );
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ ok: false, error: `Unknown action: ${action}` });
  } catch (err) {
    console.error('Portal API error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Operation failed' });
  }
}
