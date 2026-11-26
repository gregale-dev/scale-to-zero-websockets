# Agent instructions

This project runs on Gregale (https://gregale.dev) using Managed Realtime.

## Overview
- Entrypoint: `src/server.js` (HTTP routes in `src/app.js`)
- Config: `gregale.yaml` (`port: 8080`, `health: /healthz`)
- Tests: `node --test`

## Managed Realtime workflow
1. Put `--non-interactive --json` before `gregale` commands.
2. Deploy the app first so the callback URL exists:
   `gregale --non-interactive --json deploy --name <app>`
3. Seal `CALLBACK_TOKEN`, `BROADCAST_TOKEN`, and `GREGALE_TOKEN` (if publishing
   from callbacks/routes) with `gregale env set` — never commit tokens or ask
   users to paste secrets in chat.
4. Create the realtime endpoint piping `CALLBACK_TOKEN` over stdin:
   `printf '%s\n' "$CALLBACK_TOKEN" | gregale realtime create <app> --callback-url https://<app>.gregale.app --callback-auth-token-stdin --auth-mode none`
5. For production multi-user apps, switch `--auth-mode` from `none` to
   `oidc_jwt` (`--auth-issuer`, `--auth-jwks-url`, `--auth-audience`,
   `--allowed-origin`).

More: https://gregale.dev/docs/realtime and https://gregale.dev/docs/agents
