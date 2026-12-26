import { NextRequest, NextResponse } from 'next/server';
import {
  getRestaurantFromStore,
  sanitizeRestaurantForPublic,
  sanitizeRestaurantForStaff,
} from '@/lib/restaurantStore';
import { isSuperAdminRequest, isStaffOrAdminForSlug } from '@/lib/security';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
};

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug: rawSlug } = await params;
  const slug = (rawSlug || '').toLowerCase().trim();

  if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
    return NextResponse.json(
      { success: false, error: 'معرف المتجر غير صالح', restaurant: null },
      { status: 400, headers: NO_CACHE }
    );
  }

  const restaurant = await getRestaurantFromStore(slug);
  if (!restaurant) {
    return NextResponse.json(
      { success: false, error: 'المتجر غير مسجل', restaurant: null },
      { status: 404, headers: NO_CACHE }
    );
  }

  const isOwner = isSuperAdminRequest(req);
  const isStaff = !isOwner && isStaffOrAdminForSlug(req, slug);

  const safeRestaurant = isOwner
    ? restaurant
    : isStaff
    ? sanitizeRestaurantForStaff(restaurant)
    : sanitizeRestaurantForPublic(restaurant);

  return NextResponse.json(
    { success: true, restaurant: safeRestaurant },
    { headers: NO_CACHE }
  );
}
