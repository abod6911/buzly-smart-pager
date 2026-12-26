import { Restaurant } from '@/types/queue';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

declare global {
  // eslint-disable-next-line no-var
  var __chimer_restaurants_store: Record<string, Restaurant> | undefined;
}

export const SEED_RESTAURANTS: Record<string, Restaurant> = {
  'demo-cafe': {
    id: 'res_demo-cafe',
    slug: 'demo-cafe',
    name: 'ديمو كافيه | Demo Cafe',
    logoUrl: '/logo.png',
    themeColor: '#10B981',
    staffPin: '1234',
    whatsappFallbackEnabled: true,
    chimeTheme: 'hospitality',
    voiceAnnounceEnabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    isPaused: false,
  },
};

function mapDbRowToRestaurant(data: Record<string, any>): Restaurant {
  const pos =
    data.pos_integration && typeof data.pos_integration === 'object'
      ? data.pos_integration
      : undefined;

  return {
    id: data.id || `res_${data.slug}`,
    slug: String(data.slug).toLowerCase().trim(),
    name: data.name || data.slug,
    logoUrl: data.logo_url || '/logo.png',
    themeColor: data.theme_color || '#10B981',
    staffPin: data.staff_pin || '1234',
    whatsappFallbackEnabled: data.whatsapp_fallback_enabled ?? true,
    chimeTheme: data.chime_theme || 'hospitality',
    voiceAnnounceEnabled: data.voice_announce_enabled ?? true,
    createdAt: data.created_at || new Date().toISOString(),
    isPaused: data.is_paused ?? false,
    notes: data.notes || '',
    posIntegration: pos,
    posEnabled: Boolean(pos?.enabled),
  };
}

export function sanitizeRestaurantForPublic(
  rest: Restaurant
): Omit<Restaurant, 'staffPin' | 'posIntegration'> & { posEnabled: boolean } {
  const { staffPin: _pin, posIntegration, ...publicFields } = rest;
  return {
    ...publicFields,
    posEnabled: Boolean(posIntegration?.enabled ?? rest.posEnabled),
  };
}

export function sanitizeRestaurantForStaff(
  rest: Restaurant
): Omit<Restaurant, 'staffPin'> & { posEnabled: boolean } {
  const { staffPin: _pin, ...staffFields } = rest;
  return {
    ...staffFields,
    posEnabled: Boolean(staffFields.posIntegration?.enabled ?? rest.posEnabled),
  };
}

export function getRestaurantsStore(): Record<string, Restaurant> {
  if (!globalThis.__chimer_restaurants_store || typeof globalThis.__chimer_restaurants_store !== 'object') {
    globalThis.__chimer_restaurants_store = { ...SEED_RESTAURANTS };
  }
  return globalThis.__chimer_restaurants_store;
}

export async function getAllRestaurantsFromStore(): Promise<Record<string, Restaurant>> {
  const store = getRestaurantsStore();

  if (isSupabaseConfigured() && supabase) {
    try {
      const { data, error } = await supabase.from('restaurants').select('*');
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          if (!row?.slug) continue;
          const mapped = mapDbRowToRestaurant(row);
          const existing = store[mapped.slug];
          store[mapped.slug] = {
            ...existing,
            ...mapped,
            posIntegration: mapped.posIntegration || existing?.posIntegration,
            posEnabled: Boolean(mapped.posIntegration?.enabled ?? existing?.posIntegration?.enabled),
          };
        }
      }
    } catch (err) {
      console.warn('Supabase getAllRestaurants error:', err);
    }
  }

  return store;
}

export async function getRestaurantFromStore(slug: string): Promise<Restaurant | null> {
  if (!slug) return null;
  const cleanSlug = slug.toLowerCase().trim();
  const store = getRestaurantsStore();

  if (isSupabaseConfigured() && supabase) {
    try {
      const { data, error } = await supabase
        .from('restaurants')
        .select('*')
        .eq('slug', cleanSlug)
        .maybeSingle();

      if (!error && data) {
        const mapped = mapDbRowToRestaurant(data);
        const existing = store[cleanSlug];
        const merged: Restaurant = {
          ...existing,
          ...mapped,
          posIntegration: mapped.posIntegration || existing?.posIntegration,
          posEnabled: Boolean(mapped.posIntegration?.enabled ?? existing?.posIntegration?.enabled),
        };
        store[cleanSlug] = merged;
        return merged;
      }
    } catch (err) {
      console.warn('Supabase getRestaurant error:', err);
    }
  }

  return store[cleanSlug] || null;
}

