# دليل ربط نظام Foodus POS / KDS مع Chimer Smart Pager

تم تجهيز المنصة بالكامل لاستقبال وإرسال حالات الطلبات لحظياً مع نظام المطبخ والكاشير **Foodus** عبر Webhooks و REST API قياسية ومؤمّنة.

---

## 1. إعداد الربط من لوحة تحكم الفرع
1. افتح لوحة إدارة المتجر: `/{slug}/admin` (مثال: `/demo-cafe/admin`).
2. انتقل إلى تبويب **ربط Foodus POS**.
3. فعّل خيار **تفعيل الربط مع Foodus**.
4. انسخ:
   - **رابط الـ Webhook**: `https://YOUR_DOMAIN/api/integrations/foodus/webhook`
   - **مفتاح الـ API (`X-Foodus-Api-Key`)**
   - **مفتاح التوقيع (`Webhook Secret`)** — اختياري للتحقق من توقيع HMAC-SHA256.
5. (اختياري) أدخل **Branch ID** الخاص بالفرع في Foodus، ورابط **Callback URL** إذا أردت أن يبلغ الموقع نظام Foodus عند استلام العميل للطلب.

---

## 2. المصادقة (Authentication)
يدعم الـ Webhook طريقتين (تكفي إحداهما):
- **Header API Key:**
  - `X-Foodus-Api-Key: chm_fd_...`
  - أو `Authorization: Bearer chm_fd_...`
- **HMAC-SHA256 Signature (مستحسن للإنتاج):**
  - `X-Foodus-Signature: sha256=<HMAC_HEX_OF_RAW_BODY>`

---

## 3. استقبال الطلبات وتحديثاتها (`POST /api/integrations/foodus/webhook`)

### أ) طلب جديد / قيد التحضير (`order.created`)
```json
{
  "event": "order.created",
  "order_number": "105",
  "external_order_id": "FD-99881",
  "branch_id": "BR-01",
  "customer_name": "أحمد",
  "customer_phone": "0501234567",
  "estimated_minutes": 10,
  "items": [
    { "name": "برجر كلاسيك", "quantity": 2 },
    { "name": "بطاطس", "quantity": 1 }
  ],
  "notes": "بدون بصل"
}
```

### الرد (Response) — يحتوي رابط تتبع جاهز لطباعة QR على الفاتورة:
```json
{
  "success": true,
  "action": "ADD",
  "event": "order.created",
  "order": { "id": "...", "orderNumber": "105", "status": "preparing", "source": "foodus" },
  "trackingUrl": "https://YOUR_DOMAIN/demo-cafe/track/105",
  "qrUrl": "https://YOUR_DOMAIN/demo-cafe/track/105?source=foodus",
  "serverTime": "2026-12-20T18:00:00.000Z"
}
```

### ب) جاهز للاستلام (`order.ready` / `kitchen.ready` / `kds.done`)
يرن هاتف العميل + تظهر شاشة التلفاز + يُرسل إشعار Web Push تلقائياً:
```json
{
  "event": "order.ready",
  "order_number": "105",
  "external_order_id": "FD-99881"
}
```

### ج) إعادة نداء / تم التسليم / إلغاء
- إعادة نداء: `"event": "order.reping"` (أو `"order.recall"`)
- تم التسليم: `"event": "order.completed"` (أو `"order.picked_up"`)
- إلغاء: `"event": "order.cancelled"` (أو `"order.voided"`)

> **ملاحظة:** يدعم الـ Adapter الأسماء المسطّحة أو المتداخلة داخل `data` أو `order`، ويقبل أي اسم شائع لرقم الطلب (`order_number`, `orderNumber`, `display_number`, `ticket_number`, `receipt_no`, `reference`, `number`).

---

## 4. المزامنة الدفعية وقراءة الطلبات
- **قراءة الطلبات النشطة:** `GET /api/integrations/foodus/orders` مع `X-Foodus-Api-Key`
- **مزامنة مجموعة طلبات (حتى 100 طلب):** `POST /api/integrations/foodus/sync` مع `{ "orders": [...] }`
- **فحص صحة الاتصال:** `GET /api/integrations/foodus/webhook`

---

## 5. اختبار الربط بنقرة واحدة
من داخل لوحة **ربط Foodus POS** في `/{slug}/admin` يمكنك الضغط على أزرار المحاكاة الحية:
1. إرسال طلب تجريبي (`order.created`)
2. إعلان الجاهزية (`order.ready`)
3. تسليم الطلب (`order.completed`)

وستظهر كل عملية فوراً في سجل الـ Webhooks وفي شاشة الكاشير والتلفاز والجوال.
