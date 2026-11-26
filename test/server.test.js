import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/app.js';

async function startTestServer(extraOptions = {}) {
  const calls = [];
  const server = createServer({
    callbackTokens: ['cb_secret_current', 'cb_secret_previous'],
    broadcastToken: 'broadcast_secret',
    gregaleToken: 'fp_test_token',
    gregaleApp: 'chat-demo',
    gregaleApiUrl: 'https://api.gregale.test',
    defaultEndpointId: 'ep_demo_1',
    defaultChannel: 'lobby',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    ...extraOptions,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    calls,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

describe('scale-to-zero-websockets', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await new Promise((resolve) => ctx.server.close(resolve));
  });

  it('serves /healthz and browser demo page', async () => {
    const health = await fetch(`${ctx.baseUrl}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const page = await fetch(`${ctx.baseUrl}/`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /__gregale\/realtime/);
    assert.match(html, /ep_demo_1/);
  });

  it('rejects unauthenticated or wrong-token realtime callbacks', async () => {
    const missing = await fetch(`${ctx.baseUrl}/realtime/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connection_id: 'rt_1' }),
    });
    assert.equal(missing.status, 401);

    const wrong = await fetch(`${ctx.baseUrl}/realtime/message`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wrong_secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ connection_id: 'rt_1', text: 'hi' }),
    });
    assert.equal(wrong.status, 401);
  });

  it('admits connect callback (including rotated previous token) and subscribes connection', async () => {
    const res = await fetch(`${ctx.baseUrl}/realtime/connect`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cb_secret_previous',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'connect',
        endpoint_id: 'ep_demo_1',
        connection_id: 'rt_conn_42',
        principal: 'user-7',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.admitted, true);
    assert.equal(body.subscribed_channel, 'lobby');
    assert.equal(ctx.calls.length, 1);
    assert.equal(
      ctx.calls[0].url,
      'https://api.gregale.test/v1/apps/chat-demo/realtime/endpoints/ep_demo_1/connections/rt_conn_42/subscriptions/lobby'
    );
    assert.equal(ctx.calls[0].init.method, 'PUT');
  });

  it('decodes base64 message frames and broadcasts to channel via Gregale API', async () => {
    const encoded = Buffer.from(JSON.stringify({ channel: 'alerts', text: 'deploy live' })).toString('base64');
    const res = await fetch(`${ctx.baseUrl}/realtime/message`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cb_secret_current',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'message',
        endpoint_id: 'ep_demo_1',
        connection_id: 'rt_conn_42',
        principal: 'user-7',
        binary: false,
        data: encoded,
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.channel, 'alerts');
    assert.equal(body.text, 'deploy live');
    assert.equal(body.published, true);
    assert.equal(ctx.calls.length, 1);
    assert.equal(
      ctx.calls[0].url,
      'https://api.gregale.test/v1/apps/chat-demo/realtime/endpoints/ep_demo_1/channels/alerts/publish'
    );
  });

  it('handles disconnect callbacks and authenticated /broadcast requests', async () => {
    const disc = await fetch(`${ctx.baseUrl}/realtime/disconnect`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer cb_secret_current',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type: 'disconnect', connection_id: 'rt_conn_42' }),
    });
    assert.equal(disc.status, 200);

    const denied = await fetch(`${ctx.baseUrl}/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'alerts', data: { status: 'ready' } }),
    });
    assert.equal(denied.status, 401);

    const ok = await fetch(`${ctx.baseUrl}/broadcast`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer broadcast_secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ channel: 'alerts', data: { status: 'ready' } }),
    });
    assert.equal(ok.status, 200);
    const json = await ok.json();
    assert.equal(json.published, true);
    assert.equal(json.channel, 'alerts');
  });
});
