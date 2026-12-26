import { NextRequest, NextResponse } from 'next/server';
import {
  findRestaurantByFoodusKey,
  getRestaurantFromStore,
} from '@/lib/restaurantStore';
import { getActiveOrdersForSlug } from '@/lib/orders-store';
import { isStaffOrAdminForSlug, checkGeneralRateLimit, getClientIp } from '@/lib/security';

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

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkGeneralRateLimit(`foodus_orders:${ip}`, 300, 60);
  if (!rl.allowed) {
    return NextResponse.json(
      { success: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.resetSeconds) } }
    );
  }

  const { searchParams } = new URL(req.url);
  const slugParam = searchParams.get('slug')?.toLowerCase().trim();
  const apiKey = extractApiKey(req);

  let restaurant = apiKey ? await findRestaurantByFoodusKey(apiKey) : null;
  if (!restaurant && slugParam && isStaffOrAdminForSlug(req, slugParam)) {
    restaurant = await getRestaurantFromStore(slugParam);
  }

  if (!restaurant) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: provide a valid X-Foodus-Api-Key or staff session' },
      { status: 401 }
    );
  }

  const proto = req.headers.get('x-forwarded-proto') || 'https';
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
  const baseUrl = host.includes('localhost') || host.includes('127.0.0.1') ? `http://${host}` : `${proto}://${host}`;

  const orders = await getActiveOrdersForSlug(restaurant.slug);
  const enriched = orders.map((order) => ({
    ...order,
    trackingUrl: `${baseUrl}/${restaurant!.slug}/track/${encodeURIComponent(order.orderNumber)}`,
  }));

  return NextResponse.json({
    success: true,
    restaurantSlug: restaurant.slug,
    count: enriched.length,
    orders: enriched,
    serverTime: new Date().toISOString(),
  });
}
