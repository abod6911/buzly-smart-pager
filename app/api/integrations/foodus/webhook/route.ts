import { NextRequest, NextResponse } from 'next/server';
import {
  getRestaurantFromStore,
  findRestaurantByFoodusKey,
  findRestaurantByFoodusBranchId,
  saveRestaurantToStore,
} from '@/lib/restaurantStore';
import {
  SUPPORTED_FOODUS_EVENTS,
  normalizeFoodusPayload,
  verifyFoodusSignature,
  safeEqualStrings,
  recordFoodusLog,
  dispatchFoodusOutboundCallback,
} from '@/lib/foodus-adapter';
import {
  upsertOrderRecord,
  transitionOrderStatus,
  triggerServerPushForOrder,
} from '@/lib/orders-store';
import { checkGeneralRateLimit, getClientIp } from '@/lib/security';
import { Order, Restaurant } from '@/types/queue';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function extractApiKey(req: NextRequest): string | undefined {
  const headerKey =
    req.headers.get('x-foodus-api-key') ||
    req.headers.get('x-api-key') ||
    req.headers.get('x-pos-api-key');
  if (headerKey?.trim()) return headerKey.trim();

  const auth = req.headers.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return undefined;
}

function getBaseUrl(req: NextRequest): string {
  const proto = req.headers.get('x-forwarded-proto') || 'https';
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (host) {
    if (host.includes('localhost') || host.includes('127.0.0.1')) {
      return `http://${host}`;
    }
    return `${proto}://${host}`;
  }
  return new URL(req.url).origin;
}

// GET: Health check & Foodus connection verification
export async function GET(req: NextRequest) {
  const apiKey = extractApiKey(req);
  let restaurant: Restaurant | null = null;

  if (apiKey) {
    restaurant = await findRestaurantByFoodusKey(apiKey);
    if (!restaurant) {
      return NextResponse.json(
        { ok: false, error: 'Invalid Foodus API key' },
        { status: 401 }
      );
    }
  }

  return NextResponse.json({
    ok: true,
    provider: 'foodus',
    integration: 'chimer-smart-pager',
    version: '1.0.0',
    supportedEvents: SUPPORTED_FOODUS_EVENTS,
    ...(restaurant
      ? {
          restaurant: {
            slug: restaurant.slug,
            name: restaurant.name,
            branchId: restaurant.posIntegration?.branchId || null,
            enabled: Boolean(restaurant.posIntegration?.enabled),
          },
        }
      : {}),
    serverTime: new Date().toISOString(),
  });
}

