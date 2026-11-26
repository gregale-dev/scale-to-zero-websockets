import { createServer } from './app.js';

const callbackTokens = (process.env.CALLBACK_TOKENS || process.env.CALLBACK_TOKEN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const server = createServer({
  callbackTokens,
  broadcastToken: process.env.BROADCAST_TOKEN || '',
  gregaleToken: process.env.GREGALE_TOKEN || '',
  gregaleApp: process.env.GREGALE_APP || '',
  gregaleApiUrl: process.env.GREGALE_API_URL || 'https://api.gregale.dev',
  defaultEndpointId: process.env.REALTIME_ENDPOINT_ID || '',
  defaultChannel: process.env.DEFAULT_CHANNEL || 'lobby',
});

const port = Number.parseInt(process.env.PORT || '8080', 10);
server.listen(port, '0.0.0.0', () => {
  console.log(`scale-to-zero-websockets listening on :${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
