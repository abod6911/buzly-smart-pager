export type OrderStatus = 'preparing' | 'ready' | 'completed' | 'cancelled' | 'archived';

export type ChimeSoundTheme = 'hospitality' | 'coffee-zen' | 'fast-casual' | 'buzzer-retro';

export interface PushSubscriptionData {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface OrderFeedback {
  rating: number; // 1 to 5
  tags?: string[];
  notes?: string;
  submittedAt: string;
}

export interface FoodusPosConfig {
  enabled: boolean;
  branchId?: string;
  apiKey: string;
  webhookSecret: string;
  callbackUrl?: string;
  autoReadyOnKitchenDone?: boolean;
  defaultEstimatedMinutes?: number;
  lastSyncAt?: string;
}

export interface FoodusWebhookLogEntry {
  id: string;
  restaurantSlug: string;
  event: string;
  orderNumber?: string;
  externalOrderId?: string;
  status: 'success' | 'error' | 'ignored';
  direction: 'inbound' | 'outbound';
  httpStatus: number;
  message: string;
  receivedAt: string;
}

export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  logoUrl?: string;
  themeColor: string;
  staffPin?: string;
  whatsappFallbackEnabled: boolean;
  chimeTheme?: ChimeSoundTheme;
  voiceAnnounceEnabled?: boolean;
  createdAt: string;
  isPaused?: boolean;
  notes?: string;
  posIntegration?: FoodusPosConfig;
  posEnabled?: boolean;
}

export interface Order {
  id: string;
  orderNumber: string;
  restaurantSlug: string;
  restaurant_slug?: string;
  restaurantId?: string;
  restaurant_id?: string;
  externalOrderId?: string;
  source?: 'manual' | 'foodus';
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  status: OrderStatus;
  estimatedMinutes: number; // mapped from DB estimated_mins
  pushSubscription?: PushSubscriptionData | null; // mapped from DB push_subscription
  rePingCount: number; // mapped from DB ping_count
  createdAt: string; // ISO string
  created_at?: string; // ISO string
  readyAt?: string; // ISO string
  completedAt?: string; // ISO string
  lastPingAt?: string; // ISO string
  feedback?: OrderFeedback;
}

export interface DayArchiveSummary {
  date: string; // YYYY-MM-DD
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  avgPrepMinutes: number | null;
  orders: Order[];
}

export type QueueEventType =
  | 'ORDER_ADDED'
  | 'ORDER_UPDATED'
  | 'ORDER_READY'
  | 'ORDER_REPING'
  | 'ORDER_COMPLETED'
  | 'ORDER_CANCELLED'
  | 'ORDER_FEEDBACK'
  | 'QUEUE_SYNC'
  | 'QUEUE_RESET'
  | 'PUSH_REGISTERED'
  | 'RESTAURANT_CREATED'
  | 'RESTAURANT_UPDATED'
  | 'RESTAURANT_DELETED';

export interface QueueRealtimeEvent {
  type: QueueEventType;
  restaurantSlug?: string;
  orderId?: string;
  orderNumber?: string;
  order?: Order;
  orders?: Order[];
  restaurant?: Restaurant;
  feedback?: OrderFeedback;
  timestamp: number;
  sourceTabId?: string;
}
