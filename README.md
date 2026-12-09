# Scale-to-zero WebSockets & SSE on Gregale

[![Deploy on Gregale](https://gregale.dev/deploy-badge.svg)](https://gregale.dev/deploy?repo=https://github.com/gregale-dev/scale-to-zero-websockets)

Hold thousands of idle browser or mobile WebSocket / SSE connections open while
your backend stays parked at `$0` compute.

With [Gregale Managed Realtime](https://gregale.dev/features/realtime-scale-to-zero),
clients connect to Gregale at `wss://<your-app-host>/__gregale/realtime/<endpoint-id>`.
Gregale maintains heartbeats while your MicroVM sleeps, wakes your app via
HTTP callbacks (`/realtime/connect`, `/realtime/message`, `/realtime/disconnect`)
only when events arrive, and parks it again right after.

```text
Browser / Mobile ──wss://app/__gregale/realtime/<ep>──► Gregale Realtime Edge (idle = $0 app compute)
                                                               │
                                         POST /realtime/* ─────▼───── Publish via API / CLI
                                                          Your Parked App (wakes on event, parks ~1s after)
```

## Run locally

Requires Node.js 22+. No external dependencies or Redis needed:

```sh
npm test
npm start
```

Open `http://127.0.0.1:8080/` for the built-in WebSocket test UI.

## Deploy & wire Managed Realtime

1. Deploy the app:

```sh
gregale deploy --name realtime-demo --size small
```

2. Set secrets on the app (keep secrets out of git and command arguments):

```sh
gregale env set realtime-demo CALLBACK_TOKEN="<strong-random-secret>"
gregale env set realtime-demo BROADCAST_TOKEN="<strong-random-secret>"
gregale env set realtime-demo GREGALE_APP="realtime-demo"
# Optional: set GREGALE_TOKEN so /realtime/connect subscribes clients and /broadcast publishes via API
```

3. Create the Managed Realtime endpoint (pipe `CALLBACK_TOKEN` via stdin):

```sh
printf '%s\n' "$CALLBACK_TOKEN" | gregale realtime create realtime-demo \
  --callback-url https://realtime-demo.gregale.app \
  --callback-auth-token-stdin \
  --auth-mode none
```

> **Note:** `--auth-mode none` is only for public demos. For authenticated users,
> switch to `--auth-mode oidc_jwt` with `--auth-issuer`, `--auth-jwks-url`,
> `--auth-audience`, and `--allowed-origin`. See
> [Managed Realtime docs](https://gregale.dev/docs/realtime).

4. Open `https://realtime-demo.gregale.app/?endpoint=<endpoint-id>` in two browser tabs or broadcast directly from the CLI:

```sh
gregale realtime connections realtime-demo <endpoint-id>
gregale realtime publish realtime-demo <endpoint-id> lobby --data '{"text":"hello from cli"}'
```

## Zero-downtime callback secret rotation

To rotate `CALLBACK_TOKEN` without dropping callbacks, temporarily accept both
tokens via comma-separated `CALLBACK_TOKENS="new_token,old_token"` before updating
the endpoint's callback token and removing the old secret.

## Guides

On [gregale.dev](https://gregale.dev) and [gregale-dev/benchmarks](https://github.com/gregale-dev/benchmarks):

- [WebSocket & SSE idle cost compared across 8 platforms (reproducible 30-day model)](https://gregale.dev/research/websocket-sse-idle-cost-matrix-2026-12-09) ([reproduction kit](https://github.com/gregale-dev/benchmarks/tree/main/websocket-sse-idle-cost-matrix-2026-12-09))
- [Hold WebSocket and SSE connections while your backend scales to zero](https://gregale.dev/articles/websockets-sse-scale-to-zero)
- [WebSockets on scale-to-zero platforms compared: Durable Objects, API Gateway, Cloud Run, Fly.io, Vercel](https://gregale.dev/articles/websockets-scale-to-zero-platforms-compared)
- [WebSocket & SSE offload compared: Durable Objects Hibernation, Fastly Fanout, Pushpin, API Gateway, and Gregale](https://gregale.dev/articles/websocket-hibernation-fastly-fanout-pushpin-alternatives)

## License

MIT — see [LICENSE](./LICENSE).
