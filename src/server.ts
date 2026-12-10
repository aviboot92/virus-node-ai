import http from 'http';
import express from 'express';
import cors from 'cors';

import { VirusChatbot } from './chatbot/VirusChatbot.js';
import { createChatRouter } from './routes/chat.routes.js';
import { shutdownPostgres } from './memory/PostgresCheckpointer.js';

// Server port configuration.
// This is the local port used to expose the Virus AI Bot API.
const PORT = 5000;

// Graceful shutdown handler.
// Tears down all handles and exits once cleanup finishes.
let isShuttingDown = false;
// Mutable reference set by startServer() for gracefulShutdown() to use.
let _server: http.Server | undefined;

/** One-shot shutdown — idempotent for both SIGINT/SIGTERM. */
export async function gracefulShutdown() {
  if (isShuttingDown) return; // idempotent: ignore duplicates
  isShuttingDown = true;

  console.log('Starting graceful shutdown…');

  const server = _server ?? undefined;

  if (!server) {
    console.log('No HTTP server — skipping drain.');
    await shutdownPostgres();
    console.log('Shutdown complete.');
    return;
  }

  // 1. Stop accepting new connections and drain active requests.
  server.close();

  // 2. Wait for all requests to finish, then tear down PostgreSQL.
  await new Promise<void>((resolve) => {
    server.once('close', () => {
      console.log('HTTP server closed — all requests drained.');
    });
    resolve();
  });

  // 3. Tear down PostgreSQL (idempotent, safe to call even if unused).
  await shutdownPostgres();

  console.log('Shutdown complete.');
  process.exit(0);
}

// Bootstraps the application.
// It prepares the memory layer and starts the Express server.
async function startServer() {
  // Create the Express app that handles incoming HTTP requests.
  const app = express();

  // Allow browser clients to call the API from different origins.
  app.use(cors());
  // Parse incoming JSON request bodies so chat payloads are readable.
  app.use(express.json());

  // Instantiate the chatbot engine that powers the conversation flow.
  const chatbot = new VirusChatbot();

  // Simple health check endpoint.
  // Useful for verifying that the bot service is alive and responding.
  app.get('/', (_req, res) => {
    res.json({
      message: 'Virus AI Bot is running',
    });
  });

  // Mount the chat API under /chat.
  // All chat requests are routed through the chatbot router.
  app.use('/chat', createChatRouter(chatbot));

  // Start listening for incoming requests on the configured port.
  const server = app.listen(PORT, async () => {
    console.log(`VirusAI Server running on http://localhost:${PORT}`);
  });

  _server = server;

  // Register shutdown hooks — one idempotent handler for both signals.
  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
}

// Run the server and fail fast if startup breaks.
startServer().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
