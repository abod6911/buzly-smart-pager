import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkPinLockout,
  recordPinFailure,
  recordPinSuccess,
  createStaffToken,
  STAFF_COOKIE_NAME,
  TOKEN_EXPIRY_SECONDS,
  getClientIp,
  timingSafeCompare,
} from '@/lib/security';
import { getRestaurantFromStore } from '@/lib/restaurantStore';

const verifyPinSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/, 'معرف المطعم غير صالح'),
  pin: z
    .string()
    .trim()
    .min(4)
    .max(10)
    .regex(/^[0-9]+$/, 'الرمز يجب أن يحتوي على أرقام فقط'),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parseResult = verifyPinSchema.safeParse(body);

    if (!parseResult.success) {
      return NextResponse.json(
        {
          success: false,
          error: parseResult.error.issues[0]?.message || 'بيانات غير صالحة',
        },
        { status: 400 }
      );
    }

    const { slug, pin } = parseResult.data;
    const cleanSlug = slug.toLowerCase().trim();
    const clientIp = getClientIp(req);
    const rateLimitKey = `${clientIp}:${cleanSlug}`;

    // 1. Check Anti-Brute-Force Lockout
    const lockoutStatus = checkPinLockout(rateLimitKey);
    if (!lockoutStatus.allowed) {
      return NextResponse.json(
        {
          success: false,
          locked: true,
          retryAfterSeconds: lockoutStatus.retryAfterSeconds,
          error: `تم حظر المحاولات مؤقتاً بسبب تكرار الأخطاء. يرجى الانتظار ${Math.ceil(
            (lockoutStatus.retryAfterSeconds || 900) / 60
          )} دقيقة.`,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(lockoutStatus.retryAfterSeconds || 900),
          },
        }
      );
    }

    // 2. Lookup restaurant in Supabase / Server Store (NEVER fail-open to '1234')
    const restaurant = await getRestaurantFromStore(cleanSlug);
    if (!restaurant) {
      return NextResponse.json(
        {
          success: false,
          error: 'المتجر غير موجود أو غير مفعل',
        },
        { status: 404 }
      );
    }

    const expectedPin = String(restaurant.staffPin || '').trim();
    if (!expectedPin) {
      return NextResponse.json(
        {
          success: false,
          error: 'لم يتم إعداد رمز دخول لهذا المتجر بعد',
        },
        { status: 403 }
      );
    }

    // 3. Constant-time PIN comparison
    const isValid = timingSafeCompare(pin, expectedPin);

    if (!isValid) {
      const failureResult = recordPinFailure(rateLimitKey);
      if (failureResult.locked) {
        return NextResponse.json(
          {
            success: false,
            locked: true,
            retryAfterSeconds: failureResult.retryAfterSeconds,
            error: 'تم تجاوز الحد الأقصى للمحاولات (5 محاولات). تم قفل الدخول لمدة 15 دقيقة.',
          },
          {
            status: 429,
            headers: {
              'Retry-After': String(failureResult.retryAfterSeconds || 900),
            },
          }
        );
      }

      return NextResponse.json(
        {
          success: false,
          remainingAttempts: failureResult.remainingAttempts,
          error: `رمز المرور غير صحيح. يتبقى لديك ${failureResult.remainingAttempts} محاولات.`,
        },
        { status: 401 }
      );
    }

    // 4. Success: Clear failure log and issue 12-Hour signed HttpOnly token
    recordPinSuccess(rateLimitKey);
    const token = createStaffToken(cleanSlug);

    const response = NextResponse.json(
      {
        success: true,
        message: 'تم التحقق من هوية الكاشير بنجاح',
        slug: cleanSlug,
      },
      { status: 200 }
    );

    response.cookies.set({
      name: STAFF_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: TOKEN_EXPIRY_SECONDS,
    });

    return response;
  } catch (err) {
    console.error('Verify PIN error:', err);
    return NextResponse.json(
      { success: false, error: 'حدث خطأ في الخادم أثناء التحقق' },
      { status: 500 }
    );
  }
}
