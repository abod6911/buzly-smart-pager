import assert from 'node:assert';
import crypto from 'node:crypto';

const BASE_URL = process.env.TEST_URL || process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SLUG = 'demo-cafe';

let passed = 0;
let total = 0;

function check(name, fn) {
  total++;
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}:`, err.message);
  }
}

async function runFoodusTests() {
  console.log('='.repeat(70));
  console.log('RUNNING FOODUS POS / KDS INTEGRATION VERIFICATION SUITE');
  console.log(`Target Server: ${BASE_URL}`);
  console.log('='.repeat(70));

  // 1. Login as staff for demo-cafe to enable Foodus integration
  const loginRes = await fetch(`${BASE_URL}/api/auth/verify-pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: SLUG, pin: '1234' }),
  });
  const setCookie = loginRes.headers.get('set-cookie') || '';
  const match = setCookie.match(/chimer_staff_token=([^;]+)/);
  const staffCookie = match ? `chimer_staff_token=${match[1]}` : '';
  check('Staff authenticated for demo-cafe', () => {
    assert.strictEqual(loginRes.status, 200);
    assert(Boolean(staffCookie));
  });

  // 2. Enable Foodus POS integration and receive generated keys
  const cfgRes = await fetch(`${BASE_URL}/api/restaurants`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({
      restaurant: {
        slug: SLUG,
        name: 'ديمو كافيه | Demo Cafe',
        posIntegration: {
          enabled: true,
          branchId: 'FD-BR-01',
          defaultEstimatedMinutes: 9,
        },
      },
    }),
  });
  const cfgData = await cfgRes.json();
  const apiKey = cfgData?.posIntegration?.apiKey;
  const webhookSecret = cfgData?.posIntegration?.webhookSecret;
  check('Foodus POS enabled and API key + HMAC secret generated', () => {
    assert.strictEqual(cfgRes.status, 200);
    assert(typeof apiKey === 'string' && apiKey.startsWith('chm_fd_'), 'API key generated');
    assert(typeof webhookSecret === 'string' && webhookSecret.startsWith('whsec_'), 'Webhook secret generated');
  });

  // 3. Health check GET with valid API key
  const healthRes = await fetch(`${BASE_URL}/api/integrations/foodus/webhook`, {
    headers: { 'X-Foodus-Api-Key': apiKey },
  });
  const healthData = await healthRes.json();
  check('GET /api/integrations/foodus/webhook verifies Foodus API key', () => {
    assert.strictEqual(healthRes.status, 200);
    assert.strictEqual(healthData.ok, true);
    assert.strictEqual(healthData.provider, 'foodus');
    assert.strictEqual(healthData.restaurant?.slug, SLUG);
  });

  // 4. Reject unauthorized webhook POST
  const unauthRes = await fetch(`${BASE_URL}/api/integrations/foodus/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'order.created', order_number: 'F99', slug: SLUG }),
  });
  check('Unauthorized Foodus webhook rejected with HTTP 401', () => {
    assert.strictEqual(unauthRes.status, 401);
  });

  // 5. Send order.created with X-Foodus-Api-Key
  const orderNum = `F${Math.floor(10 + Math.random() * 89)}`;
  const createRes = await fetch(`${BASE_URL}/api/integrations/foodus/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Foodus-Api-Key': apiKey,
    },
    body: JSON.stringify({
      event: 'order.created',
      order_number: orderNum,
      external_order_id: `foodus-${orderNum}`,
      branch_id: 'FD-BR-01',
      customer_name: 'Foodus Guest',
      items: [{ name: 'Classic Burger', quantity: 2 }],
      estimated_minutes: 7,
    }),
  });
  const createData = await createRes.json();
  check(`order.created webhook accepted for #${orderNum} and returns trackingUrl`, () => {
    assert.strictEqual(createRes.status, 200);
    assert.strictEqual(createData.success, true);
    assert.strictEqual(createData.order?.source, 'foodus');
    assert.strictEqual(createData.order?.status, 'preparing');
    assert(String(createData.trackingUrl).includes(`/${SLUG}/track/${orderNum}`));
  });

  // 6. Send order.ready signed with HMAC-SHA256 and measure SSE push latency
  const sseController = new AbortController();
  const sseRes = await fetch(
    `${BASE_URL}/api/orders/stream?slug=${SLUG}&orderNumber=${orderNum}`,
    { signal: sseController.signal, headers: { Accept: 'text/event-stream' } }
  );
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  await reader.read(); // welcome packet

  let readyArrivedAt = 0;
  let readyEventType = '';
  const waitReady = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value);
      if (chunk.includes('ORDER_READY')) {
        readyArrivedAt = performance.now();
        readyEventType = 'ORDER_READY';
        break;
      }
    }
  })();

  await new Promise((r) => setTimeout(r, 60));

  const readyBody = JSON.stringify({
    event: 'order.ready',
    order_number: orderNum,
    external_order_id: `foodus-${orderNum}`,
    slug: SLUG,
  });
  const hmac = crypto.createHmac('sha256', webhookSecret).update(readyBody, 'utf8').digest('hex');

  const sentAt = performance.now();
  const readyRes = await fetch(`${BASE_URL}/api/integrations/foodus/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Foodus-Signature': `sha256=${hmac}`,
    },
    body: readyBody,
  });
  const readyData = await readyRes.json();

  await Promise.race([
    waitReady,
    new Promise((_, rej) => setTimeout(() => rej(new Error('SSE timeout')), 3000)),
  ]);
  sseController.abort();

  const latency = Math.round(readyArrivedAt - sentAt);
  console.log(`  --> Foodus HMAC Ready -> Customer SSE Latency: ${latency}ms`);
  check('HMAC-signed order.ready updates order and triggers SSE < 150ms', () => {
    assert.strictEqual(readyRes.status, 200);
    assert.strictEqual(readyData.order?.status, 'ready');
    assert.strictEqual(readyEventType, 'ORDER_READY');
    assert(latency <= 150, `Latency was ${latency}ms`);
  });

  // 7. GET active orders & POST batch sync
  const ordersRes = await fetch(`${BASE_URL}/api/integrations/foodus/orders`, {
    headers: { 'X-Foodus-Api-Key': apiKey },
  });
  const ordersData = await ordersRes.json();
  check('GET /api/integrations/foodus/orders returns active Foodus order', () => {
    assert.strictEqual(ordersRes.status, 200);
    assert(ordersData.orders.some((o) => o.orderNumber === orderNum));
  });

  const syncRes = await fetch(`${BASE_URL}/api/integrations/foodus/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Foodus-Api-Key': apiKey },
    body: JSON.stringify({
      orders: [
        { order_number: 'FB1', status: 'preparing', external_order_id: 'foodus-b1' },
        { order_number: 'FB2', status: 'ready', external_order_id: 'foodus-b2' },
      ],
    }),
  });
  const syncData = await syncRes.json();
  check('POST /api/integrations/foodus/sync batch-syncs orders', () => {
    assert.strictEqual(syncRes.status, 200);
    assert.strictEqual(syncData.syncedCount, 2);
  });

  // 8. Complete order & cancel batch orders
  const completeRes = await fetch(`${BASE_URL}/api/integrations/foodus/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Foodus-Api-Key': apiKey },
    body: JSON.stringify({ event: 'order.completed', order_number: orderNum }),
  });
  const completeData = await completeRes.json();
  check('order.completed transitions order cleanly', () => {
    assert.strictEqual(completeRes.status, 200);
    assert.strictEqual(completeData.order?.status, 'completed');
  });

  await fetch(`${BASE_URL}/api/integrations/foodus/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Foodus-Api-Key': apiKey },
    body: JSON.stringify({
      orders: [
        { order_number: 'FB1', status: 'cancelled' },
        { order_number: 'FB2', status: 'cancelled' },
      ],
    }),
  });

  // 9. Verify logs endpoint
  const logsRes = await fetch(`${BASE_URL}/api/integrations/foodus/logs?slug=${SLUG}`, {
    headers: { Cookie: staffCookie },
  });
  const logsData = await logsRes.json();
  check('GET /api/integrations/foodus/logs returns recorded events', () => {
    assert.strictEqual(logsRes.status, 200);
    assert(Array.isArray(logsData.logs) && logsData.logs.length >= 3);
  });

  console.log('\n' + '='.repeat(70));
  console.log(`FOODUS INTEGRATION SUMMARY: ${passed}/${total} Passed (${Math.round((passed / total) * 100)}%)`);
  console.log('='.repeat(70));

  if (passed !== total) {
    process.exit(1);
  }
}

runFoodusTests().catch((err) => {
  console.error('Fatal Foodus test error:', err);
  process.exit(1);
});