// POST: Unified Foodus POS / KDS Webhook Receiver
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkGeneralRateLimit(`foodus_webhook:${ip}`, 600, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { success: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.resetSeconds) } }
    );
  }

  const rawBody = await req.text();
  if (!rawBody) {
    return NextResponse.json(
      { success: false, error: 'Empty webhook body' },
      { status: 400 }
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { success: false, error: 'Invalid JSON body' },
      { status: 400 }
    );
  }

  const apiKey = extractApiKey(req);
  const signatureHeader =
    req.headers.get('x-foodus-signature') ||
    req.headers.get('x-webhook-signature') ||
    req.headers.get('x-signature');
  const querySlug = new URL(req.url).searchParams.get('slug')?.toLowerCase().trim();

  // Preliminary parse to locate tenant if slug/branch_id is in payload
  const rootObj = parsedJson && typeof parsedJson === 'object' ? (parsedJson as Record<string, any>) : {};
  const nestedObj =
    (rootObj.order && typeof rootObj.order === 'object' ? rootObj.order : undefined) ||
    (rootObj.data && typeof rootObj.data === 'object' ? rootObj.data : undefined) ||
    {};

  const payloadSlug = String(
    querySlug ||
      nestedObj.restaurantSlug ||
      nestedObj.restaurant_slug ||
      rootObj.restaurantSlug ||
      rootObj.restaurant_slug ||
      rootObj.slug ||
      ''
  )
    .toLowerCase()
    .trim();

  const payloadBranchId = String(
    nestedObj.branchId || nestedObj.branch_id || rootObj.branchId || rootObj.branch_id || ''
  ).trim();

  let restaurant: Restaurant | null = null;
  if (apiKey) {
    restaurant = await findRestaurantByFoodusKey(apiKey);
  }
  if (!restaurant && payloadSlug) {
    restaurant = await getRestaurantFromStore(payloadSlug);
  }
  if (!restaurant && payloadBranchId) {
    restaurant = await findRestaurantByFoodusBranchId(payloadBranchId);
  }

  if (!restaurant) {
    return NextResponse.json(
      { success: false, error: 'Unknown restaurant or invalid Foodus API key' },
      { status: 401 }
    );
  }

  const pos = restaurant.posIntegration;
  if (!pos?.enabled || !pos.apiKey) {
    recordFoodusLog({
      restaurantSlug: restaurant.slug,
      event: String(rootObj.event || rootObj.status || 'webhook'),
      status: 'error',
      direction: 'inbound',
      httpStatus: 401,
      message: 'Foodus integration is disabled or not configured for this store',
    });
    return NextResponse.json(
      { success: false, error: 'Foodus POS integration is disabled for this store' },
      { status: 401 }
    );
  }

  const keyValid = Boolean(apiKey && safeEqualStrings(apiKey, pos.apiKey));
  const sigValid = Boolean(
    signatureHeader && pos.webhookSecret && verifyFoodusSignature(rawBody, signatureHeader, pos.webhookSecret)
  );

  if (!keyValid && !sigValid) {
    recordFoodusLog({
      restaurantSlug: restaurant.slug,
      event: String(rootObj.event || rootObj.status || 'webhook'),
      status: 'error',
      direction: 'inbound',
      httpStatus: 401,
      message: 'Invalid X-Foodus-Api-Key or X-Foodus-Signature',
    });
    return NextResponse.json(
      { success: false, error: 'Unauthorized: invalid API key or webhook signature' },
      { status: 401 }
    );
  }

  const normalized = normalizeFoodusPayload(parsedJson, pos.defaultEstimatedMinutes || 10);
  if (!normalized.ok) {
    recordFoodusLog({
      restaurantSlug: restaurant.slug,
      event: String(rootObj.event || 'invalid'),
      status: 'error',
      direction: 'inbound',
      httpStatus: 400,
      message: normalized.error,
    });
    return NextResponse.json(
      { success: false, error: normalized.error },
      { status: 400 }
    );
  }

  const p = normalized.payload;
  const nowIso = new Date().toISOString();
  let resultingOrder: Order | null = null;

  if (p.action === 'ADD') {
    const newOrder: Order = {
      id: `fd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orderNumber: p.orderNumber,
      restaurantSlug: restaurant.slug,
      restaurant_slug: restaurant.slug,
      restaurantId: restaurant.id,
      restaurant_id: restaurant.id,
      externalOrderId: p.externalOrderId,
      source: 'foodus',
      customerName: p.customerName,
      customerPhone: p.customerPhone,
      notes: p.notes,
      status: 'preparing',
      estimatedMinutes: p.estimatedMinutes || pos.defaultEstimatedMinutes || 10,
      rePingCount: 0,
      createdAt: p.createdAt || nowIso,
      created_at: p.createdAt || nowIso,
    };
    resultingOrder = await upsertOrderRecord(newOrder);
  } else {
    resultingOrder = await transitionOrderStatus({
      slug: restaurant.slug,
      orderNumber: p.orderNumber,
      externalOrderId: p.externalOrderId,
      action: p.action,
      notes: p.notes,
      estimatedMinutes: p.estimatedMinutes,
      createIfMissing: p.action === 'READY' || p.action === 'REPING',
      source: 'foodus',
    });

    if (resultingOrder && (p.action === 'READY' || p.action === 'REPING')) {
      const baseUrl = getBaseUrl(req);
      const trackPath = `/${restaurant.slug}/track/${encodeURIComponent(resultingOrder.orderNumber)}`;
      await triggerServerPushForOrder(
        resultingOrder,
        p.action === 'REPING'
          ? `تذكير: طلبك #${resultingOrder.orderNumber} جاهز! (${restaurant.name})`
          : `طلبك #${resultingOrder.orderNumber} جاهز للاستلام! (${restaurant.name})`,
        'تفضل بالتوجه إلى الكاونتر لاستلام طلبك الآن.',
        `${baseUrl}${trackPath}`
      );
    }
  }

  // Update lastSyncAt timestamp in restaurant store
  const updatedRest: Restaurant = {
    ...restaurant,
    posIntegration: {
      ...pos,
      lastSyncAt: nowIso,
    },
  };
  await saveRestaurantToStore(updatedRest);

  const baseUrl = getBaseUrl(req);
  const trackingUrl = `${baseUrl}/${restaurant.slug}/track/${encodeURIComponent(p.orderNumber)}`;
  const qrUrl = `${trackingUrl}?source=foodus`;

  recordFoodusLog({
    restaurantSlug: restaurant.slug,
    event: p.event,
    orderNumber: p.orderNumber,
    externalOrderId: p.externalOrderId,
    status: resultingOrder ? 'success' : 'ignored',
    direction: 'inbound',
    httpStatus: 200,
    message: resultingOrder
      ? `Processed ${p.action} -> status: ${resultingOrder.status}`
      : `No active order matched #${p.orderNumber} for ${p.action}`,
  });

  if (resultingOrder && pos.callbackUrl && p.action === 'COMPLETE') {
    await dispatchFoodusOutboundCallback(updatedRest, 'order.completed', resultingOrder);
  }

  return NextResponse.json(
    {
      success: true,
      action: p.action,
      event: p.event,
      order: resultingOrder,
      trackingUrl,
      qrUrl,
      serverTime: nowIso,
    },
    { status: 200 }
  );
}
