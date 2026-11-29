import crypto from 'crypto';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { db, schema } from '../db/index.ts';
import { verifySupabaseToken, createLocalAuthToken, getSupabaseCredentials } from '../lib/supabase-admin.ts';
import { getOrCreateUser, generateCustomerCode } from '../db/users.ts';
import { createAndBroadcastNotification } from '../lib/realtime-hub.ts';
import {
  computeItemFeeCents,
  computeServiceFeeCents,
  formatMoneyCents,
  generateInvoiceNumber,
  generateTestPaymentReference,
  normalizeCurrency,
} from '../lib/billing.ts';

if (!globalThis._swiftmoveAuthAccounts) {
  globalThis._swiftmoveAuthAccounts = new Map();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

async function authenticateCaller(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    const err = new Error('Missing bearer authorization token');
    err.statusCode = 401;
    throw err;
  }

  const idToken = authHeader.slice(7).trim();
  try {
    const claims = await verifySupabaseToken(idToken);
    return {
      uid: claims.uid,
      email: claims.email || '',
      emailVerified: claims.emailVerified,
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

  // Local authentication endpoints (used when external Supabase project is not configured)
  if (req.method === 'POST' && action === 'auth-register') {
    const creds = getSupabaseCredentials();
    const hasSupabase = Boolean(creds.url && creds.anonKey);
    if (hasSupabase) {
      return res.status(400).json({ ok: false, error: 'Use configured Supabase authentication' });
    }

    const body = req.body || {};
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const displayName = String(body.displayName || '').trim();
    const company = String(body.company || '').trim();
    const phone = String(body.phone || '').trim();

    if (displayName.length < 2) {
      return res.status(400).json({ ok: false, error: 'Please enter your full name (at least 2 characters).' });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ ok: false, error: 'Password must be at least 6 characters long.' });
    }

    if (globalThis._swiftmoveAuthAccounts.has(email)) {
      return res.status(409).json({
        ok: false,
        code: 'auth/email-already-in-use',
        error: 'An account already exists with this email address. Switch to Sign In instead.',
      });
    }

    const uid =
      email === 'petarh225@gmail.com'
        ? 'eQbKunwSRzLN16KK33PRQmMnqBD3'
        : `usr-${crypto.randomUUID()}`;
    const { salt, hash } = hashPassword(password);
    globalThis._swiftmoveAuthAccounts.set(email, {
      uid,
      email,
      displayName,
      salt,
      hash,
    });

    await getOrCreateUser(uid, email, displayName);
    if (company || phone) {
      await db
        .update(schema.users)
        .set({ company, phone, displayName, updatedAt: new Date() })
        .where(eq(schema.users.uid, uid));
    }

    const token = createLocalAuthToken({ uid, email, name: displayName });
    return res.status(200).json({
      ok: true,
      token,
      user: {
        id: uid,
        uid,
        email,
        displayName,
        emailVerified: true,
        user_metadata: { full_name: displayName, name: displayName, company, phone },
      },
    });
  }

  if (req.method === 'POST' && action === 'auth-login') {
    const creds = getSupabaseCredentials();
    const hasSupabase = Boolean(creds.url && creds.anonKey);
    if (hasSupabase) {
      return res.status(400).json({ ok: false, error: 'Use configured Supabase authentication' });
    }

    const body = req.body || {};
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!EMAIL_RE.test(email) || password.length < 1) {
      return res.status(401).json({
        ok: false,
        code: 'auth/invalid-credential',
        error: 'Invalid email or password. Please check your credentials and try again.',
      });
    }

    const account = globalThis._swiftmoveAuthAccounts.get(email);
    if (!account || !verifyPassword(password, account.salt, account.hash)) {
      return res.status(401).json({
        ok: false,
        code: 'auth/invalid-credential',
        error: 'Invalid email or password. Please check your credentials and try again.',
      });
    }

    await getOrCreateUser(account.uid, account.email, account.displayName);
    const token = createLocalAuthToken({
      uid: account.uid,
      email: account.email,
      name: account.displayName,
    });

    return res.status(200).json({
      ok: true,
      token,
      user: {
        id: account.uid,
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        emailVerified: true,
        user_metadata: { full_name: account.displayName, name: account.displayName },
      },
    });
  }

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

      const adminNotification = await createAndBroadcastNotification({
        customerUid: '__ADMIN__',
        title: `New Shipment Request ${trackingNumber}`,
        message: `${profile?.displayName || user.email} requested ${body.mode || 'Freight'} (${body.origin || 'Origin'} → ${body.destination || 'Destination'}).`,
        packageCode: trackingNumber,
      });

      return res.status(200).json({ ok: true, shipment: created[0], adminNotification });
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

      const adminNotification = await createAndBroadcastNotification({
        customerUid: '__ADMIN__',
        title: `New Package Pre-Alert ${packageCode}`,
        message: `${profile?.displayName || user.email} (${profile?.customerCode || generateCustomerCode(user.uid)}) registered parcel at ${wh?.name || 'Warehouse'}.`,
        packageCode,
      });

      return res.status(200).json({ ok: true, pkg: created[0], adminNotification });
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

    if (req.method === 'GET' && action === 'invoices') {
      const list = await db
        .select()
        .from(schema.invoices)
        .where(eq(schema.invoices.customerUid, user.uid))
        .orderBy(desc(schema.invoices.createdAt));
      return res.status(200).json({ ok: true, invoices: list });
    }

    if (req.method === 'POST' && action === 'submit-pickup-payment') {
      const body = req.body || {};
      const requestedItems = Array.isArray(body.items) ? body.items : [];
      if (requestedItems.length === 0 || requestedItems.length > 25) {
        return res.status(400).json({ ok: false, error: 'Select between 1 and 25 items to pay for pickup.' });
      }

      const [profile, ownedPackages, ownedShipments, existingInvoices] = await Promise.all([
        getOrCreateUser(user.uid, user.email, user.name),
        db.select().from(schema.packages).where(eq(schema.packages.customerUid, user.uid)),
        db.select().from(schema.shipments).where(eq(schema.shipments.customerUid, user.uid)),
        db.select().from(schema.invoices).where(eq(schema.invoices.customerUid, user.uid)),
      ]);

      const pkgMap = new Map(ownedPackages.map((p) => [String(p.packageCode).toUpperCase(), p]));
      const shipMap = new Map(ownedShipments.map((s) => [String(s.trackingNumber).toUpperCase(), s]));

      const activeCoveredCodes = new Set();
      for (const inv of existingInvoices) {
        if (inv.status === 'Rejected') continue;
        for (const code of Array.isArray(inv.itemCodes) ? inv.itemCodes : []) {
          activeCoveredCodes.add(String(code).toUpperCase());
        }
      }

      const lineItems = [];
      const seenCodes = new Set();
      let invoiceCurrency = '';

      for (const entry of requestedItems) {
        const type = entry?.type === 'shipment' ? 'shipment' : 'package';
        const code = String(entry?.code || '').trim().toUpperCase();
        if (!code || seenCodes.has(code)) continue;
        seenCodes.add(code);

        if (activeCoveredCodes.has(code)) {
          return res.status(409).json({
            ok: false,
            error: `Item ${code} already has an active or confirmed payment.`,
          });
        }

        const record = type === 'shipment' ? shipMap.get(code) : pkgMap.get(code);
        if (!record) {
          return res.status(404).json({
            ok: false,
            error: `Item ${code} was not found in your account.`,
          });
        }

        const rowCurrency = normalizeCurrency(record.feeCurrency || 'GHS');
        if (!invoiceCurrency) invoiceCurrency = rowCurrency;

        const amountCents = computeItemFeeCents({
          feeCents: record.feeCents,
          weightKg: record.weightKg,
          itemType: type,
        });

        const descText =
          type === 'shipment'
            ? `${record.cargoDescription || 'Freight Shipment'} (${record.origin || 'Origin'} → ${record.destination || 'Destination'})`
            : `${record.description || 'Warehouse Parcel'}${record.warehouseName ? ` · ${record.warehouseName}` : ''}`;

        lineItems.push({
          code,
          itemType: type,
          description: String(descText).slice(0, 220),
          weightKg: Number(record.weightKg) || 0,
          amountCents,
        });
      }

      if (lineItems.length === 0) {
        return res.status(400).json({ ok: false, error: 'No valid unpaid items were selected.' });
      }

      const currency = invoiceCurrency || 'GHS';
      const subtotalCents = lineItems.reduce((sum, item) => sum + item.amountCents, 0);
      const serviceFeeCents = computeServiceFeeCents(subtotalCents);
      const totalCents = subtotalCents + serviceFeeCents;
      const itemCodes = lineItems.map((i) => i.code);

      const customerPhone = String(body.customerPhone || profile?.phone || '').trim().slice(0, 40);
      if (customerPhone && !profile?.phone) {
        try {
          await db
            .update(schema.users)
            .set({ phone: customerPhone, updatedAt: new Date() })
            .where(eq(schema.users.uid, user.uid));
        } catch {}
      }

      const allowedMethods = new Set([
        'Mobile Money (MTN / Telecel · Test Mode)',
        'Debit / Credit Card (Test Mode)',
        'Bank Transfer (Test Mode)',
        'Cash at Pickup Counter (Pre-Logged)',
      ]);
      const rawMethod = String(body.paymentMethod || '').trim().slice(0, 80);
      const paymentMethod = allowedMethods.has(rawMethod)
        ? rawMethod
        : 'Mobile Money (MTN / Telecel · Test Mode)';

      const pickupSchedule = String(body.pickupSchedule || 'Next Available Pickup Window').trim().slice(0, 120);
      const pickupNotes = String(body.pickupNotes || '').trim().slice(0, 400);
      const invoiceNumber = generateInvoiceNumber();
      const paymentReference = generateTestPaymentReference();

      const inserted = await db
        .insert(schema.invoices)
        .values({
          invoiceNumber,
          paymentReference,
          customerUid: user.uid,
          customerCode: profile?.customerCode || generateCustomerCode(user.uid),
          customerName: profile?.displayName || user.name || 'Customer',
          customerEmail: user.email || profile?.email || '',
          customerPhone,
          itemType: lineItems.length > 1 ? 'pickup_bundle' : lineItems[0].itemType,
          itemCodes,
          lineItems,
          subtotalCents,
          serviceFeeCents,
          totalCents,
          currency,
          paymentProvider: 'test_mode',
          paymentMethod,
          pickupSchedule,
          pickupNotes,
          status: 'Pending Admin Confirmation',
          confirmedBy: null,
          confirmedAt: null,
          paidAt: new Date(),
        })
        .returning();

      const invoice = inserted[0];

      const adminNotification = await createAndBroadcastNotification({
        customerUid: '__ADMIN__',
        title: `Pickup Payment Pending Confirmation (${invoiceNumber})`,
        message: `${profile?.displayName || user.email} submitted ${formatMoneyCents(totalCents, currency)} (${paymentMethod}) for ${itemCodes.join(', ')}. Ref: ${paymentReference}.`,
        packageCode: invoiceNumber,
      });

      return res.status(200).json({ ok: true, invoice, adminNotification });
    }

    return res.status(400).json({ ok: false, error: `Unknown action: ${action}` });
  } catch (err) {
    console.error('Portal API error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'Operation failed' });
  }
}
