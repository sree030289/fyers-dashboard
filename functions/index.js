const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');

const pushToken = defineSecret('PUSH_TOKEN');
const DOC_PATH = { collection: 'desk', id: 'paper-desk-state-v1' };
const EMPTY_STATE = { state: { status: 'waiting_for_engine' }, events: [], received_at: null };
const REGION = 'us-central1';

function db() {
  if (!getApps().length) initializeApp();
  return getFirestore();
}

function readPushToken() {
  try {
    const value = pushToken.value();
    if (value) return value;
  } catch (_) {
    // Secret is unavailable during local syntax checks and some emulator runs.
  }
  return process.env.PUSH_TOKEN || '';
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && !Array.isArray(req.body)) {
    return req.body;
  }
  const raw = typeof req.body === 'string'
    ? req.body
    : (req.rawBody ? req.rawBody.toString('utf8') : '');
  if (!raw) return null;
  return JSON.parse(raw);
}

function snapshotRef() {
  return db().collection(DOC_PATH.collection).doc(DOC_PATH.id);
}

async function saveSnapshot(snapshot) {
  await snapshotRef().set({
    snapshot_json: JSON.stringify(snapshot),
    received_at: snapshot.received_at,
  });
}

async function loadSnapshot() {
  const snap = await snapshotRef().get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  if (typeof data.snapshot_json === 'string' && data.snapshot_json) {
    return JSON.parse(data.snapshot_json);
  }
  if (data.state) return data;
  return null;
}

exports.push = onRequest(
  {
    region: REGION,
    invoker: 'public',
    cors: false,
    timeoutSeconds: 30,
    memory: '512MiB',
    secrets: [pushToken],
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'POST only' });
      return;
    }

    const tok = readPushToken();
    if (!tok || req.headers.authorization !== `Bearer ${tok}`) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }

    let body;
    try {
      body = parseBody(req);
    } catch (_) {
      res.status(400).json({ error: 'missing state' });
      return;
    }

    if (!body || !body.state) {
      res.status(400).json({ error: 'missing state' });
      return;
    }

    const snapshot = { ...body, received_at: new Date().toISOString() };
    try {
      await saveSnapshot(snapshot);
    } catch (err) {
      console.error('firestore set', err);
      res.status(500).json({ error: 'save failed' });
      return;
    }

    res.status(200).json({ ok: true });
  }
);

exports.state = onRequest(
  {
    region: REGION,
    invoker: 'public',
    cors: false,
    timeoutSeconds: 30,
    memory: '512MiB',
  },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const snapshot = await loadSnapshot();
      if (!snapshot) {
        res.status(200).json(EMPTY_STATE);
        return;
      }
      res.status(200).json(snapshot);
    } catch (err) {
      console.error('firestore get', err);
      res.status(500).json({ error: 'load failed' });
    }
  }
);
