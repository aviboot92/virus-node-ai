import 'dotenv/config';

import pg from 'pg';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';

let savedCheckpointer: PostgresSaver | null = null;
let activePool: pg.Pool | null = null;
let initPromise: Promise<PostgresSaver> | null = null;
let shutdownPromise: Promise<void> | null = null;
let isShuttingDown = false;

export async function getPostgresCheckpointer(): Promise<PostgresSaver> {
  if (isShuttingDown) {
    throw new Error('PostgreSQL checkpointer is shutting down.');
  }

  if (savedCheckpointer) return savedCheckpointer;

  if (!initPromise) {
    const dbUrl = process.env.DATABASE_URL;

    if (!dbUrl) {
      throw new Error(
        'PostgreSQL checkpointer selected but DATABASE_URL is not set. ' +
          'Set DATABASE_URL in your .env file or remove the --postgres flag.',
      );
    }

    const pending = (async () => {
      const pool = new pg.Pool({ connectionString: dbUrl });
      activePool = pool;

      try {
        const saver = new PostgresSaver(pool);
        await saver.setup();

        if (isShuttingDown) {
          throw new Error('PostgreSQL initialization cancelled because shutdown started.');
        }

        savedCheckpointer = saver;
        return saver;
      } catch (error) {
        try {
          await pool.end();
        } catch (cleanupError) {
          console.error('PostgreSQL pool cleanup failed:', cleanupError);
        }

        if (activePool === pool) activePool = null;
        savedCheckpointer = null;
        throw error;
      }
    })();

    initPromise = pending;

    void pending.catch(() => {
      if (initPromise === pending) initPromise = null;
    });
  }

  return initPromise;
}

export async function shutdownPostgres(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;

  isShuttingDown = true;

  shutdownPromise = (async () => {
    const pendingInitialization = initPromise;

    if (pendingInitialization) {
      try {
        await pendingInitialization;
      } catch {
        // Initialization already performs its own failure cleanup.
      }
    }

    const saver = savedCheckpointer;
    const pool = activePool;

    savedCheckpointer = null;
    activePool = null;
    initPromise = null;

    if (saver) {
      try {
        await saver.end();
      } catch (error) {
        console.error('PostgreSQL shutdown failed:', error);
      }
    } else if (pool) {
      try {
        await pool.end();
      } catch (error) {
        console.error('PostgreSQL pool shutdown failed:', error);
      }
    }

    console.log('PostgreSQL shutdown completed.');
  })();

  return shutdownPromise;
}
