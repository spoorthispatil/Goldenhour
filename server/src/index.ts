import { createServer } from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { checkDatabase, closePool } from './db/pool';
import { closeRealtime, initRealtime, realtimeStatus } from './realtime/realtime';
import { startAlertScheduler, stopAlertScheduler } from './services/alertScheduler';
import { startAmbulanceSimulator, stopAmbulanceSimulator } from './services/ambulanceSimulator';

const app = createApp();
const server = createServer(app);
initRealtime(server);

server.listen(env.port, '0.0.0.0', () => {
  console.log(`[api] ${env.serviceName} v${env.version} listening on http://0.0.0.0:${env.port}`);
  console.log(
    `[realtime] Socket.IO ${realtimeStatus().enabled ? 'enabled' : 'disabled'} on /socket.io | adapter: ${realtimeStatus().adapter} (session cookie required)`,
  );
  console.log(`[api] environment: ${env.nodeEnv} | client origin: ${env.clientOrigin}`);
  console.log(
    `[auth] cookie "${env.cookieName}" | session ${env.sessionHours}h | JWT ${
      process.env.JWT_SECRET ? 'secret loaded' : 'development fallback secret'
    }`,
  );
});

// Offers get reminded and expire without anyone clicking; the same timer prunes
// delivery records older than ALERT_RETENTION_DAYS.
startAlertScheduler();

// Demo crew: moves accepted ambulances along their route (see ambulanceSimulator.ts).
startAmbulanceSimulator();

void checkDatabase().then((status) => {
  console.log(`[db] configured=${status.configured} connected=${status.connected} - ${status.message}`);
});

const shutdown = (signal: string) => {
  console.log(`[api] ${signal} received, shutting down`);
  stopAlertScheduler();
  stopAmbulanceSimulator();
  server.close(() => {
    void closeRealtime()
      .then(() => closePool())
      .finally(() => process.exit(0));
  });
  // Do not hang forever on lingering keep-alive connections.
  setTimeout(() => process.exit(0), 5000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  console.error('[api] unhandled rejection:', reason);
});
