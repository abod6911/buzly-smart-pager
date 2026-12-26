import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Order, OrderFeedback } from '@/types/queue';
import {
  checkGeneralRateLimit,
  getClientIp,
  isStaffOrAdminForSlug,
  isSuperAdminRequest,
} from '@/lib/security';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { getRestaurantFromStore } from '@/lib/restaurantStore';
import { dispatchFoodusOutboundCallback } from '@/lib/foodus-adapter';
import {
  getOrdersStore,
  setOrdersStore,
  getOrdersLastUpdated,
  findOrderInStores,
  getActiveOrdersForSlug,
  upsertOrderRecord,
  transitionOrderStatus,
  savePushSubscriptionForOrder,
  saveFeedbackForOrder,
  cleanOrderNum,
} from '@/lib/orders-store';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
  'Surrogate-Control': 'no-store',
};

const orderInputSchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .min(1)
    .max(8)
    .regex(/^[0-9A-Za-z-]+$/, 'رقم الطلب يجب أن يتكون من أحرف وأرقام فقط بحد أقصى 8 خانات'),
  restaurantSlug: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-zA-Z0-9-]+$/, 'معرف المطعم غير صالح')
    .optional(),
  restaurant_slug: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-zA-Z0-9-]+$/, 'معرف المطعم غير صالح')
    .optional(),
  restaurantId: z.string().max(100).optional(),
  restaurant_id: z.string().max(100).optional(),
  estimatedMinutes: z.number().int().min(1).max(180).optional(),
  notes: z.string().max(300).optional(),
  customerPhone: z.string().max(30).optional(),
  customerName: z.string().max(100).optional(),
  status: z.enum(['preparing', 'ready', 'completed', 'cancelled', 'archived']).optional(),
  createdAt: z.string().optional(),
  created_at: z.string().optional(),
});

const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({
    p256dh: z.string().min(1).max(400),
    auth: z.string().min(1).max(400),
  }),
});

const feedbackSchema = z.object({
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.string().max(40)).max(10).optional(),
  notes: z.string().max(300).optional(),
  submittedAt: z.string().optional(),
});

