import crypto from 'crypto';
import { FoodusWebhookLogEntry, Order, Restaurant } from '@/types/queue';

// -----------------------------------------------------------------------------
// FOODUS POS & KDS INTEGRATION ADAPTER
// -----------------------------------------------------------------------------

export type FoodusCanonicalAction = 'ADD' | 'READY' | 'REPING' | 'COMPLETE' | 'CANCEL';

export interface NormalizedFoodusPayload {
  action: FoodusCanonicalAction;
  event: string;
  orderNumber: string;
  externalOrderId?: string;
  restaurantSlug?: string;
  branchId?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  estimatedMinutes?: number;
  createdAt?: string;
}

const MAX_LOGS_PER_TENANT = 40;

declare global {
  // eslint-disable-next-line no-var
  var __chimer_foodus_logs: Record<string, FoodusWebhookLogEntry[]> | undefined;
}

function getLogsStore(): Record<string, FoodusWebhookLogEntry[]> {
  if (!globalThis.__chimer_foodus_logs || typeof globalThis.__chimer_foodus_logs !== 'object') {
    globalThis.__chimer_foodus_logs = {};
  }
  return globalThis.__chimer_foodus_logs;
}

export function generateFoodusApiKey(): string {
  return `chm_fd_${crypto.randomBytes(20).toString('hex')}`;
}

export function generateFoodusWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(20).toString('hex')}`;
}

export function safeEqualStrings(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) {
      crypto.timingSafeEqual(bufA, bufA);
      return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

/**
 * Verifies HMAC-SHA256 webhook signature (accepts `<hex>` or `sha256=<hex>`).
 */
export function verifyFoodusSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const cleaned = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleaned)) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex')
    .toLowerCase();

  return safeEqualStrings(cleaned, expected);
}

export function signFoodusPayload(rawBody: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}

function pickString(obj: Record<string, any>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return undefined;
}

function summarizeItems(items: unknown): string | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const parts: string[] = [];
  for (const item of items.slice(0, 6)) {
    if (typeof item === 'string') {
      parts.push(item.trim());
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, any>;
      const name = pickString(rec, ['name', 'title', 'product_name', 'label']);
      const qty = Number(rec.quantity ?? rec.qty ?? 1);
      if (name) {
        parts.push(qty > 1 ? `${qty}x ${name}` : name);
      }
    }
  }
  return parts.length > 0 ? parts.join('، ').slice(0, 280) : undefined;
}

function mapEventOrStatusToAction(rawEvent?: string, rawStatus?: string): FoodusCanonicalAction | null {
  const candidates = [rawEvent, rawStatus]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => v.trim().toLowerCase());

  for (const c of candidates) {
    if (
      c === 'order.ready' ||
      c === 'kitchen.ready' ||
      c === 'kds.done' ||
      c === 'kds.ready' ||
      c === 'ready' ||
      c === 'done' ||
      c === 'prepared' ||
      c === 'order_ready' ||
      c === 'ready_for_pickup'
    ) {
      return 'READY';
    }
    if (
      c === 'order.reping' ||
      c === 'order.recall' ||
      c === 'reping' ||
      c === 'recall' ||
      c === 'order_reping' ||
      c === 'call_again'
    ) {
      return 'REPING';
    }
    if (
      c === 'order.completed' ||
      c === 'order.picked_up' ||
      c === 'order.delivered' ||
      c === 'completed' ||
      c === 'picked_up' ||
      c === 'delivered' ||
      c === 'closed' ||
      c === 'order_completed'
    ) {
      return 'COMPLETE';
    }
    if (
      c === 'order.cancelled' ||
      c === 'order.canceled' ||
      c === 'order.voided' ||
      c === 'cancelled' ||
      c === 'canceled' ||
      c === 'void' ||
      c === 'voided' ||
      c === 'order_cancelled'
    ) {
      return 'CANCEL';
    }
    if (
      c === 'order.created' ||
      c === 'order.new' ||
      c === 'order.accepted' ||
      c === 'order.preparing' ||
      c === 'order.updated' ||
      c === 'kitchen.started' ||
      c === 'new' ||
      c === 'pending' ||
      c === 'accepted' ||
      c === 'preparing' ||
      c === 'cooking' ||
      c === 'in_kitchen' ||
      c === 'in_progress' ||
      c === 'order_added'
    ) {
      return 'ADD';
    }
  }

  return null;
}

/**
 * Normalizes flat OR nested (`data` / `order`) Foodus POS/KDS JSON payloads.
 */
export function normalizeFoodusPayload(
  raw: unknown,
  defaultEstimatedMinutes = 10
): { ok: true; payload: NormalizedFoodusPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid JSON payload object' };
  }

  const root = raw as Record<string, any>;
  const nested =
    (root.order && typeof root.order === 'object' ? root.order : undefined) ||
    (root.data && typeof root.data === 'object' ? root.data : undefined) ||
    {};

  const merged: Record<string, any> = { ...root, ...nested };

  const rawOrderNum = pickString(merged, [
    'orderNumber',
    'order_number',
    'display_number',
    'displayNumber',
    'ticket_number',
    'ticketNumber',
    'receipt_no',
    'receiptNo',
    'reference',
    'number',
    'token',
  ]);

  if (!rawOrderNum) {
    return {
      ok: false,
      error:
        'Missing order number (expected one of: orderNumber, order_number, display_number, ticket_number, receipt_no, reference, number)',
    };
  }

  const cleanedOrderNumber = rawOrderNum.replace(/^#/, '').replace(/[^0-9A-Za-z-]/g, '').slice(0, 8);
  if (!cleanedOrderNumber) {
    return { ok: false, error: 'Order number must contain alphanumeric characters (max 8 chars)' };
  }

  const rawEvent = pickString(root, ['event', 'type', 'action', 'event_name']);
  const rawStatus = pickString(merged, ['status', 'state', 'kitchen_status', 'kds_status']);
  const action = mapEventOrStatusToAction(rawEvent, rawStatus) || 'ADD';

  const externalOrderId = pickString(merged, [
    'externalOrderId',
    'external_order_id',
    'foodus_order_id',
    'foodusOrderId',
    'order_id',
    'orderId',
    'id',
  ]);

  const restaurantSlug = pickString(merged, ['restaurantSlug', 'restaurant_slug', 'slug', 'tenant'])
    ?.toLowerCase()
    .replace(/[^a-z0-9-]/g, '');

  const branchId = pickString(merged, ['branchId', 'branch_id', 'store_id', 'storeId', 'pos_branch_id']);

  const customerName = pickString(merged, ['customerName', 'customer_name', 'guest_name'])?.slice(0, 100);
  const customerPhone = pickString(merged, ['customerPhone', 'customer_phone', 'phone', 'mobile'])?.slice(0, 30);

  const explicitNotes = pickString(merged, ['notes', 'kitchen_notes', 'kitchenNotes', 'note', 'comment']);
  const itemsSummary = summarizeItems(merged.items || merged.products || merged.line_items);
  const notes = [explicitNotes, itemsSummary].filter(Boolean).join(' — ').slice(0, 300) || undefined;

  const rawEst = merged.estimatedMinutes ?? merged.estimated_minutes ?? merged.prep_time ?? merged.prepTime;
  let estimatedMinutes = defaultEstimatedMinutes;
  if (rawEst !== undefined && rawEst !== null && rawEst !== '') {
    const parsedEst = Number(rawEst);
    if (Number.isFinite(parsedEst) && parsedEst >= 1 && parsedEst <= 180) {
      estimatedMinutes = Math.round(parsedEst);
    }
  }

  const createdAtRaw = pickString(merged, ['createdAt', 'created_at', 'placed_at']);

  return {
    ok: true,
    payload: {
      action,
      event: rawEvent || rawStatus || `order.${action.toLowerCase()}`,
      orderNumber: cleanedOrderNumber,
      externalOrderId,
      restaurantSlug,
      branchId,
      customerName,
      customerPhone,
      notes,
      estimatedMinutes,
      createdAt: createdAtRaw,
    },
  };
}

export function recordFoodusLog(
  entry: Omit<FoodusWebhookLogEntry, 'id' | 'receivedAt'>
): FoodusWebhookLogEntry {
  const cleanSlug = (entry.restaurantSlug || 'demo-cafe').toLowerCase().trim();
  const fullEntry: FoodusWebhookLogEntry = {
    ...entry,
    restaurantSlug: cleanSlug,
    id: `fdlog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    receivedAt: new Date().toISOString(),
  };

  const store = getLogsStore();
  const existing = store[cleanSlug] || [];
  store[cleanSlug] = [fullEntry, ...existing].slice(0, MAX_LOGS_PER_TENANT);
  return fullEntry;
}

