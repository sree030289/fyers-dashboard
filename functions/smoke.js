const assert = require('assert');
const Module = require('module');

const memory = { doc: null };
const originalRequire = Module.prototype.require;
Module.prototype.require = function patchedRequire(id) {
  if (id === 'firebase-admin/app') {
    return { initializeApp() {}, getApps: () => [{}] };
  }
  if (id === 'firebase-admin/firestore') {
    return {
      getFirestore: () => ({
        collection: () => ({
          doc: () => ({
            async set(value) { memory.doc = value; },
            async get() {
              return {
                exists: memory.doc != null,
                data: () => memory.doc,
              };
            },
          }),
        }),
      }),
    };
  }
  return originalRequire.apply(this, arguments);
};

process.env.PUSH_TOKEN = 'test-push-token';
const functions = require('./index.js');

assert.equal(typeof functions.push, 'function', 'push export missing');
assert.equal(typeof functions.state, 'function', 'state export missing');

const pkg = require('./package.json');
assert.ok(pkg.dependencies['firebase-admin'], 'firebase-admin missing');
assert.ok(pkg.dependencies['firebase-functions'], 'firebase-functions missing');
assert.ok(['20', '22'].includes(String(pkg.engines.node)), 'Node engine must be 20 or 22');

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      this.ended = true;
      return this;
    },
    on() { return this; },
  };
}

async function invoke(fn, req) {
  const res = mockRes();
  await fn(req, res);
  return res;
}

function largePayload() {
  const candles = [];
  for (let i = 0; i < 4000; i += 1) candles.push([1700000000 + i * 60, 22000 + (i % 50)]);
  return {
    state: {
      status: 'live',
      indices: { NIFTY: { ltp: 22100, candles } },
      blob: 'x'.repeat(180000),
    },
    events: [{ type: 'ENTRY', symbol: 'NIFTY' }],
    account: { ok: true, balance: 100000 },
  };
}

(async () => {
  const empty = await invoke(functions.state, { method: 'GET', headers: {} });
  assert.equal(empty.statusCode, 200);
  assert.equal(empty.headers['Cache-Control'], 'no-store');
  assert.deepEqual(empty.body, { state: { status: 'waiting_for_engine' }, events: [], received_at: null });

  const unauth = await invoke(functions.push, {
    method: 'POST',
    headers: {},
    body: { state: { status: 'live' } },
  });
  assert.equal(unauth.statusCode, 401);
  assert.deepEqual(unauth.body, { error: 'unauthorized' });

  const mismatch = await invoke(functions.push, {
    method: 'POST',
    headers: { authorization: 'Bearer wrong' },
    body: { state: { status: 'live' } },
  });
  assert.equal(mismatch.statusCode, 401);

  const missing = await invoke(functions.push, {
    method: 'POST',
    headers: { authorization: 'Bearer test-push-token' },
    body: { events: [] },
  });
  assert.equal(missing.statusCode, 400);
  assert.deepEqual(missing.body, { error: 'missing state' });

  const method = await invoke(functions.push, {
    method: 'GET',
    headers: { authorization: 'Bearer test-push-token' },
    body: { state: { status: 'live' } },
  });
  assert.equal(method.statusCode, 405);

  const payload = largePayload();
  const pushed = await invoke(functions.push, {
    method: 'POST',
    headers: { authorization: 'Bearer test-push-token' },
    body: payload,
  });
  assert.equal(pushed.statusCode, 200);
  assert.deepEqual(pushed.body, { ok: true });
  assert.equal(typeof memory.doc.snapshot_json, 'string');
  assert.ok(memory.doc.snapshot_json.length > 150000, 'payload should be ~150KB+');
  const stored = JSON.parse(memory.doc.snapshot_json);
  assert.equal(stored.state.status, 'live');
  assert.ok(stored.received_at);
  assert.deepEqual(stored.state.indices.NIFTY.candles[0], payload.state.indices.NIFTY.candles[0]);

  const loaded = await invoke(functions.state, { method: 'GET', headers: {} });
  assert.equal(loaded.statusCode, 200);
  assert.equal(loaded.headers['Cache-Control'], 'no-store');
  assert.equal(loaded.body.state.status, 'live');
  assert.equal(loaded.body.received_at, stored.received_at);
  assert.deepEqual(loaded.body.events, payload.events);
  assert.deepEqual(loaded.body.account, payload.account);

  console.log('functions smoke check passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
