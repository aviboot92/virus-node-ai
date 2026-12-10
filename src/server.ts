import http from 'http';
import express from 'express';
import cors from 'cors';
import { shutdownServer } from './serverLifecycle.js';
import { VirusChatbot } from './chatbot/VirusChatbot.js';
import { createChatRouter } from './routes/chat.routes.js';
import { shutdownPostgres } from './memory/PostgresCheckpointer.js';

// Server configuration.
const PORT = 5000;

// HTTP server reference used during graceful shutdown.
let _server: http.Server | undefined;

// Shared shutdown promise ensures repeated signals use the same operation.
let shutdownPromise: Promise<void> | null = null;

/**
 * Gracefully shuts down VirusAI.
 *
 * 1. Stops accepting new HTTP connections.
 * 2. Waits for active HTTP requests to finish.
 * 3. Closes PostgreSQL resources.
 *
 * Repeated calls share the same shutdown operation.
 */

export function gracefulShutdown(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;

  console.log('Starting graceful shutdown...');

  shutdownPromise = (async () => {
    const server = _server;
    const wasListening = server?.listening ?? false;

    await shutdownServer(server, shutdownPostgres);

    if (wasListening) {
      console.log('HTTP server closed — all requests drained.');
    } else {
      console.log('No active HTTP server — skipping drain.');
    }

    console.log('Shutdown complete.');
  })();

  return shutdownPromise;
}

/**
 * Registers process shutdown handlers.
 */
function registerShutdownHandlers(): void {
  const handleShutdown = () => {
    void gracefulShutdown().catch((error) => {
      console.error('Graceful shutdown failed:', error);
      process.exitCode = 1;
    });
  };

  process.on('SIGINT', handleShutdown);
  process.on('SIGTERM', handleShutdown);
}

/**
 * Starts the VirusAI Express server.
 */
async function startServer(): Promise<void> {
  const app = express();

  // Middleware.
  app.use(cors());
  app.use(express.json());

  // Initialize chatbot.
  const chatbot = new VirusChatbot();

  // Health check.
  app.get('/', (_req, res) => {
    res.json({
      message: 'Virus AI Bot is running',
    });
  });

  // Chat API.
  app.use('/chat', createChatRouter(chatbot));

  // Start HTTP server.
  const server = app.listen(PORT, () => {
    console.log(`VirusAI Server running on http://localhost:${PORT}`);
  });

  _server = server;

  // Register SIGINT and SIGTERM handlers.
  registerShutdownHandlers();
}

// Start application.
startServer().catch((error) => {
  console.error('Failed to start server:', error);
  process.exitCode = 1;
});