export function getFoodusLogs(slug: string): FoodusWebhookLogEntry[] {
  const cleanSlug = (slug || 'demo-cafe').toLowerCase().trim();
  return getLogsStore()[cleanSlug] || [];
}

/**
 * Dispatches an optional signed outbound webhook callback back to Foodus POS.
 * Never throws so customer/cashier flows stay instant and resilient.
 */
export async function dispatchFoodusOutboundCallback(
  restaurant: Restaurant | null | undefined,
  event: 'order.created' | 'order.ready' | 'order.reping' | 'order.completed' | 'order.cancelled',
  order: Order
): Promise<void> {
  const pos = restaurant?.posIntegration;
  if (!restaurant || !pos?.enabled || !pos.callbackUrl) return;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(pos.callbackUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') return;
  } catch {
    return;
  }

  const timestamp = String(Date.now());
  const rawBody = JSON.stringify({
    event,
    provider: 'chimer',
    restaurantSlug: restaurant.slug,
    branchId: pos.branchId || undefined,
    timestamp,
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      externalOrderId: order.externalOrderId,
      status: order.status,
      estimatedMinutes: order.estimatedMinutes,
      readyAt: order.readyAt,
      completedAt: order.completedAt,
      rePingCount: order.rePingCount,
    },
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Foodus-Event': event,
        'X-Foodus-Timestamp': timestamp,
        'X-Foodus-Signature': signFoodusPayload(rawBody, pos.webhookSecret),
      },
      body: rawBody,
      signal: controller.signal,
    });

    recordFoodusLog({
      restaurantSlug: restaurant.slug,
      event,
      orderNumber: order.orderNumber,
      externalOrderId: order.externalOrderId,
      status: res.ok ? 'success' : 'error',
      direction: 'outbound',
      httpStatus: res.status,
      message: res.ok
        ? `Callback delivered to Foodus (${res.status})`
        : `Foodus callback returned HTTP ${res.status}`,
    });
  } catch (err) {
    recordFoodusLog({
      restaurantSlug: restaurant.slug,
      event,
      orderNumber: order.orderNumber,
      externalOrderId: order.externalOrderId,
      status: 'error',
      direction: 'outbound',
      httpStatus: 0,
      message: err instanceof Error ? `Callback failed: ${err.message}` : 'Callback timeout',
    });
  } finally {
    clearTimeout(timer);
  }
}

export const SUPPORTED_FOODUS_EVENTS = [
  'order.created',
  'order.preparing',
  'order.ready',
  'order.reping',
  'order.completed',
  'order.cancelled',
] as const;
