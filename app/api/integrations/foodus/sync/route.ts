import { NextRequest, NextResponse } from 'next/server';
import { findRestaurantByFoodusKey, saveRestaurantToStore } from '@/lib/restaurantStore';
import { normalizeFoodusPayload, recordFoodusLog } from '@/lib/foodus-adapter';
import { upsertOrderRecord, transitionOrderStatus } from '@/lib/orders-store';
import { checkGeneralRateLimit, getClientIp } from '@/lib/security';
import { Order } from '@/types/queue';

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
    return auth.slice(7).trim() || undefined;
  }
  return undefined;
}

// POST: Batch sync up to 100 active kitchen orders from Foodus POS
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkGeneralRateLimit(`foodus_sync:${ip}`, 120, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { success: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.resetSeconds) } }
    );
  }

  const apiKey = extractApiKey(req);
  const restaurant = apiKey ? await findRestaurantByFoodusKey(apiKey) : null;
  if (!restaurant || !restaurant.posIntegration?.enabled) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: valid enabled X-Foodus-Api-Key required' },
      { status: 401 }
    );
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const rawOrders = Array.isArray(body?.orders) ? body.orders : null;
  if (!rawOrders) {
    return NextResponse.json(
      { success: false, error: 'Expected JSON body with an "orders" array' },
      { status: 400 }
    );
  }
  if (rawOrders.length > 100) {
    return NextResponse.json(
      { success: false, error: 'Batch size limit is 100 orders per request' },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  const synced: Order[] = [];
  const errors: { index: number; error: string }[] = [];

  for (let i = 0; i < rawOrders.length; i++) {
    const normalized = normalizeFoodusPayload(
      rawOrders[i],
      restaurant.posIntegration.defaultEstimatedMinutes || 10
    );
    if (!normalized.ok) {
      errors.push({ index: i, error: normalized.error });
      continue;
    }

    const p = normalized.payload;
    if (p.action === 'ADD') {
      const ord = await upsertOrderRecord({
        id: `fd-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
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
        estimatedMinutes: p.estimatedMinutes || 10,
        rePingCount: 0,
        createdAt: p.createdAt || nowIso,
        created_at: p.createdAt || nowIso,
      });
      synced.push(ord);
    } else {
      const updated = await transitionOrderStatus({
        slug: restaurant.slug,
        orderNumber: p.orderNumber,
        externalOrderId: p.externalOrderId,
        action: p.action,
        notes: p.notes,
        estimatedMinutes: p.estimatedMinutes,
        createIfMissing: p.action === 'READY',
        source: 'foodus',
      });
      if (updated) synced.push(updated);
    }
  }

  await saveRestaurantToStore({
    ...restaurant,
    posIntegration: {
      ...restaurant.posIntegration,
      lastSyncAt: nowIso,
    },
  });

  recordFoodusLog({
    restaurantSlug: restaurant.slug,
    event: 'batch.sync',
    status: errors.length > 0 && synced.length === 0 ? 'error' : 'success',
    direction: 'inbound',
    httpStatus: 200,
    message: `Synced ${synced.length}/${rawOrders.length} orders (${errors.length} skipped)`,
  });

  return NextResponse.json({
    success: true,
    syncedCount: synced.length,
    errorCount: errors.length,
    errors,
    serverTime: nowIso,
  });
}
