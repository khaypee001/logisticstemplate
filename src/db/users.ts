import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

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
  let state = (h1 >>> 0) ^ (h2 >>> 0);
  for (let i = 0; i < 6; i++) {
    code += alphabet[state % alphabet.length];
    state = Math.imul(state ^ (h1 >>> (i * 3)), 2654435761) >>> 0;
  }
  return `SM-${code}`;
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const code = generateCustomerCode(uid);
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName || email.split('@')[0],
        customerCode: code,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Error in getOrCreateUser:', error);
    // Fallback: query existing user
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing.length > 0) return existing[0];
    throw new Error('Database user lookup failed', { cause: error });
  }
}
