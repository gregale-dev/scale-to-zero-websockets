import http from 'node:http';
import crypto from 'node:crypto';

const MAX_BODY_BYTES = 256 * 1024;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function timingSafeEqualString(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function parseBearerToken(headerValue) {
  if (typeof headerValue !== 'string') return null;
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function isAuthorizedToken(provided, expectedList) {
  if (!provided || expectedList.length === 0) return false;
  return expectedList.some((expected) => timingSafeEqualString(provided, expected));
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('request_body_too_large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('invalid_json');
    err.status = 400;
    throw err;
  }
}

function escapeHtmlAttr(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function renderDemoPage(defaultEndpointId, defaultChannel) {
  const safeEndpoint = escapeHtmlAttr(defaultEndpointId || '');
  const safeChannel = escapeHtmlAttr(defaultChannel || 'lobby');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Gregale Managed Realtime Demo</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; color: #111; }
    .row { display: flex; gap: 0.5rem; margin-bottom: 0.75rem; flex-wrap: wrap; }
    input, button { padding: 0.5rem 0.75rem; font-size: 0.95rem; }
    input { flex: 1; min-width: 180px; }
    pre { background: #f4f4f5; padding: 1rem; border-radius: 6px; min-height: 180px; overflow: auto; }
    small { color: #555; }
  </style>
</head>
<body>
  <h1>Scale-to-zero WebSockets on Gregale</h1>
  <p>Connects to <code>wss://&lt;host&gt;/__gregale/realtime/&lt;endpoint-id&gt;</code>. Gregale holds idle connections and handles heartbeats while this app stays parked.</p>
  <div class="row">
    <input id="endpoint" placeholder="Realtime endpoint ID (ep_...)" value="${safeEndpoint}" />
    <input id="channel" placeholder="Channel" value="${safeChannel}" />
    <button id="connect">Connect</button>
  </div>
  <div class="row">
    <input id="message" placeholder="Message text" />
    <button id="send" disabled>Send</button>
  </div>
  <pre id="log"></pre>
  <small>Tip: pass <code>?endpoint=ep_...</code> in the URL or set <code>REALTIME_ENDPOINT_ID</code>.</small>
  <script>
    const params = new URLSearchParams(location.search);
    const epInput = document.getElementById('endpoint');
    if (params.get('endpoint')) epInput.value = params.get('endpoint');
    const logEl = document.getElementById('log');
    const sendBtn = document.getElementById('send');
    let ws = null;
    function log(line) {
      logEl.textContent += new Date().toISOString() + ' ' + line + '\\n';
    }
    document.getElementById('connect').onclick = () => {
      const ep = epInput.value.trim();
      if (!ep) { log('Enter an endpoint ID first.'); return; }
      if (ws) ws.close();
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = proto + '//' + location.host + '/__gregale/realtime/' + encodeURIComponent(ep);
      log('Connecting to ' + url);
      ws = new WebSocket(url);
      ws.onopen = () => { log('Connected'); sendBtn.disabled = false; };
      ws.onmessage = (ev) => log('Received: ' + ev.data);
      ws.onclose = (ev) => { log('Closed (' + ev.code + ')'); sendBtn.disabled = true; };
      ws.onerror = () => log('WebSocket error');
    };
    sendBtn.onclick = () => {
      const msg = document.getElementById('message').value;
      const channel = document.getElementById('channel').value.trim() || 'lobby';
      if (!ws || ws.readyState !== 1) return;
      ws.send(JSON.stringify({ channel, text: msg }));
      log('Sent: ' + msg);
      document.getElementById('message').value = '';
    };
  </script>
</body>
</html>`;
}

export function createServer(options = {}) {
  const callbackTokens = (options.callbackTokens ?? [])
    .map((t) => String(t).trim())
    .filter(Boolean);
  const broadcastToken = options.broadcastToken ? String(options.broadcastToken).trim() : '';
  const gregaleToken = options.gregaleToken ? String(options.gregaleToken).trim() : '';
  const gregaleApp = options.gregaleApp ? String(options.gregaleApp).trim() : '';
  const gregaleApiUrl = (options.gregaleApiUrl || 'https://api.gregale.dev').replace(/\/+$/, '');
  const defaultEndpointId = options.defaultEndpointId || '';
  const defaultChannel = options.defaultChannel || 'lobby';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const eventLog = [];

  function recordEvent(entry) {
    eventLog.push({ ...entry, at: new Date().toISOString() });
    if (eventLog.length > 200) eventLog.shift();
  }

  async function subscribeConnection(endpointId, connectionId, channel) {
    if (!gregaleToken || !gregaleApp || !endpointId || !connectionId) {
      return { synced: false, reason: 'missing_gregale_api_config' };
    }
    const url = `${gregaleApiUrl}/v1/apps/${encodeURIComponent(gregaleApp)}/realtime/endpoints/${encodeURIComponent(endpointId)}/connections/${encodeURIComponent(connectionId)}/subscriptions/${encodeURIComponent(channel)}`;
    const resp = await fetchImpl(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${gregaleToken}`,
        'Content-Type': 'application/json',
      },
    });
    if (!resp.ok) {
      throw new Error(`realtime_subscribe_failed:${resp.status}`);
    }
    return { synced: true, channel };
  }

  async function publishToChannel(endpointId, channel, payload) {
    if (!gregaleToken || !gregaleApp || !endpointId) {
      return { published: false, reason: 'missing_gregale_api_config' };
    }
    const url = `${gregaleApiUrl}/v1/apps/${encodeURIComponent(gregaleApp)}/realtime/endpoints/${encodeURIComponent(endpointId)}/channels/${encodeURIComponent(channel)}/publish`;
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const resp = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${gregaleToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ data: body }),
    });
    if (!resp.ok) {
      throw new Error(`realtime_publish_failed:${resp.status}`);
    }
    return { published: true, channel };
  }

  function decodeIncomingFrame(body) {
    let rawText = typeof body.text === 'string' ? body.text : '';
    if (!rawText && typeof body.data === 'string' && !body.binary) {
      rawText = Buffer.from(body.data, 'base64').toString('utf8');
    }
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') {
        return {
          channel: typeof parsed.channel === 'string' && parsed.channel ? parsed.channel : defaultChannel,
          text: parsed.text,
        };
      }
    } catch {
      // Plain text frames publish to the default channel.
    }
    return { channel: defaultChannel, text: rawText };
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/healthz') {
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && url.pathname === '/') {
        const html = renderDemoPage(defaultEndpointId, defaultChannel);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(html),
        });
        return res.end(html);
      }

      if (req.method === 'POST' && url.pathname.startsWith('/realtime/')) {
        if (callbackTokens.length === 0) {
          return sendJson(res, 503, { error: 'callback_token_not_configured' });
        }
        const token = parseBearerToken(req.headers.authorization);
        if (!isAuthorizedToken(token, callbackTokens)) {
          return sendJson(res, 401, { error: 'invalid_callback_token' });
        }

        const body = await readJsonBody(req);
        const endpointId = body.endpoint_id || defaultEndpointId;
        const connectionId = body.connection_id || '';
        const principal = body.principal || 'anonymous';

        if (url.pathname === '/realtime/connect') {
          const sub = await subscribeConnection(endpointId, connectionId, defaultChannel);
          recordEvent({ type: 'connect', endpointId, connectionId, principal });
          return sendJson(res, 200, {
            admitted: true,
            connection_id: connectionId,
            subscribed_channel: sub.synced ? sub.channel : null,
          });
        }

        if (url.pathname === '/realtime/message') {
          const frame = decodeIncomingFrame(body);
          const result = await publishToChannel(endpointId, frame.channel, {
            from: principal,
            connection_id: connectionId,
            channel: frame.channel,
            text: frame.text,
          });
          recordEvent({ type: 'message', endpointId, connectionId, channel: frame.channel });
          return sendJson(res, 200, {
            ok: true,
            channel: frame.channel,
            text: frame.text,
            published: result.published,
          });
        }

        if (url.pathname === '/realtime/disconnect') {
          recordEvent({ type: 'disconnect', endpointId, connectionId, principal });
          return sendJson(res, 200, { ok: true, connection_id: connectionId });
        }

        return sendJson(res, 404, { error: 'unknown_callback' });
      }

      if (req.method === 'POST' && url.pathname === '/broadcast') {
        if (broadcastToken) {
          const token = parseBearerToken(req.headers.authorization);
          if (!isAuthorizedToken(token, [broadcastToken])) {
            return sendJson(res, 401, { error: 'unauthorized' });
          }
        }
        const body = await readJsonBody(req);
        const endpointId = body.endpoint_id || defaultEndpointId;
        const channel = body.channel || defaultChannel;
        const payload = body.data ?? body.message;
        if (!endpointId || payload === undefined) {
          return sendJson(res, 400, { error: 'endpoint_id_and_data_required' });
        }
        const result = await publishToChannel(endpointId, channel, payload);
        return sendJson(res, 200, { ok: true, endpoint_id: endpointId, ...result });
      }

      if (req.method === 'GET' && url.pathname === '/events') {
        return sendJson(res, 200, { count: eventLog.length, events: eventLog });
      }

      return sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message || 'internal_error' });
    }
  });
}
