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

const ALLOWED_SERVICES = new Set([
  'Air Freight',
  'Ocean Freight',
  'Road Transport',
  'Warehousing',
  'Customs Clearance',
  'Door-to-Door Delivery',
  'Ocean freight',
  'Air freight',
  'Road and last-mile',
  'Customs and warehousing',
  'Something else',
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

function isSafeHttpsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 32 * 1024) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

async function persistQuoteToFirestore(quote) {
  if (!firebaseConfig?.projectId || !firebaseConfig?.apiKey) return false;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docPath = `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/quotes/${quote.referenceId}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents:commit?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;

  try {
    const resp = await fetch(commitUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: docPath,
              fields: {
                referenceId: { stringValue: quote.referenceId },
                customerUid: { stringValue: '' },
                name: { stringValue: quote.name },
                email: { stringValue: quote.email },
                company: { stringValue: quote.company || '' },
                phone: { stringValue: quote.phone || '' },
                service: { stringValue: quote.service },
                origin: { stringValue: quote.origin || '' },
                destination: { stringValue: quote.destination || '' },
                weight: { stringValue: quote.weight || '' },
                message: { stringValue: quote.message },
                status: { stringValue: 'New' },
                quotedAmount: { stringValue: '' },
                adminNotes: { stringValue: '' },
              },
            },
            currentDocument: { exists: false },
          },
          {
            transform: {
              document: docPath,
              fieldTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(6000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    const status = err?.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
    return res.status(status).json({ ok: false, error: 'Invalid request payload' });
  }

  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return res.status(200).json({
      ok: true,
      referenceId: 'Q-RECEIVED',
      message: 'Thank you. Our team will review your request shortly.',
    });
  }

  const name = sanitizeText(body.name, 120);
  const email = sanitizeText(body.email, 160).toLowerCase();
  const company = sanitizeText(body.company, 120);
  const phone = sanitizeText(body.phone, 40);
  const service = sanitizeText(body.service, 80);
  const origin = sanitizeText(body.origin, 120);
  const destination = sanitizeText(body.destination, 120);
  const weight = sanitizeText(body.weight, 60);
  const message = sanitizeText(body.message, 2500);

  if (name.length < 2) {
    return res.status(400).json({ ok: false, error: 'Please enter your name.' });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
  }
  if (!ALLOWED_SERVICES.has(service)) {
    return res.status(400).json({ ok: false, error: 'Please choose a valid service.' });
  }
  if (message.length < 10) {
    return res.status(400).json({
      ok: false,
      error: 'Please share a few details about your route, cargo, or timeline.',
    });
  }

  const providedRef = sanitizeText(body.referenceId, 32).toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const referenceId =
    providedRef.length >= 4
      ? providedRef
      : `Q-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  const createdAt = new Date().toISOString();

  let persisted = false;
  if (!body.skipFirestorePersist) {
    persisted = await persistQuoteToFirestore({
      referenceId,
      name,
      email,
      company,
      phone,
      service,
      origin,
      destination,
      weight,
      message,
    });
  }

  let deliveredVia = persisted ? 'firestore' : 'recorded';

  const resendApiKey = process.env.RESEND_API_KEY;
  const quoteToEmail = process.env.QUOTE_TO_EMAIL;
  const quoteFromEmail = process.env.QUOTE_FROM_EMAIL || 'SwiftMove Quotes <onboarding@resend.dev>';

  if (resendApiKey && quoteToEmail && EMAIL_RE.test(quoteToEmail)) {
    try {
      const emailResp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: quoteFromEmail,
          to: [quoteToEmail],
          reply_to: email,
          subject: `[${referenceId}] Quote request: ${service} — ${name}`,
          text: [
            `Reference: ${referenceId}`,
            `Submitted: ${createdAt}`,
            `Name: ${name}`,
            `Email: ${email}`,
            company ? `Company: ${company}` : null,
            phone ? `Phone: ${phone}` : null,
            `Service: ${service}`,
            origin ? `Origin: ${origin}` : null,
            destination ? `Destination: ${destination}` : null,
            weight ? `Weight/Volume: ${weight}` : null,
            '',
            'Shipment details:',
            message,
          ]
            .filter(Boolean)
            .join('\n'),
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (emailResp.ok) {
        deliveredVia = 'email';
      } else {
        console.error('Resend API returned status', emailResp.status);
      }
    } catch (err) {
      console.error('Failed to deliver quote email:', err?.message || err);
    }
  }

  const webhookUrl = process.env.QUOTE_WEBHOOK_URL;
  if (webhookUrl && isSafeHttpsUrl(webhookUrl)) {
    try {
      const hookResp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceId,
          createdAt,
          name,
          email,
          company: company || undefined,
          phone: phone || undefined,
          service,
          origin: origin || undefined,
          destination: destination || undefined,
          weight: weight || undefined,
          message,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (hookResp.ok && deliveredVia === 'recorded') {
        deliveredVia = 'webhook';
      }
    } catch (err) {
      console.error('Failed to forward quote webhook:', err?.message || err);
    }
  }

  return res.status(200).json({
    ok: true,
    referenceId,
    persisted,
    deliveredVia,
    message: `Quote request ${referenceId} received. Our desk replies within one business day.`,
  });
}
