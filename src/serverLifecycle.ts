import type http from 'http';

/**
 * Drains active HTTP requests by stopping new connections
 * and waiting for the server's close callback.
 */
export async function drainHttpServer(server: http.Server | undefined): Promise<void> {
  if (!server?.listening) return;

  await new Promise<void>((resolve, reject) => {
    server.close((error?: Error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

/**
 * Ensures PostgreSQL cleanup happens after HTTP draining.
 */
export async function shutdownServer(
  server: http.Server | undefined,
  closePostgres: () => Promise<void>,
): Promise<void> {
  try {
    await drainHttpServer(server);
  } finally {
    await closePostgres();
  }
}
