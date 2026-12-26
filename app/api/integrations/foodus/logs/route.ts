import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getFoodusLogs,
  recordFoodusLog,
} from '@/lib/foodus-adapter';
import {
  getRestaurantFromStore,
  saveRestaurantToStore,
} from '@/lib/restaurantStore';
import { upsertOrderRecord, transitionOrderStatus } from '@/lib/orders-store';
import { isStaffOrAdminForSlug } from '@/lib/security';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// GET: Fetch recent Foodus integration webhook logs for an authenticated store
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const slug = (searchParams.get('slug') || '').toLowerCase().trim();

  if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
    return NextResponse.json({ success: false, error: 'Invalid slug' }, { status: 400 });
  }
  if (!isStaffOrAdminForSlug(req, slug)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.json({
    success: true,
    logs: getFoodusLogs(slug),
  });
}

const simulateSchema = z.object({
  slug: z.string().trim().min(1).max(50).regex(/^[a-z0-9-]+$/),
  event: z.enum(['order.created', 'order.ready', 'order.completed']),
  orderNumber: z
    .string()
    .trim()
    .min(1)
    .max(8)
    .regex(/^[0-9A-Za-z-]+$/)
    .default('F101'),
});

// POST: Simulate a live Foodus POS webhook event from the Admin UI for instant verification
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = simulateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || 'Invalid parameters' },
      { status: 400 }
    );
  }

  const { slug, event, orderNumber } = parsed.data;
  if (!isStaffOrAdminForSlug(req, slug)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const restaurant = await getRestaurantFromStore(slug);
  if (!restaurant) {
    return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
  }

  const nowIso = new Date().toISOString();
  const extId = `foodus-sim-${orderNumber}`;
  let order = null;

  if (event === 'order.created') {
    order = await upsertOrderRecord({
      id: `fd-sim-${Date.now()}`,
      orderNumber,
      restaurantSlug: slug,
      restaurant_slug: slug,
      restaurantId: restaurant.id,
      restaurant_id: restaurant.id,
      externalOrderId: extId,
      source: 'foodus',
      notes: 'طلب تجريبي من نظام Foodus POS',
      status: 'preparing',
      estimatedMinutes: restaurant.posIntegration?.defaultEstimatedMinutes || 8,
      rePingCount: 0,
      createdAt: nowIso,
      created_at: nowIso,
    });
  } else if (event === 'order.ready') {
    order = await transitionOrderStatus({
      slug,
      orderNumber,
      externalOrderId: extId,
      action: 'READY',
      createIfMissing: true,
      source: 'foodus',
      notes: 'طلب تجريبي من نظام Foodus POS',
    });
  } else {
    order = await transitionOrderStatus({
      slug,
      orderNumber,
      externalOrderId: extId,
      action: 'COMPLETE',
      source: 'foodus',
    });
  }

  if (restaurant.posIntegration) {
    await saveRestaurantToStore({
      ...restaurant,
      posIntegration: {
        ...restaurant.posIntegration,
        lastSyncAt: nowIso,
      },
    });
  }

  const log = recordFoodusLog({
    restaurantSlug: slug,
    event: `${event} (test)`,
    orderNumber,
    externalOrderId: extId,
    status: 'success',
    direction: 'inbound',
    httpStatus: 200,
    message: `Simulated Foodus ${event} for #${orderNumber}`,
  });

  return NextResponse.json({
    success: true,
    order,
    log,
    logs: getFoodusLogs(slug),
  });
}
