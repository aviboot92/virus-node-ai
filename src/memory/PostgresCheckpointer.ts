import 'dotenv/config';

import pg from 'pg';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';

let savedCheckpointer: PostgresSaver | null = null;
let initPromise: Promise<void> | null = null;
let hasBeenConfigured = false;

/**
 * Returns a PostgresSaver instance.
 * - Lazily initializes on first call when DATABASE_URL is present.
 * - Deduplicates concurrent calls via a shared promise.
 * - Cleans up the pg.Pool on failure (no leaks).
 */
export async function getPostgresCheckpointer(): Promise<PostgresSaver> {
  // Already initialized — return cached instance immediately.
  if (savedCheckpointer) return savedCheckpointer;

  // DATABASE_URL must exist when PostgreSQL is explicitly selected.
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error(
      'PostgreSQL checkpointer selected but DATABASE_URL is not set. ' +
        'Set DATABASE_URL in your .env file or remove the --postgres flag.',
    );
  }

  hasBeenConfigured = true;

  // Retry-safe: only initiate if no in-progress promise exists.
  if (!initPromise) {
    let pool: pg.Pool | null = null;
    initPromise = (async () => {
      pool = new pg.Pool({ connectionString: dbUrl });
      const saver = new PostgresSaver(pool);
      await saver.setup();
      savedCheckpointer = saver;
    })().catch(async (err: Error) => {
      // Fully awaited cleanup — don't leak the pool or stale references.
      if (pool) {
        await pool.end();
      }
      initPromise = null; // allow retry on next call
      if (!hasBeenConfigured) return; // DATABASE_URL was never set, nothing to clean up

      hasBeenConfigured = false;
      savedCheckpointer = null;

      throw err;
    });
  }

  await initPromise;
  return savedCheckpointer!;
}

/**
 * Idempotent shutdown — safe to call multiple times.
 * Closes the PostgreSQL connection pool and resets internal state.
 */
export async function shutdownPostgres(): Promise<void> {
  if (savedCheckpointer) {
    try {
      // PostgresSaver.end() also closes its internal pool — do NOT separately end the pool.
      await savedCheckpointer.end();
    } catch { /* ignore */ }
    savedCheckpointer = null;
    initPromise = null;
    hasBeenConfigured = false;
  }
}
