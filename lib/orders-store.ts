import { Order, OrderFeedback, OrderStatus, PushSubscriptionData } from '@/types/queue';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { broadcastSSEOrderEvent } from '@/lib/sse-broker';

// -----------------------------------------------------------------------------
// SHARED SERVER-SIDE ORDER STORE & SYNC ENGINE
// Used by /api/orders AND /api/integrations/foodus/*
// -----------------------------------------------------------------------------

declare global {
  // eslint-disable-next-line no-var
  var __chimer_orders_store: Order[] | undefined;
  // eslint-disable-next-line no-var
  var __chimer_orders_last_updated: number | undefined;
}

export function getOrdersStore(): Order[] {
  if (!globalThis.__chimer_orders_store || !Array.isArray(globalThis.__chimer_orders_store)) {
    globalThis.__chimer_orders_store = [];
    globalThis.__chimer_orders_last_updated = Date.now();
  }
  return globalThis.__chimer_orders_store;
}

export function setOrdersStore(orders: Order[]) {
  globalThis.__chimer_orders_store = Array.isArray(orders) ? orders : [];
  globalThis.__chimer_orders_last_updated = Date.now();
}

export function getOrdersLastUpdated(): number {
  return globalThis.__chimer_orders_last_updated || Date.now();
}

export function mapDbRowToOrder(row: Record<string, any>): Order {
  return {
    id: row.id,
    orderNumber: row.order_number,
    restaurantSlug: (row.restaurant_slug || 'demo-cafe').toLowerCase().trim(),
    restaurant_slug: (row.restaurant_slug || 'demo-cafe').toLowerCase().trim(),
    restaurantId: row.restaurant_id,
    restaurant_id: row.restaurant_id,
    externalOrderId: row.external_order_id || undefined,
    source: row.source === 'foodus' ? 'foodus' : 'manual',
    customerName: row.customer_name || undefined,
    customerPhone: row.customer_phone || undefined,
    notes: row.notes || undefined,
    status: row.status as OrderStatus,
    estimatedMinutes: row.estimated_mins || 10,
    pushSubscription: row.push_subscription || null,
    rePingCount: row.ping_count || 0,
    createdAt: row.created_at || new Date().toISOString(),
    created_at: row.created_at || new Date().toISOString(),
    readyAt: row.ready_at || undefined,
    completedAt: row.completed_at || undefined,
    lastPingAt: row.last_ping_at || undefined,
  };
}

/**
 * Strict Order Freshness & Historical Isolation Engine
 */
export function isOrderFresh(o: Order, minCreatedTime = 0): boolean {
  if (!o) return false;
  const now = Date.now();
  const createdEpoch = new Date(o.createdAt || o.created_at || now).getTime();

  if (o.status === 'completed') {
    const completedEpoch = new Date(o.completedAt || o.createdAt || o.created_at || now).getTime();
    if (now - completedEpoch >= 90 * 1000) return false;
    if (minCreatedTime > 0 && completedEpoch < minCreatedTime) return false;
    return true;
  }

  if (o.status === 'cancelled') {
    // Keep cancelled visible briefly (2 minutes) so customer ticket shows a clear cancelled state
    const refEpoch = new Date(o.completedAt || o.createdAt || o.created_at || now).getTime();
    return now - refEpoch < 2 * 60 * 1000;
  }

  if (o.status === 'ready') {
    const readyEpoch = new Date(o.readyAt || o.createdAt || now).getTime();
    return now - readyEpoch < 60 * 60 * 1000;
  }

  if (o.status === 'preparing') {
    return now - createdEpoch < 8 * 60 * 60 * 1000;
  }

  return false;
}

