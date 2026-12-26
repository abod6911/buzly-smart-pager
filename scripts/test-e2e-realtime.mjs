// Automated Real-World End-to-End Verification Test
// Tests Auth protection, API endpoints, SSE stream connection, and real-time latency (<150ms)

const BASE_URL = process.env.TEST_URL || process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

let passedTests = 0;
let totalTests = 0;

function assert(condition, message) {
  totalTests++;
  if (condition) {
    console.log(`  [PASS] ${message}`);
    passedTests++;
  } else {
    console.error(`  [FAIL] ${message}`);
    process.exitCode = 1;
  }
}

async function runTestSuite() {
  console.log('='.repeat(70));
  console.log('STARTING CHIMER FULL-SYSTEM REALTIME VERIFICATION SUITE');
  console.log(`Target Server: ${BASE_URL}`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log('='.repeat(70));

  // 1. UI Page HTTP Status Check
  console.log('\n--- 1. Testing UI Routes (200 OK) ---');
  for (const path of [
    '/',
    '/demo-cafe/tv',
    '/demo-cafe/staff',
    '/demo-cafe/track',
    '/demo-cafe/track/101',
    '/demo-cafe/admin',
    '/join',
    '/host',
    '/admin',
    '/debug',
  ]) {
    try {
      const res = await fetch(`${BASE_URL}${path}`, { cache: 'no-store' });
      assert(res.status === 200, `GET ${path} returned HTTP ${res.status}`);
    } catch (err) {
      assert(false, `GET ${path} failed to connect: ${err.message}`);
    }
  }

  // 2. Security: Unauthenticated Mutation Rejected (401)
  console.log('\n--- 2. Testing Unauthenticated Mutation Protection ---');
  const unauthRes = await fetch(`${BASE_URL}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'ADD',
      restaurantSlug: 'demo-cafe',
      order: { orderNumber: 'U99' },
    }),
  });
  assert(unauthRes.status === 401, `Unauthenticated POST /api/orders rejected with HTTP ${unauthRes.status}`);

  // 2b. Authenticate Staff Session (demo-cafe / 1234)
  const loginRes = await fetch(`${BASE_URL}/api/auth/verify-pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'demo-cafe', pin: '1234' }),
  });
  const setCookie = loginRes.headers.get('set-cookie') || '';
  const cookieMatch = setCookie.match(/chimer_staff_token=([^;]+)/);
  const staffCookie = cookieMatch ? `chimer_staff_token=${cookieMatch[1]}` : '';
  assert(loginRes.status === 200 && Boolean(staffCookie), 'Authenticated staff session obtained via HttpOnly cookie');

  // 2c. Validation on authenticated POST /api/orders
  console.log('\n--- 3. Testing API Validation & Headers ---');
  try {
    const invalidRes = await fetch(`${BASE_URL}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({
        action: 'ADD',
        restaurantSlug: 'demo-cafe',
        order: { orderNumber: 'INVALID_TOO_LONG_12345' },
      }),
    });
    assert(invalidRes.status === 400, `Rejects invalid orderNumber with HTTP 400 (Got ${invalidRes.status})`);
  } catch (e) {
    assert(false, `Validation test error: ${e.message}`);
  }

  // 4. Create a New Order as Cashier
  console.log('\n--- 4. Testing Order Creation (Cashier POS) ---');
  const testOrderNum = `T${Math.floor(10 + Math.random() * 89)}`;
  let createdOrder = null;
  try {
    const addRes = await fetch(`${BASE_URL}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({
        action: 'ADD',
        restaurantSlug: 'demo-cafe',
        order: {
          orderNumber: testOrderNum,
          customerName: 'Ahmad Realtime',
          estimatedMinutes: 8,
          status: 'preparing',
        },
      }),
    });
    const addData = await addRes.json();
    assert(addRes.status === 200 && addData.success, `Order #${testOrderNum} created successfully`);
    createdOrder = addData.order;
    assert(createdOrder && createdOrder.status === 'preparing', `Order status is 'preparing'`);
  } catch (e) {
    assert(false, `Add order error: ${e.message}`);
  }

  // 5. Targeted Customer Query (With & Without Hash prefix)
  console.log('\n--- 5. Testing Targeted Customer Order Retrieval ---');
  try {
    const getPlain = await fetch(`${BASE_URL}/api/orders?slug=demo-cafe&orderNumber=${testOrderNum}`, {
      cache: 'no-store',
    });
    const getPlainData = await getPlain.json();
    assert(
      getPlain.status === 200 && getPlainData.order?.orderNumber === testOrderNum,
      `Customer found order by plain number '${testOrderNum}'`
    );

    const cacheControl = getPlain.headers.get('cache-control') || '';
    assert(cacheControl.includes('no-store'), `Cache-Control includes 'no-store'`);

    const getHash = await fetch(`${BASE_URL}/api/orders?slug=demo-cafe&orderNumber=%23${testOrderNum}`, {
      cache: 'no-store',
    });
    const getHashData = await getHash.json();
    assert(
      getHash.status === 200 && getHashData.order?.orderNumber === testOrderNum,
      `Customer found order with hash prefix '#${testOrderNum}'`
    );
  } catch (e) {
    assert(false, `Customer fetch error: ${e.message}`);
  }

  // 6. Verify staffPin is NEVER leaked publicly
  const pubRestRes = await fetch(`${BASE_URL}/api/restaurants/demo-cafe`, { cache: 'no-store' });
  const pubRestData = await pubRestRes.json();
  assert(
    pubRestRes.status === 200 && pubRestData.restaurant && !('staffPin' in pubRestData.restaurant),
    'GET /api/restaurants/demo-cafe strips staffPin for unauthenticated callers'
  );

  // 7. Real-Time SSE Push Latency Measurement (<150ms)
  console.log('\n--- 6. Measuring Real-Time SSE Stream Push Latency ---');
  try {
    const sseUrl = `${BASE_URL}/api/orders/stream?slug=demo-cafe&orderNumber=${testOrderNum}`;
    const sseController = new AbortController();
    const sseResponse = await fetch(sseUrl, {
      signal: sseController.signal,
      headers: { Accept: 'text/event-stream' },
    });

    assert(sseResponse.status === 200, `SSE Stream connected successfully with HTTP 200`);
    const reader = sseResponse.body.getReader();
    const decoder = new TextDecoder();

    const firstChunk = await reader.read();
    const firstText = decoder.decode(firstChunk.value || new Uint8Array());
    assert(firstText.includes('CONNECTED'), `SSE received welcome handshake packet`);

    let receivedPayload = null;
    let sseArrivalTime = 0;
    const ssePromise = (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value);
        if (text.includes('ORDER_READY')) {
          sseArrivalTime = performance.now();
          const match = text.match(/data: ({.*})/);
          if (match && match[1]) {
            try {
              receivedPayload = JSON.parse(match[1]);
            } catch {}
          }
          break;
        }
      }
    })();

    await sleep(60);

    const cashierDispatchTime = performance.now();
    const patchRes = await fetch(`${BASE_URL}/api/orders`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({
        action: 'ORDER_READY',
        orderNumber: testOrderNum,
        restaurantSlug: 'demo-cafe',
        status: 'ready',
      }),
    });
    assert(patchRes.status === 200, `Cashier PATCH /api/orders returned HTTP 200`);

    await Promise.race([
      ssePromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('SSE timeout after 3000ms')), 3000)),
    ]);

    const roundtripLatencyMs = Math.round(sseArrivalTime - cashierDispatchTime);
    console.log(`  --> Measured Real-time Latency: ${roundtripLatencyMs} ms`);
    assert(
      roundtripLatencyMs <= 150,
      `Instant Zero-Latency Delivery achieved: ${roundtripLatencyMs}ms (Target: <= 150ms)`
    );
    assert(receivedPayload && receivedPayload.type === 'ORDER_READY', `SSE Event type is 'ORDER_READY'`);
    assert(
      receivedPayload && receivedPayload.orderNumber === testOrderNum,
      `SSE Event payload orderNumber matches #${testOrderNum}`
    );

    sseController.abort();
  } catch (e) {
    assert(false, `SSE stream push test error: ${e.message}`);
  }

  // 8. Complete Order
  console.log('\n--- 7. Testing Order Completion ---');
  try {
    const compRes = await fetch(`${BASE_URL}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({
        action: 'COMPLETE',
        orderNumber: testOrderNum,
        restaurantSlug: 'demo-cafe',
      }),
    });
    const compData = await compRes.json();
    assert(compRes.status === 200 && compData.success, `Order #${testOrderNum} marked as completed`);

    const finalCheck = await fetch(`${BASE_URL}/api/orders?slug=demo-cafe&orderNumber=${testOrderNum}`, {
      cache: 'no-store',
    });
    const finalData = await finalCheck.json();
    assert(finalData.order?.status === 'completed', `Order final status verified as 'completed'`);
  } catch (e) {
    assert(false, `Completion test error: ${e.message}`);
  }

  console.log('\n' + '='.repeat(70));
  console.log(`TEST SUMMARY: ${passedTests}/${totalTests} Passed (${Math.round((passedTests / totalTests) * 100)}%)`);
  console.log('='.repeat(70));

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
