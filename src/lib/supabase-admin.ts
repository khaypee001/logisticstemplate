import 'dotenv/config';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

declare global {
  var _swiftmoveAuthSecret: string | undefined;
}

function getAuthSecret(): string {
  const envSecret = process.env.AUTH_SECRET || process.env.SESSION_SECRET;
  if (envSecret) return envSecret;
  if (!global._swiftmoveAuthSecret) {
    global._swiftmoveAuthSecret = crypto.randomBytes(32).toString('hex');
  }
  return global._swiftmoveAuthSecret;
}

export function getSupabaseCredentials() {
  const rawUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_PROJECT_URL ||
    process.env.PUBLIC_SUPABASE_URL ||
    ''
  ).trim();

  const rawKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  return {
    url: rawUrl.includes('placeholder.supabase.co') || rawUrl === 'SUPABASE_URL' ? '' : rawUrl,
    anonKey: rawKey === 'placeholder-key' || rawKey === 'SUPABASE_ANON_KEY' ? '' : rawKey,
  };
}

let adminClient: any = null;

export function getSupabaseAdmin() {
  if (adminClient) return adminClient;
  const { url, anonKey } = getSupabaseCredentials();
  if (url && anonKey) {
    adminClient = createClient(url, anonKey, {
      auth: { persistSession: false },
    });
  }
  return adminClient;
}

export const supabaseAdmin = getSupabaseAdmin();

export function createLocalAuthToken(user: { uid: string; email: string; name: string }): string {
  const payload = {
    uid: user.uid,
    email: user.email.toLowerCase(),
    name: user.name,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getAuthSecret()).update(payloadB64).digest('base64url');
  return `local.${payloadB64}.${sig}`;
}

export async function verifySupabaseToken(token: string) {
  const { url, anonKey } = getSupabaseCredentials();

  // If real Supabase credentials are configured, verify against Supabase
  if (url && anonKey) {
    const client = getSupabaseAdmin() || createClient(url, anonKey, { auth: { persistSession: false } });
    const { data: { user }, error } = await client.auth.getUser(token);
    if (!error && user) {
      return {
        uid: user.id,
        email: (user.email || '').toLowerCase(),
        emailVerified: Boolean(user.email_confirmed_at),
        name: user.user_metadata?.full_name || user.user_metadata?.name || user.email || 'User',
      };
    }
    throw new Error('Invalid or expired authentication session');
  }

  // Verify HMAC-signed local auth session token when Supabase is not configured
  if (token && token.startsWith('local.')) {
    const parts = token.split('.');
    if (parts.length === 3) {
      const [, payloadB64, sig] = parts;
      const expectedSig = crypto
        .createHmac('sha256', getAuthSecret())
        .update(payloadB64)
        .digest('base64url');
      const sigBuf = Buffer.from(sig, 'utf8');
      const expectedBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (payload && payload.uid && typeof payload.exp === 'number' && payload.exp > Date.now()) {
          return {
            uid: payload.uid,
            email: String(payload.email || '').toLowerCase(),
            emailVerified: true,
            name: String(payload.name || payload.email || 'Customer'),
          };
        }
      }
    }
  }

  throw new Error('Invalid or expired authentication session');
}
