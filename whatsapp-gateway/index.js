import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, { Browsers, DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';

const PORT = Number(process.env.PORT || 3001);
const GATEWAY_SECRET = process.env.WHATSAPP_GATEWAY_SECRET || '';
const AUTH_ROOT = path.resolve('./auth_info');

let cachedWaVersion = null;
async function getWaVersion() {
  if (cachedWaVersion) return cachedWaVersion;
  try {
    const { version } = await fetchLatestBaileysVersion();
    cachedWaVersion = version;
    return version;
  } catch (err) {
    console.warn('Could not fetch latest Baileys WA version, using default:', err?.message || err);
    return undefined;
  }
}

/**
 * Per-session Baileys registry:
 * - "platform" for Super Admin global gateway
 * - "company_<id>" for paid Pro/Enterprise tenant businesses
 */
const sessions = new Map();
const sentMessages = new Map();

function rememberSentMessage(sent) {
  const id = sent?.key?.id;
  if (!id || !sent?.message) return;
  sentMessages.set(id, sent.message);
  if (sentMessages.size > 500) {
    const oldest = sentMessages.keys().next().value;
    if (oldest) sentMessages.delete(oldest);
  }
}

function sanitizeSessionId(raw) {
  const clean = String(raw || 'platform').replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || 'platform';
}

function getOrInitState(sessionId) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      sock: null,
      state: 'disconnected',
      qrDataUrl: null,
      phoneNumber: null,
      connecting: false,
      retries: 0,
      lastError: null,
    });
  }
  return sessions.get(sessionId);
}

async function startSession(rawSessionId, { resetRetries = true } = {}) {
  const sessionId = sanitizeSessionId(rawSessionId);
  const entry = getOrInitState(sessionId);
  if (entry.connecting || entry.state === 'connected') return entry;
  if (resetRetries) {
    entry.retries = 0;
    entry.lastError = null;
  }
  entry.connecting = true;
  entry.state = 'connecting';
  entry.qrDataUrl = null;

  const authDir = path.join(AUTH_ROOT, sessionId);
  fs.mkdirSync(authDir, { recursive: true });

  try {
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const version = await getWaVersion();
    const sock = makeWASocket({
      auth: state,
      version,
      browser: Browsers.macOS('Desktop'),
      printQRInTerminal: false,
      connectTimeoutMs: 20000,
      getMessage: async (key) => (key?.id ? sentMessages.get(key.id) : undefined),
    });
    entry.sock = sock;

    let settled = false;
    const readyPromise = new Promise((resolve) => {
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      setTimeout(done, 3500);

      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;
        if (qr) {
          entry.retries = 0;
          entry.lastError = null;
          entry.state = 'qr_pending';
          entry.qrDataUrl = await QRCode.toDataURL(qr);
          done();
        }
        if (connection === 'open') {
          entry.retries = 0;
          entry.lastError = null;
          entry.state = 'connected';
          entry.qrDataUrl = null;
          entry.phoneNumber = sock.user?.id?.split(':')[0] || null;
          done();
        } else if (connection === 'close') {
          const code = lastDisconnect?.error?.output?.statusCode;
          const errMsg = lastDisconnect?.error?.message || (code ? `Disconnect code ${code}` : 'Connection closed');
          entry.state = 'disconnected';
          entry.phoneNumber = null;
          entry.lastError = errMsg;
          const shouldReconnect = code !== DisconnectReason.loggedOut && entry.retries < 3;
          if (shouldReconnect) {
            entry.retries += 1;
            setTimeout(() => {
              entry.connecting = false;
              void startSession(sessionId, { resetRetries: false });
            }, 2500);
          } else {
            done();
          }
        }
      });
    });

    await readyPromise;
  } catch (err) {
    entry.state = 'disconnected';
    entry.lastError = err?.message || String(err);
  } finally {
    entry.connecting = false;
  }
  return entry;
}