// GET: Targeted Order Lookup (public for single order or tenant active queue)
export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkGeneralRateLimit(`get_orders:${ip}`, 1200, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { success: false, error: 'تم تجاوز معدل الطلبات المسموح به' },
      { status: 429, headers: { 'Retry-After': String(rl.resetSeconds), ...NO_CACHE_HEADERS } }
    );
  }

  const { searchParams } = new URL(req.url);
  const rawSlug = searchParams.get('slug')?.toLowerCase().trim();
  const rawOrderNumber = searchParams.get('orderNumber')?.trim();
  const rawCreated = searchParams.get('created')?.trim();
  const minCreatedTime = rawCreated && /^\d+$/.test(rawCreated) ? parseInt(rawCreated, 10) : 0;

  const slug = rawSlug && /^[a-z0-9-]+$/.test(rawSlug) ? rawSlug : undefined;
  const cleanedNum = rawOrderNumber ? rawOrderNumber.replace(/^#/, '').trim() : '';
  const orderNumber =
    cleanedNum && /^[0-9A-Za-z-]+$/.test(cleanedNum) && cleanedNum.length <= 8
      ? cleanedNum
      : undefined;

  if (slug && orderNumber) {
    const found = await findOrderInStores(slug, orderNumber, minCreatedTime);
    if (!found) {
      return NextResponse.json(
        {
          success: true,
          message: 'No active fresh order found',
          order: null,
          serverTime: new Date().toISOString(),
        },
        { status: 200, headers: NO_CACHE_HEADERS }
      );
    }

    // Never expose pushSubscription to public GET callers
    const { pushSubscription: _sub, ...publicOrder } = found;
    const includePrivate = isStaffOrAdminForSlug(req, slug);

    return NextResponse.json(
      {
        success: true,
        order: includePrivate ? found : publicOrder,
        lastUpdated: getOrdersLastUpdated(),
        serverTime: new Date().toISOString(),
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  if (slug) {
    const orders = await getActiveOrdersForSlug(slug);
    const includePrivate = isStaffOrAdminForSlug(req, slug);
    const safeOrders = includePrivate
      ? orders
      : orders.map(({ pushSubscription: _sub, customerPhone: _phone, ...pub }) => pub);

    return NextResponse.json(
      {
        success: true,
        orders: safeOrders,
        count: safeOrders.length,
        lastUpdated: getOrdersLastUpdated(),
        serverTime: new Date().toISOString(),
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  // Listing ALL tenants' orders requires super-admin authentication
  if (!isSuperAdminRequest(req)) {
    return NextResponse.json(
      {
        success: true,
        orders: [],
        count: 0,
        lastUpdated: getOrdersLastUpdated(),
        serverTime: new Date().toISOString(),
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  const allOrders = getOrdersStore();
  return NextResponse.json(
    {
      success: true,
      orders: allOrders,
      count: allOrders.length,
      lastUpdated: getOrdersLastUpdated(),
      serverTime: new Date().toISOString(),
    },
    { headers: NO_CACHE_HEADERS }
  );
}

// PATCH: Authenticated Staff Status Update (Zero-Latency)
export async function PATCH(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkGeneralRateLimit(`patch_order:${ip}`, 600, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'تم تجاوز معدل الطلبات المسموح به' },
        { status: 429, headers: { 'Retry-After': String(rl.resetSeconds), ...NO_CACHE_HEADERS } }
      );
    }

    const body = (await req.json()) as Record<string, any>;
    const {
      action,
      orderId,
      orderNumber,
      restaurantSlug,
      status = 'ready',
      readyAt,
      lastPingAt,
      ping_count,
    } = body;

    const targetSlug = String(restaurantSlug || '').toLowerCase().trim();
    if (!targetSlug || !/^[a-z0-9-]+$/.test(targetSlug)) {
      return NextResponse.json(
        { success: false, error: 'معرف المطعم (restaurantSlug) مطلوب' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!isStaffOrAdminForSlug(req, targetSlug)) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح — يرجى تسجيل دخول الكاشير أولاً' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    const isRePing = action === 'ORDER_REPING' || action === 'REPING';
    const mappedAction = isRePing
      ? 'REPING'
      : status === 'completed'
      ? 'COMPLETE'
      : status === 'cancelled'
      ? 'CANCEL'
      : status === 'preparing'
      ? 'PREPARING'
      : 'READY';

    const updatedOrder = await transitionOrderStatus({
      slug: targetSlug,
      orderId: orderId ? String(orderId) : undefined,
      orderNumber: orderNumber ? String(orderNumber) : undefined,
      action: mappedAction,
      readyAt: readyAt ? String(readyAt) : undefined,
      lastPingAt: lastPingAt ? String(lastPingAt) : undefined,
      pingCount: typeof ping_count === 'number' ? ping_count : undefined,
      createIfMissing: mappedAction === 'READY' || mappedAction === 'REPING',
    });

    if (updatedOrder) {
      const rest = await getRestaurantFromStore(targetSlug);
      if (rest?.posIntegration?.enabled && rest.posIntegration.callbackUrl) {
        const cbEvent =
          mappedAction === 'READY'
            ? 'order.ready'
            : mappedAction === 'REPING'
            ? 'order.reping'
            : mappedAction === 'COMPLETE'
            ? 'order.completed'
            : mappedAction === 'CANCEL'
            ? 'order.cancelled'
            : 'order.created';
        dispatchFoodusOutboundCallback(rest, cbEvent, updatedOrder).catch(() => {});
      }
    }

    return NextResponse.json(
      {
        success: true,
        updatedOrder,
        order: updatedOrder,
        lastUpdated: getOrdersLastUpdated(),
        serverTime: new Date().toISOString(),
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

// POST: Unified Order Actions with Strict Tenant Auth & Customer-Safe Scoping
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkGeneralRateLimit(`post_order:${ip}`, 600, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'تم تجاوز الحد الأقصى للطلبات' },
        { status: 429, headers: { 'Retry-After': String(rl.resetSeconds), ...NO_CACHE_HEADERS } }
      );
    }

    const body = (await req.json()) as Record<string, any>;
    const {
      action,
      order,
      orderId,
      orderNumber,
      restaurantSlug,
      feedback,
      orders,
      subscription,
      pushSubscription,
    } = body;

    const rawSlug = String(
      restaurantSlug ||
        order?.restaurantSlug ||
        order?.restaurant_slug ||
        ''
    )
      .toLowerCase()
      .trim();

    if (!rawSlug || !/^[a-z0-9-]+$/.test(rawSlug)) {
      return NextResponse.json(
        { success: false, error: 'معرف المطعم (restaurantSlug) مطلوب وصالح' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const isStaff = isStaffOrAdminForSlug(req, rawSlug);
    const nowIso = new Date().toISOString();
    let updatedOrder: Order | null = null;

    // Customer-allowed actions (strictly validated & scoped to single order)
    if (action === 'PUSH_REGISTERED') {
      const subPayload = subscription || pushSubscription || order?.pushSubscription;
      const parsedSub = pushSubscriptionSchema.safeParse(subPayload);
      const targetNum = String(orderNumber || order?.orderNumber || '').trim();
      if (!parsedSub.success || !targetNum) {
        return NextResponse.json(
          { success: false, error: 'بيانات اشتراك الإشعارات غير صالحة' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      await savePushSubscriptionForOrder(rawSlug, targetNum, parsedSub.data);
      return NextResponse.json(
        { success: true, lastUpdated: getOrdersLastUpdated() },
        { headers: NO_CACHE_HEADERS }
      );
    }

    if (action === 'FEEDBACK' || action === 'ORDER_FEEDBACK') {
      const parsedFb = feedbackSchema.safeParse(feedback);
      if (!parsedFb.success) {
        return NextResponse.json(
          { success: false, error: 'بيانات التقييم غير صالحة' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      updatedOrder = await saveFeedbackForOrder(
        rawSlug,
        orderId ? String(orderId) : undefined,
        orderNumber ? String(orderNumber) : undefined,
        {
          ...parsedFb.data,
          submittedAt: parsedFb.data.submittedAt || nowIso,
        } as OrderFeedback
      );
      return NextResponse.json(
        { success: true, updatedOrder, order: updatedOrder },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Allow customer to confirm pickup ONLY on an existing 'ready' order
    if ((action === 'COMPLETE' || action === 'ORDER_COMPLETED') && !isStaff) {
      const targetNum = String(orderNumber || '').trim();
      const targetId = orderId ? String(orderId) : '';
      if (!targetNum && !targetId) {
        return NextResponse.json(
          { success: false, error: 'غير مصرح' },
          { status: 401, headers: NO_CACHE_HEADERS }
        );
      }
      const existing = getOrdersStore().find(
        (o) =>
          (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() === rawSlug &&
          ((targetId && o.id === targetId) ||
            (targetNum && cleanOrderNum(o.orderNumber) === cleanOrderNum(targetNum)))
      );
      if (!existing || existing.status !== 'ready') {
        return NextResponse.json(
          { success: false, error: 'غير مصرح بإتمام هذا الطلب' },
          { status: 401, headers: NO_CACHE_HEADERS }
        );
      }
      updatedOrder = await transitionOrderStatus({
        slug: rawSlug,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        action: 'COMPLETE',
      });
      if (updatedOrder) {
        const rest = await getRestaurantFromStore(rawSlug);
        if (rest?.posIntegration?.enabled && rest.posIntegration.callbackUrl) {
          dispatchFoodusOutboundCallback(rest, 'order.completed', updatedOrder).catch(() => {});
        }
      }
      return NextResponse.json(
        { success: true, updatedOrder, order: updatedOrder },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Everything below STRICTLY requires authenticated Staff or Super Admin for rawSlug
    if (!isStaff) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح — يرجى تسجيل دخول الكاشير أولاً' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    switch (action) {
      case 'ADD':
      case 'ORDER_ADDED': {
        const rawData = order || body;
        const validation = orderInputSchema.safeParse(rawData);
        if (!validation.success) {
          return NextResponse.json(
            {
              success: false,
              error: validation.error.issues[0]?.message || 'بيانات الطلب غير صالحة',
            },
            { status: 400, headers: NO_CACHE_HEADERS }
          );
        }
        const validated = validation.data;
        const finalId =
          rawData.id && !String(rawData.id).startsWith('temp-')
            ? String(rawData.id)
            : `ord-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

        updatedOrder = await upsertOrderRecord({
          id: finalId,
          orderNumber: validated.orderNumber,
          restaurantSlug: rawSlug,
          restaurant_slug: rawSlug,
          restaurantId: validated.restaurantId || `res_${rawSlug}`,
          restaurant_id: validated.restaurant_id || `res_${rawSlug}`,
          source: 'manual',
          customerName: validated.customerName,
          customerPhone: validated.customerPhone,
          notes: validated.notes,
          status: validated.status || 'preparing',
          estimatedMinutes: validated.estimatedMinutes || 10,
          rePingCount: 0,
          createdAt: rawData.createdAt || rawData.created_at || nowIso,
          created_at: rawData.created_at || rawData.createdAt || nowIso,
        });

        const rest = await getRestaurantFromStore(rawSlug);
        if (rest?.posIntegration?.enabled && rest.posIntegration.callbackUrl) {
          dispatchFoodusOutboundCallback(rest, 'order.created', updatedOrder).catch(() => {});
        }
        break;
      }

      case 'ORDER_UPDATED':
      case 'REVERT':
      case 'PREPARING': {
        updatedOrder = await transitionOrderStatus({
          slug: rawSlug,
          orderId: orderId ? String(orderId) : order?.id ? String(order.id) : undefined,
          orderNumber: orderNumber
            ? String(orderNumber)
            : order?.orderNumber
            ? String(order.orderNumber)
            : undefined,
          action: 'PREPARING',
        });
        break;
      }

      case 'READY':
      case 'ORDER_READY': {
        updatedOrder = await transitionOrderStatus({
          slug: rawSlug,
          orderId: orderId ? String(orderId) : undefined,
          orderNumber: orderNumber ? String(orderNumber) : undefined,
          action: 'READY',
        });
        if (updatedOrder) {
          const rest = await getRestaurantFromStore(rawSlug);
          if (rest?.posIntegration?.enabled && rest.posIntegration.callbackUrl) {
            dispatchFoodusOutboundCallback(rest, 'order.ready', updatedOrder).catch(() => {});
          }
        }
        break;
      }

      case 'REPING':
      case 'ORDER_REPING': {
        updatedOrder = await transitionOrderStatus({
          slug: rawSlug,
          orderId: orderId ? String(orderId) : undefined,
          orderNumber: orderNumber ? String(orderNumber) : undefined,
          action: 'REPING',
        });
        if (updatedOrder) {
          const rest = await getRestaurantFromStore(rawSlug);
          if (rest?.posIntegration?.enabled && rest.posIntegration.callbackUrl) {
            dispatchFoodusOutboundCallback(rest, 'order.reping', updatedOrder).catch(() => {});
          }
        }
        break;
      }

      case 'COMPLETE':
      case 'ORDER_COMPLETED': {
        updatedOrder = await transitionOrderStatus({
          slug: rawSlug,
          orderId: orderId ? String(orderId) : undefined,
          orderNumber: orderNumber ? String(orderNumber) : undefined,
          action: 'COMPLETE',
        });
        if (updatedOrder) {
          const rest = await getRestaurantFromStore(rawSlug);
          if (rest?.posIntegration?.enabled && rest.posIntegration.callbackUrl) {
            dispatchFoodusOutboundCallback(rest, 'order.completed', updatedOrder).catch(() => {});
          }
        }
        break;
      }

      case 'CANCEL':
      case 'ORDER_CANCELLED': {
        updatedOrder = await transitionOrderStatus({
          slug: rawSlug,
          orderId: orderId ? String(orderId) : undefined,
          orderNumber: orderNumber ? String(orderNumber) : undefined,
          action: 'CANCEL',
        });
        if (updatedOrder) {
          const rest = await getRestaurantFromStore(rawSlug);
          if (rest?.posIntegration?.enabled && rest.posIntegration.callbackUrl) {
            dispatchFoodusOutboundCallback(rest, 'order.cancelled', updatedOrder).catch(() => {});
          }
        }
        break;
      }

      case 'ARCHIVE_COMPLETED': {
        const store = getOrdersStore();
        const next = store.filter(
          (o) =>
            !(
              (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() === rawSlug &&
              o.status === 'completed'
            )
        );
        setOrdersStore(next);
        break;
      }

      case 'SYNC_ALL':
      case 'QUEUE_SYNC': {
        if (Array.isArray(orders)) {
          const validTenantOrders: Order[] = [];
          for (const candidate of orders.slice(0, 200)) {
            const parsed = orderInputSchema.safeParse(candidate);
            if (!parsed.success) continue;
            validTenantOrders.push({
              ...candidate,
              id: String(candidate.id || `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
              orderNumber: parsed.data.orderNumber,
              restaurantSlug: rawSlug,
              restaurant_slug: rawSlug,
              status: parsed.data.status || 'preparing',
              estimatedMinutes: parsed.data.estimatedMinutes || 10,
              rePingCount: Number(candidate.rePingCount) || 0,
              createdAt: candidate.createdAt || nowIso,
              created_at: candidate.created_at || candidate.createdAt || nowIso,
            });
          }
          const store = getOrdersStore();
          const otherTenantOrders = store.filter(
            (o) => (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() !== rawSlug
          );
          setOrdersStore([...validTenantOrders, ...otherTenantOrders]);
        }
        break;
      }

      case 'RESET_DEMO':
      case 'QUEUE_RESET': {
        const store = getOrdersStore();
        const next = store.filter(
          (o) => (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() !== rawSlug
        );
        setOrdersStore(next);
        if (isSupabaseConfigured() && supabase) {
          try {
            await supabase
              .from('orders_queue')
              .delete()
              .eq('restaurant_slug', rawSlug);
          } catch (err) {
            console.warn('Supabase reset queue warning:', err);
          }
        }
        break;
      }

      default:
        return NextResponse.json(
          { success: false, error: 'Unknown action' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
    }

    const tenantOrders = getOrdersStore().filter(
      (o) => (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() === rawSlug
    );

    return NextResponse.json(
      {
        success: true,
        updatedOrder,
        order: updatedOrder,
        tempId: order?.id || orderId,
        orders: tenantOrders,
        lastUpdated: getOrdersLastUpdated(),
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
