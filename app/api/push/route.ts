import { NextRequest, NextResponse } from 'next/server';
import webpush from 'web-push';
import { z } from 'zod';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  checkGeneralRateLimit,
  getClientIp,
  isStaffOrAdminForSlug,
} from '@/lib/security';
import { getOrdersStore, cleanOrderNum } from '@/lib/orders-store';

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:support@chimer.app';

const isVapidConfigured = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);

if (isVapidConfigured) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
  } catch (err) {
    console.warn('VAPID setup warning:', err);
  }
}

const pushPayloadSchema = z.object({
  subscription: z
    .object({
      endpoint: z.string().url('رابط إشعار غير صالح'),
      keys: z.object({
        p256dh: z.string().min(1),
        auth: z.string().min(1),
      }),
    })
    .optional(),
  restaurantSlug: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-zA-Z0-9-]+$/)
    .optional(),
  orderNumber: z
    .string()
    .trim()
    .min(1)
    .max(8)
    .regex(/^[0-9A-Za-z-]+$/)
    .optional(),
  title: z.string().max(100).optional(),
  body: z.string().max(300).optional(),
  url: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  let requestedOrderNumber: string | undefined;
  let requestedSlug: string | undefined;

  try {
    const ip = getClientIp(req);
    const rl = checkGeneralRateLimit(`push_req:${ip}`, 30, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'تم تجاوز معدل إرسال الإشعارات المسموح' },
        { status: 429, headers: { 'Retry-After': String(rl.resetSeconds) } }
      );
    }

    const rawBody = await req.json();
    const parseResult = pushPayloadSchema.safeParse(rawBody);

    if (!parseResult.success) {
      return NextResponse.json(
        {
          success: false,
          error: parseResult.error.issues[0]?.message || 'بيانات الإشعار غير صالحة',
        },
        { status: 400 }
      );
    }

    const {
      subscription: directSubscription,
      restaurantSlug,
      orderNumber,
      title = 'طلبك جاهز للاستلام',
      body: messageBody = 'تفضل بالتوجه إلى الكاونتر لاستلام وجبتك وهي ساخنة ولذيذة.',
      url,
    } = parseResult.data;

    requestedOrderNumber = orderNumber;
    requestedSlug = restaurantSlug?.toLowerCase().trim();

    if (!requestedSlug || !isStaffOrAdminForSlug(req, requestedSlug)) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بإرسال إشعارات لهذا الفرع' },
        { status: 401 }
      );
    }

    if (!isVapidConfigured) {
      return NextResponse.json(
        {
          success: false,
          skipped: true,
          message: 'Web Push VAPID keys are not configured in environment variables.',
        },
        { status: 200 }
      );
    }

    let targetSubscription = directSubscription;

    // Check in-memory store first (strictly scoped by slug + orderNumber)
    if (!targetSubscription && orderNumber) {
      const memMatch = getOrdersStore().find(
        (o) =>
          (o.restaurantSlug || o.restaurant_slug || '').toLowerCase().trim() === requestedSlug &&
          cleanOrderNum(o.orderNumber) === cleanOrderNum(orderNumber) &&
          o.pushSubscription?.endpoint
      );
      if (memMatch?.pushSubscription) {
        targetSubscription = memMatch.pushSubscription;
      }
    }

    // Fallback to Supabase orders_queue scoped by slug + order_number
    if (!targetSubscription && orderNumber && isSupabaseConfigured() && supabase) {
      const { data, error } = await supabase
        .from('orders_queue')
        .select('push_subscription')
        .eq('restaurant_slug', requestedSlug)
        .eq('order_number', String(orderNumber).trim())
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && data?.push_subscription) {
        targetSubscription = data.push_subscription as typeof directSubscription;
      }
    }

    if (!targetSubscription || !targetSubscription.endpoint) {
      return NextResponse.json(
        {
          success: false,
          message: 'No push subscription found for this order.',
        },
        { status: 200 }
      );
    }

    const payload = JSON.stringify({
      title,
      body: messageBody,
      orderNumber,
      url:
        url ||
        (orderNumber
          ? `/${requestedSlug}/track/${encodeURIComponent(orderNumber)}`
          : `/${requestedSlug}/track`),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      timestamp: Date.now(),
    });

    const pushResult = await webpush.sendNotification(targetSubscription, payload, {
      TTL: 60 * 60,
      urgency: 'high',
    });

    return NextResponse.json({
      success: true,
      statusCode: pushResult.statusCode,
      message: 'Push notification sent successfully',
    });
  } catch (err: unknown) {
    const error = err as { statusCode?: number; message?: string };
    const statusCode = error.statusCode;

    if (statusCode === 410 || statusCode === 404) {
      if (requestedOrderNumber && requestedSlug && isSupabaseConfigured() && supabase) {
        try {
          await supabase
            .from('orders_queue')
            .update({ push_subscription: null })
            .eq('restaurant_slug', requestedSlug)
            .eq('order_number', String(requestedOrderNumber).trim());
        } catch {}
      }

      return NextResponse.json(
        {
          success: true,
          ok: true,
          pruned: true,
          statusCode,
          message: 'Dead push subscription pruned cleanly',
        },
        { status: 200 }
      );
    }

    console.warn('Web Push delivery warning:', error);

    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Failed to send web push notification',
        statusCode: error.statusCode,
      },
      { status: 200 }
    );
  }
}
