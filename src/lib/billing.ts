import crypto from 'crypto';

export const SUPPORTED_CURRENCIES = new Set(['GHS', 'USD']);

export function normalizeCurrency(raw?: string | null): string {
  const code = String(raw || 'GHS').trim().toUpperCase();
  return SUPPORTED_CURRENCIES.has(code) ? code : 'GHS';
}

/**
 * Computes authoritative fee in minor units (pesewas/cents).
 * Uses admin-configured feeCents when > 0; otherwise computes deterministic
 * standard clearance/handling rate from cargo weightKg so client cannot tamper totals.
 */
export function computeItemFeeCents(item: {
  feeCents?: number | null;
  weightKg?: number | null;
  itemType?: 'package' | 'shipment';
}): number {
  const configured = Number(item?.feeCents) || 0;
  if (configured > 0) {
    return Math.round(configured);
  }
  const weight = Math.max(1, Number(item?.weightKg) || 1);
  if (item?.itemType === 'shipment') {
    // Standard freight clearance/release base + per-kg rate (capped in test mode)
    return Math.min(2500000, Math.max(25000, Math.round(weight * 4500)));
  }
  // Package warehouse handling & clearance rate (min 150.00 GHS, + 65.00 GHS/kg)
  return Math.min(1500000, Math.max(15000, Math.round(10000 + weight * 6500)));
}

export function computeServiceFeeCents(subtotalCents: number): number {
  if (subtotalCents <= 0) return 0;
  // Transparent 1.5% platform processing fee (future Paystack-aligned structure)
  return Math.round(subtotalCents * 0.015);
}

export function formatMoneyCents(amountCents: number, currency = 'GHS'): string {
  const cur = normalizeCurrency(currency);
  const amount = (Number(amountCents) || 0) / 100;
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${cur} ${formatted}`;
}

export function generateInvoiceNumber(): string {
  const year = new Date().getFullYear();
  const suffix = crypto.randomInt(100000, 999999);
  return `INV-${year}-${suffix}`;
}

export function generateTestPaymentReference(): string {
  const token = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `SM-TEST-${token}`;
}
