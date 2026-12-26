import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getAllRestaurantsFromStore,
  getRestaurantFromStore,
  saveRestaurantToStore,
  deleteRestaurantFromStore,
  sanitizeRestaurantForPublic,
} from '@/lib/restaurantStore';
import {
  isSuperAdminRequest,
  isStaffOrAdminForSlug,
  checkGeneralRateLimit,
  getClientIp,
} from '@/lib/security';
import { generateFoodusApiKey, generateFoodusWebhookSecret } from '@/lib/foodus-adapter';
import { Restaurant } from '@/types/queue';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const posIntegrationSchema = z.object({
  enabled: z.boolean(),
  branchId: z.string().trim().max(80).optional(),
  apiKey: z.string().trim().max(120).optional(),
  webhookSecret: z.string().trim().max(120).optional(),
  callbackUrl: z.string().trim().max(300).optional(),
  autoReadyOnKitchenDone: z.boolean().optional(),
  defaultEstimatedMinutes: z.number().int().min(1).max(180).optional(),
  regenerateKeys: z.boolean().optional(),
  lastSyncAt: z.string().optional(),
});

const restaurantPayloadSchema = z.object({
  id: z.string().max(100).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-zA-Z0-9-]+$/, 'معرف المتجر يجب أن يحتوي على أحرف إنجليزية وأرقام وشرطات فقط'),
  name: z.string().trim().min(1).max(120),
  logoUrl: z.string().max(2_000_000).optional(),
  themeColor: z.string().trim().max(30).optional(),
  staffPin: z
    .string()
    .trim()
    .regex(/^[0-9]{4,10}$/, 'رمز الكاشير يجب أن يكون من 4 إلى 10 أرقام')
    .optional(),
  whatsappFallbackEnabled: z.boolean().optional(),
  chimeTheme: z.enum(['hospitality', 'coffee-zen', 'fast-casual', 'buzzer-retro']).optional(),
  voiceAnnounceEnabled: z.boolean().optional(),
  createdAt: z.string().optional(),
  isPaused: z.boolean().optional(),
  notes: z.string().max(500).optional(),
  posIntegration: posIntegrationSchema.optional(),
});

export async function GET(req: NextRequest) {
  const store = await getAllRestaurantsFromStore();
  const owner = isSuperAdminRequest(req);

  const sanitizedStore: Record<string, Restaurant | ReturnType<typeof sanitizeRestaurantForPublic>> = {};
  for (const [slug, rest] of Object.entries(store)) {
    sanitizedStore[slug] = owner ? rest : sanitizeRestaurantForPublic(rest);
  }

  return NextResponse.json(
    {
      success: true,
      restaurants: sanitizedStore,
      count: Object.keys(sanitizedStore).length,
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      },
    }
  );
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkGeneralRateLimit(`restaurants_post:${ip}`, 60, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'تم تجاوز معدل الطلبات المسموح' },
        { status: 429, headers: { 'Retry-After': String(rl.resetSeconds) } }
      );
    }

    const body = (await req.json()) as Record<string, any>;
    const { restaurant, action } = body;
    const owner = isSuperAdminRequest(req);

    if (action === 'DELETE' && body.slug) {
      if (!owner) {
        return NextResponse.json(
          { success: false, error: 'غير مصرح — يتطلب صلاحية المالك' },
          { status: 401 }
        );
      }
      const ok = await deleteRestaurantFromStore(String(body.slug));
      return NextResponse.json({ success: ok });
    }

    const parsed = restaurantPayloadSchema.safeParse(restaurant);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || 'بيانات المتجر غير صالحة',
        },
        { status: 400 }
      );
    }

    const cleanSlug = parsed.data.slug.toLowerCase().trim();
    const existing = await getRestaurantFromStore(cleanSlug);

    // Creating a NEW restaurant strictly requires super admin
    if (!existing && !owner) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بإنشاء متجر جديد — يتطلب صلاحية المالك' },
        { status: 401 }
      );
    }

    // Updating an existing restaurant requires super admin OR staff cookie for that exact slug
    if (existing && !isStaffOrAdminForSlug(req, cleanSlug)) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بتعديل هذا الفرع' },
        { status: 401 }
      );
    }

    // Safely merge/generate Foodus POS integration keys
    let nextPos = existing?.posIntegration;
    if (parsed.data.posIntegration) {
      const incoming = parsed.data.posIntegration;
      const shouldRegenerate = Boolean(incoming.regenerateKeys);
      nextPos = {
        enabled: incoming.enabled,
        branchId: incoming.branchId ?? existing?.posIntegration?.branchId,
        callbackUrl: incoming.callbackUrl ?? existing?.posIntegration?.callbackUrl,
        autoReadyOnKitchenDone:
          incoming.autoReadyOnKitchenDone ?? existing?.posIntegration?.autoReadyOnKitchenDone ?? true,
        defaultEstimatedMinutes:
          incoming.defaultEstimatedMinutes ?? existing?.posIntegration?.defaultEstimatedMinutes ?? 10,
        lastSyncAt: incoming.lastSyncAt ?? existing?.posIntegration?.lastSyncAt,
        apiKey: shouldRegenerate
          ? generateFoodusApiKey()
          : incoming.apiKey?.trim() || existing?.posIntegration?.apiKey || generateFoodusApiKey(),
        webhookSecret: shouldRegenerate
          ? generateFoodusWebhookSecret()
          : incoming.webhookSecret?.trim() ||
            existing?.posIntegration?.webhookSecret ||
            generateFoodusWebhookSecret(),
      };
    }

    const toSave: Restaurant = {
      id: parsed.data.id || existing?.id || `res_${cleanSlug}`,
      slug: cleanSlug,
      name: parsed.data.name,
      logoUrl: parsed.data.logoUrl ?? existing?.logoUrl ?? '/logo.png',
      themeColor: parsed.data.themeColor || existing?.themeColor || '#10B981',
      staffPin: parsed.data.staffPin || existing?.staffPin || '1234',
      whatsappFallbackEnabled:
        parsed.data.whatsappFallbackEnabled ?? existing?.whatsappFallbackEnabled ?? true,
      chimeTheme: parsed.data.chimeTheme || existing?.chimeTheme || 'hospitality',
      voiceAnnounceEnabled:
        parsed.data.voiceAnnounceEnabled ?? existing?.voiceAnnounceEnabled ?? true,
      createdAt: parsed.data.createdAt || existing?.createdAt || new Date().toISOString(),
      isPaused: parsed.data.isPaused ?? existing?.isPaused ?? false,
      notes: parsed.data.notes ?? existing?.notes,
      posIntegration: nextPos,
    };

    const saved = await saveRestaurantToStore(toSave);
    return NextResponse.json({
      success: true,
      restaurant: owner ? saved : sanitizeRestaurantForPublic(saved),
      ...(nextPos && isStaffOrAdminForSlug(req, cleanSlug) ? { posIntegration: nextPos } : {}),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