function statusPayload(sessionId) {
  const entry = getOrInitState(sanitizeSessionId(sessionId));
  return {
    session_id: sanitizeSessionId(sessionId),
    connected: entry.state === 'connected',
    state: entry.state,
    phone_number: entry.phoneNumber,
    qr_data_url: entry.qrDataUrl,
    last_error: entry.lastError,
  };
}

const app = express();
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ limit: '25mb', extended: true }));

app.use((req, res, next) => {
  if (GATEWAY_SECRET && req.headers['x-gateway-secret'] !== GATEWAY_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  return next();
});

// Multi-tenant session endpoints
app.get('/sessions/:sessionId/status', (req, res) => {
  res.json(statusPayload(req.params.sessionId));
});

app.post('/sessions/:sessionId/connect', async (req, res) => {
  const sid = sanitizeSessionId(req.params.sessionId);
  await startSession(sid);
  res.json(statusPayload(sid));
});

app.post('/sessions/:sessionId/send', async (req, res) => {
  const sid = sanitizeSessionId(req.params.sessionId);
  const entry = getOrInitState(sid);
  if (!entry.sock || entry.state !== 'connected') {
    return res.status(503).json({ error: 'WhatsApp is not connected for this session' });
  }
  const { to, message, document_base64, filename, mimetype } = req.body || {};
  const digits = String(to || '').replace(/\D/g, '');
  if (!digits || (!message && !document_base64)) {
    return res.status(400).json({ error: 'Provide to and message or document_base64' });
  }
  let jid = `${digits}@s.whatsapp.net`;
  try {
    const [lookup] = await entry.sock.onWhatsApp(jid);
    if (lookup?.jid) jid = lookup.jid;
  } catch {
    // fallback to standard jid
  }
  if (document_base64) {
    const buffer = Buffer.from(String(document_base64), 'base64');
    const sent = await entry.sock.sendMessage(jid, {
      document: buffer,
      mimetype: mimetype || 'application/pdf',
      fileName: filename || 'document.pdf',
      caption: message ? String(message) : undefined,
    });
    rememberSentMessage(sent);
  } else {
    const sent = await entry.sock.sendMessage(jid, { text: String(message) });
    rememberSentMessage(sent);
  }
  return res.json({ ok: true, to: digits });
});

app.post('/sessions/:sessionId/disconnect', async (req, res) => {
  const sid = sanitizeSessionId(req.params.sessionId);
  const entry = getOrInitState(sid);
  if (entry.sock) {
    try {
      await entry.sock.logout();
    } catch {
      // ignore if already closed
    }
  }
  entry.sock = null;
  entry.state = 'disconnected';
  entry.phoneNumber = null;
  entry.qrDataUrl = null;
  const authDir = path.join(AUTH_ROOT, sid);
  fs.rmSync(authDir, { recursive: true, force: true });
  res.json({ ok: true });
});

// Platform default aliases
app.get('/status', (_req, res) => res.json(statusPayload('platform')));
app.post('/connect', async (_req, res) => {
  await startSession('platform');
  res.json(statusPayload('platform'));
});
app.post('/send', (req, res, next) => {
  req.params.sessionId = 'platform';
  next();
}, async (req, res) => {
  const entry = getOrInitState('platform');
  if (!entry.sock || entry.state !== 'connected') {
    return res.status(503).json({ error: 'WhatsApp is not connected' });
  }
  const { to, message } = req.body || {};
  const digits = String(to || '').replace(/\D/g, '');
  if (!digits || !message) {
    return res.status(400).json({ error: 'Provide to and message' });
  }
  const sent = await entry.sock.sendMessage(`${digits}@s.whatsapp.net`, { text: String(message) });
  rememberSentMessage(sent);
  return res.json({ ok: true, to: digits });
});
app.post('/disconnect', async (_req, res) => {
  const entry = getOrInitState('platform');
  if (entry.sock) {
    try {
      await entry.sock.logout();
    } catch {
      // ignore
    }
  }
  entry.sock = null;
  entry.state = 'disconnected';
  entry.phoneNumber = null;
  entry.qrDataUrl = null;
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`WhatsApp Baileys multi-tenant gateway listening on :${PORT}`);
});
