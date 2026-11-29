import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { admins, users } from './schema.ts';
import { createAndBroadcastNotification } from '../lib/realtime-hub.ts';

const ADMIN_EMAILS = new Set(['petarh225@gmail.com', 'peterarnold370@gmail.com']);

export function generateCustomerCode(uid: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let h1 = 2166136261;
  let h2 = 3735928559;
  for (let i = 0; i < uid.length; i++) {
    const ch = uid.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2 ^ (ch + i * 17), 2246822519);
  }
  let code = '';
  let state = ((h1 >>> 0) ^ (h2 >>> 0)) >>> 0;
  for (let i = 0; i < 6; i++) {
    code += alphabet[state % alphabet.length];
    state = Math.imul(state ^ (h1 >>> (i * 3)), 2654435761) >>> 0;
  }
  return `SM-${code}`;
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  const normalizedEmail = (email || '').trim().toLowerCase();
  const isBootstrapAdmin = ADMIN_EMAILS.has(normalizedEmail);
  const role = isBootstrapAdmin ? 'admin' : 'customer';

  try {
    const preExisting = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    const isBrandNewUser = preExisting.length === 0;

    const code = generateCustomerCode(uid);
    const result = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail || email,
        displayName: displayName || email.split('@')[0],
        customerCode: code,
        role,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail || email,
          ...(isBootstrapAdmin ? { role: 'admin' } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    if (isBootstrapAdmin) {
      await db
        .insert(admins)
        .values({
          uid,
          email: normalizedEmail,
          role: 'admin',
        })
        .onConflictDoUpdate({
          target: admins.uid,
          set: {
            email: normalizedEmail,
            role: 'admin',
          },
        });
    } else if (isBrandNewUser) {
      void createAndBroadcastNotification({
        customerUid: '__ADMIN__',
        title: `New Customer Registered: ${code}`,
        message: `${displayName || normalizedEmail || 'New customer'} (${normalizedEmail}) created a SwiftMove portal account.`,
        packageCode: 'customers',
      });
    }

    return result[0];
  } catch (error) {
    console.error('Error in getOrCreateUser:', error);
    // Fallback: query existing user
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing.length > 0) return existing[0];
    throw new Error('Database user lookup failed', { cause: error });
  }
}