export async function findRestaurantByFoodusKey(apiKey: string): Promise<Restaurant | null> {
  if (!apiKey || !apiKey.trim()) return null;
  const trimmed = apiKey.trim();
  const all = await getAllRestaurantsFromStore();
  for (const rest of Object.values(all)) {
    if (rest.posIntegration?.apiKey && rest.posIntegration.apiKey === trimmed) {
      return rest;
    }
  }
  return null;
}

export async function findRestaurantByFoodusBranchId(branchId: string): Promise<Restaurant | null> {
  if (!branchId || !branchId.trim()) return null;
  const target = branchId.trim().toLowerCase();
  const all = await getAllRestaurantsFromStore();
  for (const rest of Object.values(all)) {
    if (
      rest.posIntegration?.branchId &&
      rest.posIntegration.branchId.trim().toLowerCase() === target
    ) {
      return rest;
    }
  }
  return null;
}

export async function saveRestaurantToStore(restaurant: Restaurant): Promise<Restaurant> {
  const cleanSlug = restaurant.slug.toLowerCase().trim();
  const store = getRestaurantsStore();
  const existing = store[cleanSlug];

  const cleanRest: Restaurant = {
    ...(existing || {}),
    ...restaurant,
    slug: cleanSlug,
    staffPin: restaurant.staffPin || existing?.staffPin || '1234',
    posIntegration: restaurant.posIntegration ?? existing?.posIntegration,
    posEnabled: Boolean((restaurant.posIntegration ?? existing?.posIntegration)?.enabled),
    createdAt: restaurant.createdAt || existing?.createdAt || new Date().toISOString(),
  };

  store[cleanSlug] = cleanRest;

  if (isSupabaseConfigured() && supabase) {
    const basePayload = {
      slug: cleanSlug,
      name: cleanRest.name,
      logo_url: cleanRest.logoUrl || null,
      theme_color: cleanRest.themeColor,
      staff_pin: cleanRest.staffPin,
      whatsapp_fallback_enabled: cleanRest.whatsappFallbackEnabled,
      created_at: cleanRest.createdAt,
    };

    const extendedPayload = {
      ...basePayload,
      chime_theme: cleanRest.chimeTheme || 'hospitality',
      voice_announce_enabled: cleanRest.voiceAnnounceEnabled ?? true,
      is_paused: Boolean(cleanRest.isPaused),
      notes: cleanRest.notes || null,
      pos_integration: cleanRest.posIntegration || null,
    };

    try {
      const { error } = await supabase
        .from('restaurants')
        .upsert(extendedPayload, { onConflict: 'slug' });

      if (error) {
        // Graceful fallback if extended columns migration hasn't been executed yet
        const { error: fallbackError } = await supabase
          .from('restaurants')
          .upsert(basePayload, { onConflict: 'slug' });
        if (fallbackError) {
          console.warn('Supabase saveRestaurant fallback error:', fallbackError.message);
        }
      }
    } catch (err) {
      console.warn('Supabase saveRestaurant error:', err);
    }
  }

  return cleanRest;
}

export async function deleteRestaurantFromStore(slug: string): Promise<boolean> {
  const cleanSlug = slug.toLowerCase().trim();
  const store = getRestaurantsStore();
  if (cleanSlug === 'demo-cafe') {
    return false;
  }
  delete store[cleanSlug];

  if (isSupabaseConfigured() && supabase) {
    try {
      const { error } = await supabase.from('restaurants').delete().eq('slug', cleanSlug);
      if (error) {
        console.warn('Supabase deleteRestaurant error:', error.message);
      }
    } catch (err) {
      console.warn('Supabase deleteRestaurant error:', err);
    }
  }

  return true;
}
