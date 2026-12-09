import { createApp } from './app';
import { env } from './config/env';
import { logger } from './lib/logger';
import { startCircleNotificationJobs } from './modules/communities/notifications.service';

const app = createApp();

const server = app.listen(env.PORT, env.HOST, () => {
  logger.info(`GharShala API listening on http://${env.HOST}:${env.PORT} (${env.NODE_ENV})`);
  // Day-before meetup reminders (in-app notifications).
  if (env.NODE_ENV !== 'test') startCircleNotificationJobs();
});

function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down gracefully');
  server.close((err) => {
    if (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled promise rejection');
});