export function cleanOrderNum(num: string | undefined | null): string {
  return String(num || '').trim().replace(/^#/, '').toLowerCase();
}

export function matchesOrder(
  o: Order,
  slug: string,
  orderId?: string,
  orderNumber?: string,
  externalOrderId?: string
): boolean {
  const oSlug = (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim();
  if (oSlug !== slug.toLowerCase().trim()) return false;
  if (externalOrderId && o.externalOrderId && o.externalOrderId === externalOrderId) return true;
  if (orderId && o.id === orderId) return true;
  if (orderNumber && cleanOrderNum(o.orderNumber) === cleanOrderNum(orderNumber)) return true;
  return false;
}

export async function findOrderInStores(
  slug: string,
  orderNumber: string,
  minCreatedTime = 0
): Promise<Order | null> {
  const targetSlug = slug.toLowerCase().trim();
  const targetNum = cleanOrderNum(orderNumber);
  const currentStore = getOrdersStore();

  const matchingMem = currentStore
    .filter(
      (o) =>
        (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() === targetSlug &&
        cleanOrderNum(o.orderNumber) === targetNum
    )
    .sort((a, b) => {
      const timeA = new Date(a.createdAt || a.created_at || 0).getTime();
      const timeB = new Date(b.createdAt || b.created_at || 0).getTime();
      return timeB - timeA;
    });

  const freshMem = matchingMem.find((o) => isOrderFresh(o, minCreatedTime));
  if (freshMem) return freshMem;

  if (isSupabaseConfigured() && supabase) {
    try {
      const { data: dbRows, error } = await supabase
        .from('orders_queue')
        .select('*')
        .eq('restaurant_slug', targetSlug)
        .eq('order_number', orderNumber.replace(/^#/, '').trim())
        .order('created_at', { ascending: false })
        .limit(5);

      if (!error && dbRows && dbRows.length > 0) {
        const freshDb = dbRows.map(mapDbRowToOrder).find((o) => isOrderFresh(o, minCreatedTime));
        if (freshDb) return freshDb;
      }
    } catch (err) {
      console.warn('Supabase findOrder warning:', err);
    }
  }

  return null;
}

export async function getActiveOrdersForSlug(slug: string): Promise<Order[]> {
  const targetSlug = slug.toLowerCase().trim();
  const memOrders = getOrdersStore().filter(
    (o) =>
      (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() === targetSlug &&
      isOrderFresh(o, 0)
  );

  if (isSupabaseConfigured() && supabase) {
    try {
      const { data: dbRows, error } = await supabase
        .from('orders_queue')
        .select('*')
        .eq('restaurant_slug', targetSlug)
        .in('status', ['preparing', 'ready', 'completed'])
        .order('created_at', { ascending: false })
        .limit(100);

      if (!error && Array.isArray(dbRows)) {
        const merged = new Map<string, Order>();
        for (const row of dbRows) {
          const mapped = mapDbRowToOrder(row);
          if (isOrderFresh(mapped, 0)) {
            merged.set(mapped.id, mapped);
          }
        }
        // Overlay fresher in-memory entries
        for (const mem of memOrders) {
          merged.set(mem.id, mem);
        }
        return Array.from(merged.values()).sort((a, b) => {
          const timeA = new Date(a.createdAt || a.created_at || 0).getTime();
          const timeB = new Date(b.createdAt || b.created_at || 0).getTime();
          return timeB - timeA;
        });
      }
    } catch (err) {
      console.warn('Supabase getActiveOrdersForSlug warning:', err);
    }
  }

  return memOrders;
}

export async function upsertOrderRecord(order: Order): Promise<Order> {
  const targetSlug = (order.restaurantSlug || order.restaurant_slug || 'demo-cafe')
    .toLowerCase()
    .trim();
  const nowIso = new Date().toISOString();

  const normalized: Order = {
    ...order,
    orderNumber: String(order.orderNumber).replace(/^#/, '').trim(),
    restaurantSlug: targetSlug,
    restaurant_slug: targetSlug,
    restaurantId: order.restaurantId || order.restaurant_id || `res_${targetSlug}`,
    restaurant_id: order.restaurant_id || order.restaurantId || `res_${targetSlug}`,
    status: order.status || 'preparing',
    estimatedMinutes: order.estimatedMinutes || 10,
    rePingCount: order.rePingCount || 0,
    createdAt: order.createdAt || order.created_at || nowIso,
    created_at: order.created_at || order.createdAt || nowIso,
  };

  const store = getOrdersStore();
  // Deduplicate by externalOrderId or same tenant + orderNumber so reused ticket numbers start fresh
  const filtered = store.filter((o) => {
    const oSlug = (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim();
    if (oSlug !== targetSlug) return true;
    if (normalized.externalOrderId && o.externalOrderId === normalized.externalOrderId) {
      return false;
    }
    return cleanOrderNum(o.orderNumber) !== cleanOrderNum(normalized.orderNumber);
  });

  setOrdersStore([normalized, ...filtered]);

  broadcastSSEOrderEvent({
    type: 'ORDER_ADDED',
    restaurantSlug: targetSlug,
    orderNumber: normalized.orderNumber,
    orderId: normalized.id,
    order: normalized,
    status: normalized.status,
    timestamp: Date.now(),
  });

  if (isSupabaseConfigured() && supabase) {
    try {
      const baseRow = {
        order_number: normalized.orderNumber,
        restaurant_slug: targetSlug,
        customer_name: normalized.customerName || null,
        customer_phone: normalized.customerPhone || null,
        notes: normalized.notes || null,
        status: normalized.status,
        estimated_mins: normalized.estimatedMinutes,
        ping_count: normalized.rePingCount,
        created_at: normalized.createdAt,
      };
      const extRow = {
        ...baseRow,
        external_order_id: normalized.externalOrderId || null,
        source: normalized.source || 'manual',
      };
      const { error } = await supabase.from('orders_queue').insert(extRow);
      if (error) {
        await supabase.from('orders_queue').insert(baseRow);
      }
    } catch (err) {
      console.warn('Supabase upsertOrderRecord warning:', err);
    }
  }

  return normalized;
}

export async function transitionOrderStatus(params: {
  slug: string;
  orderId?: string;
  orderNumber?: string;
  externalOrderId?: string;
  action: 'READY' | 'REPING' | 'COMPLETE' | 'CANCEL' | 'PREPARING';
  readyAt?: string;
  lastPingAt?: string;
  pingCount?: number;
  notes?: string;
  estimatedMinutes?: number;
  createIfMissing?: boolean;
  source?: 'manual' | 'foodus';
}): Promise<Order | null> {
  const targetSlug = params.slug.toLowerCase().trim();
  const nowIso = new Date().toISOString();
  const store = getOrdersStore();

  let updatedOrder: Order | undefined;
  const targetStatus: OrderStatus =
    params.action === 'READY' || params.action === 'REPING'
      ? 'ready'
      : params.action === 'COMPLETE'
      ? 'completed'
      : params.action === 'CANCEL'
      ? 'cancelled'
      : 'preparing';

  const next = store.map((o) => {
    if (!matchesOrder(o, targetSlug, params.orderId, params.orderNumber, params.externalOrderId)) {
      return o;
    }

    updatedOrder = {
      ...o,
      status: targetStatus,
      readyAt:
        params.action === 'READY' || params.action === 'REPING'
          ? params.readyAt || o.readyAt || nowIso
          : params.action === 'PREPARING'
          ? undefined
          : o.readyAt,
      completedAt:
        params.action === 'COMPLETE' || params.action === 'CANCEL'
          ? nowIso
          : params.action === 'PREPARING' || params.action === 'READY'
          ? undefined
          : o.completedAt,
      lastPingAt:
        params.action === 'READY' || params.action === 'REPING'
          ? params.lastPingAt || nowIso
          : o.lastPingAt,
      rePingCount:
        typeof params.pingCount === 'number'
          ? params.pingCount
          : params.action === 'REPING'
          ? (o.rePingCount || 0) + 1
          : o.rePingCount || 0,
      notes: params.notes ?? o.notes,
      estimatedMinutes: params.estimatedMinutes ?? o.estimatedMinutes,
      externalOrderId: params.externalOrderId ?? o.externalOrderId,
    };
    return updatedOrder;
  });

  if (!updatedOrder && params.createIfMissing && params.orderNumber) {
    const cleanNum = params.orderNumber.replace(/^#/, '').trim();
    updatedOrder = {
      id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orderNumber: cleanNum,
      restaurantSlug: targetSlug,
      restaurant_slug: targetSlug,
      restaurantId: `res_${targetSlug}`,
      restaurant_id: `res_${targetSlug}`,
      externalOrderId: params.externalOrderId,
      source: params.source || 'manual',
      notes: params.notes,
      status: targetStatus,
      estimatedMinutes: params.estimatedMinutes || 10,
      rePingCount: params.action === 'REPING' ? 1 : 0,
      createdAt: nowIso,
      created_at: nowIso,
      readyAt: targetStatus === 'ready' ? nowIso : undefined,
      completedAt: targetStatus === 'completed' || targetStatus === 'cancelled' ? nowIso : undefined,
      lastPingAt: targetStatus === 'ready' ? nowIso : undefined,
    };
    setOrdersStore([updatedOrder, ...store]);
  } else if (updatedOrder) {
    setOrdersStore(next);
  } else {
    return null;
  }

  const sseType =
    params.action === 'READY'
      ? 'ORDER_READY'
      : params.action === 'REPING'
      ? 'ORDER_REPING'
      : params.action === 'COMPLETE'
      ? 'ORDER_COMPLETED'
      : params.action === 'CANCEL'
      ? 'ORDER_CANCELLED'
      : 'ORDER_ADDED';

  broadcastSSEOrderEvent({
    type: sseType,
    restaurantSlug: targetSlug,
    orderNumber: updatedOrder.orderNumber,
    orderId: updatedOrder.id,
    order: updatedOrder,
    status: updatedOrder.status,
    timestamp: Date.now(),
  });

  if (isSupabaseConfigured() && supabase) {
    try {
      const updateData: Record<string, any> = { status: updatedOrder.status };
      if (targetStatus === 'ready') {
        updateData.ready_at = updatedOrder.readyAt || nowIso;
        updateData.last_ping_at = updatedOrder.lastPingAt || nowIso;
        updateData.ping_count = updatedOrder.rePingCount;
      } else if (targetStatus === 'completed') {
        updateData.completed_at = updatedOrder.completedAt || nowIso;
      } else if (targetStatus === 'preparing') {
        updateData.ready_at = null;
        updateData.completed_at = null;
      }

      let query = supabase
        .from('orders_queue')
        .update(updateData)
        .eq('restaurant_slug', targetSlug)
        .eq('order_number', updatedOrder.orderNumber)
        .in('status', ['preparing', 'ready']);

      await query;
    } catch (err) {
      console.warn('Supabase transitionOrderStatus warning:', err);
    }
  }

  return updatedOrder;
}

export async function savePushSubscriptionForOrder(
  slug: string,
  orderNumber: string,
  subscription: PushSubscriptionData
): Promise<boolean> {
  const targetSlug = slug.toLowerCase().trim();
  const targetNum = cleanOrderNum(orderNumber);
  const store = getOrdersStore();

  let matched = false;
  const next = store.map((o) => {
    const oSlug = (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim();
    if (oSlug === targetSlug && cleanOrderNum(o.orderNumber) === targetNum) {
      matched = true;
      return { ...o, pushSubscription: subscription };
    }
    return o;
  });

  if (matched) setOrdersStore(next);

  if (isSupabaseConfigured() && supabase) {
    try {
      await supabase
        .from('orders_queue')
        .update({ push_subscription: subscription })
        .eq('restaurant_slug', targetSlug)
        .eq('order_number', orderNumber.replace(/^#/, '').trim())
        .in('status', ['preparing', 'ready']);
    } catch (err) {
      console.warn('Supabase savePushSubscription warning:', err);
    }
  }

  return matched;
}

export async function saveFeedbackForOrder(
  slug: string,
  orderId: string | undefined,
  orderNumber: string | undefined,
  feedback: OrderFeedback
): Promise<Order | null> {
  const targetSlug = slug.toLowerCase().trim();
  const store = getOrdersStore();
  let updated: Order | null = null;

  const next = store.map((o) => {
    if (matchesOrder(o, targetSlug, orderId, orderNumber)) {
      updated = { ...o, feedback };
      return updated;
    }
    return o;
  });

  if (updated) setOrdersStore(next);
  return updated;
}

/**
 * Sends a server-side Web Push notification if VAPID keys are configured and the order has a subscription.
 */
export async function triggerServerPushForOrder(
  order: Order,
  title: string,
  body: string,
  url?: string
): Promise<void> {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return;

  let subscription = order.pushSubscription || null;

  if (!subscription && isSupabaseConfigured() && supabase) {
    try {
      const { data } = await supabase
        .from('orders_queue')
        .select('push_subscription')
        .eq('restaurant_slug', order.restaurantSlug)
        .eq('order_number', order.orderNumber)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (data?.push_subscription) {
        subscription = data.push_subscription as PushSubscriptionData;
      }
    } catch {}
  }

  if (!subscription?.endpoint) return;

  try {
    const webpush = (await import('web-push')).default;
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:support@chimer.app',
      publicKey,
      privateKey
    );
    await webpush.sendNotification(
      subscription,
      JSON.stringify({
        title,
        body,
        orderNumber: order.orderNumber,
        url: url || `/${order.restaurantSlug}/track/${encodeURIComponent(order.orderNumber)}`,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        timestamp: Date.now(),
      }),
      { TTL: 3600, urgency: 'high' }
    );
  } catch (err) {
    console.warn('Server Web Push dispatch skipped:', err instanceof Error ? err.message : err);
  }
}
