import assert from 'node:assert';

const BASE_URL = process.env.TEST_URL || process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const SLUG = 'demo-cafe';
const HOST_EMAIL = process.env.HOST_STAFF_EMAIL || 'host@chimer.app';
const HOST_PASSWORD = process.env.HOST_STAFF_PASSWORD || 'chimer-host-2026';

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

function extractCookie(setCookie, name) {
  const re = new RegExp(`${name}=([^;]+)`);
  const m = (setCookie || '').match(re);
  return m ? `${name}=${m[1]}` : '';
}

async function runWaitlistE2E() {
  console.log('='.repeat(70));
  console.log('RUNNING REAL TABLE WAITLIST (/join <-> /host) E2E SUITE');
  console.log(`Target Server: ${BASE_URL}`);
  console.log('='.repeat(70));

  // 1. Estimate must return real store name and start at ticket #1 on empty server
  const estRes = await fetch(`${BASE_URL}/api/waitlist/estimate?slug=${SLUG}&partySize=2&seating=either`, {
    cache: 'no-store',
  });
  const estData = await estRes.json();
  check('Estimate returns real restaurant name (not fake Chimer Bistro & Lounge)', () => {
    assert.strictEqual(estRes.status, 200);
    assert(estData.restaurantName && estData.restaurantName !== 'Chimer Bistro & Lounge', `Got: ${estData.restaurantName}`);
    assert.strictEqual(estData.nextTicketNumber, 1, `Expected #1 on fresh queue, got ${estData.nextTicketNumber}`);
    assert.strictEqual(estData.waitingCount, 0);
  });

  // 2. Join with explicit name
  const join1Res = await fetch(`${BASE_URL}/api/waitlist/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      restaurantSlug: SLUG,
      name: 'Omar Test',
      partySize: 4,
      seatingPreference: 'inside',
      phoneNumber: '0501234567',
    }),
  });
  const join1Data = await join1Res.json();
  const guest1Cookie = extractCookie(join1Res.headers.get('set-cookie'), 'chimer_ticket_token');
  check('Guest joins with real name and receives ticket #1', () => {
    assert.strictEqual(join1Res.status, 201);
    assert.strictEqual(join1Data.ticket?.ticketNumber, 1);
    assert.strictEqual(join1Data.ticket?.name, 'Omar Test');
    assert.strictEqual(join1Data.ticket?.status, 'waiting');
    assert(Boolean(guest1Cookie), 'Guest HttpOnly ticket cookie set');
  });

  // 3. Join with null name (must succeed as "Guest" without 400 error)
  const join2Res = await fetch(`${BASE_URL}/api/waitlist/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      restaurantSlug: SLUG,
      name: null,
      partySize: 2,
      seatingPreference: 'either',
      phoneNumber: null,
    }),
  });
  const join2Data = await join2Res.json();
  check('Guest joins with null name cleanly and receives ticket #2', () => {
    assert.strictEqual(join2Res.status, 201);
    assert.strictEqual(join2Data.ticket?.ticketNumber, 2);
    assert.strictEqual(join2Data.ticket?.name, 'Guest');
  });

  // 4. Host login
  const hostLoginRes = await fetch(`${BASE_URL}/api/host/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: HOST_EMAIL, password: HOST_PASSWORD }),
  });
  const hostCookie = extractCookie(hostLoginRes.headers.get('set-cookie'), 'chimer_host_token');
  check('Host logs in and receives session cookie', () => {
    assert.strictEqual(hostLoginRes.status, 200);
    assert(Boolean(hostCookie));
  });

  // 5. Host waitlist returns exact { waiting, called, kpis } shape with real entries
  const listRes = await fetch(`${BASE_URL}/api/host/waitlist`, {
    headers: { Cookie: hostCookie },
    cache: 'no-store',
  });
  const listData = await listRes.json();
  const entry1 = listData.waiting?.find((e) => e.ticketNumber === 1);
  check('Host waitlist displays exact joined guests (#1 and #2) in waiting', () => {
    assert.strictEqual(listRes.status, 200);
    assert(Array.isArray(listData.waiting) && listData.waiting.length === 2);
    assert(Array.isArray(listData.called) && listData.called.length === 0);
    assert.strictEqual(listData.kpis?.waitingCount, 2);
    assert(Boolean(entry1) && entry1.guestName === 'Omar Test');
  });

  // 6. Connect Guest 1 SSE stream and verify Host notify triggers TICKET_CALLED < 150ms
  const sseController = new AbortController();
  const sseRes = await fetch(`${BASE_URL}/api/waitlist/stream`, {
    headers: { Cookie: guest1Cookie, Accept: 'text/event-stream' },
    signal: sseController.signal,
  });
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  await reader.read(); // CONNECTED

  let calledAtMs = 0;
  let receivedCalled = false;
  const waitCalled = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value);
      if (text.includes('TICKET_CALLED')) {
        calledAtMs = performance.now();
        receivedCalled = true;
        break;
      }
    }
  })();

  await new Promise((r) => setTimeout(r, 60));
  const notifySentAt = performance.now();
  const notifyRes = await fetch(`${BASE_URL}/api/host/entries/${entry1.id}/notify`, {
    method: 'POST',
    headers: { Cookie: hostCookie },
  });
  await Promise.race([
    waitCalled,
    new Promise((_, rej) => setTimeout(() => rej(new Error('Waitlist SSE timeout')), 3000)),
  ]);
  sseController.abort();

  const latencyMs = Math.round(calledAtMs - notifySentAt);
  console.log(`  --> Host Notify -> Guest Waitlist SSE Latency: ${latencyMs}ms`);
  check('Host notify triggers real TICKET_CALLED SSE on guest phone < 150ms', () => {
    assert.strictEqual(notifyRes.status, 200);
    assert.strictEqual(receivedCalled, true);
    assert(latencyMs <= 150, `Latency was ${latencyMs}ms`);
  });

  // 7. Guest taps "I'm on my way"
  const omwRes = await fetch(`${BASE_URL}/api/waitlist/on-my-way`, {
    method: 'POST',
    headers: { Cookie: guest1Cookie },
  });
  const omwData = await omwRes.json();
  check('Guest confirms on_my_way status', () => {
    assert.strictEqual(omwRes.status, 200);
    assert.strictEqual(omwData.ticket?.status, 'on_my_way');
  });

  // 8. Host seats Guest 1
  const seatRes = await fetch(`${BASE_URL}/api/host/entries/${entry1.id}/seat`, {
    method: 'POST',
    headers: { Cookie: hostCookie },
  });
  const seatData = await seatRes.json();
  check('Host seats Guest #1 cleanly', () => {
    assert.strictEqual(seatRes.status, 200);
    assert.strictEqual(seatData.entry?.status, 'seated');
  });

  // 9. Insights brief returns real summaryWhereLost + stats
  const briefRes = await fetch(`${BASE_URL}/api/host/insights`, {
    headers: { Cookie: hostCookie },
    cache: 'no-store',
  });
  const briefData = await briefRes.json();
  check('Host insights returns real summaryWhereLost, recommendations, and stats.seatedCount >= 1', () => {
    assert.strictEqual(briefRes.status, 200);
    assert(typeof briefData.brief?.summaryWhereLost === 'string' && briefData.brief.summaryWhereLost.length > 10);
    assert(Array.isArray(briefData.brief?.recommendations) && briefData.brief.recommendations.length > 0);
    assert(briefData.brief?.stats?.seatedCount >= 1);
  });

  console.log('\n' + '='.repeat(70));
  console.log(`WAITLIST E2E SUMMARY: ${passed}/${total} Passed (${Math.round((passed / total) * 100)}%)`);
  console.log('='.repeat(70));

  if (passed !== total) {
    process.exit(1);
  }
}

runWaitlistE2E().catch((err) => {
  console.error('Fatal waitlist E2E error:', err);
  process.exit(1);
});
