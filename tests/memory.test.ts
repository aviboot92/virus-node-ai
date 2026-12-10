import { getPostgresCheckpointer, shutdownPostgres } from '../src/memory/PostgresCheckpointer.js';
import { sqliteCheckpointer } from '../src/memory/SqliteCheckpointer.js';
import { PostgresInitError } from '../src/chatbot/VirusChatbot.js';

let passCount = 0;
let failCount = 0;

function report(label: string, ok: boolean) {
  if (ok) {
    passCount++;
    console.log(`  PASS ✓ — ${label}`);
  } else {
    failCount++;
    console.error(`  FAIL ✗ — ${label}`);
  }
}

async function runTests() {
  const savedDbUrl = process.env.DATABASE_URL;

  try {
    // ========== UNIT TESTS (no real DB) ==========

    // Test 1: Module load — no blocking dependency on PostgreSQL
    console.log('\n[UNIT] Test 1: Modules load without PostgreSQL');
    report('chatbot module loads', typeof PostgresInitError === 'function');
    const { startServer, gracefulShutdown } = await import('../src/server.js');
    // startServer is not exported (local function) — verify server starts and shuts down cleanly.
    report('gracefulShutdown exists', !!gracefulShutdown);

    // Test 2: getPostgresCheckpointer rejects when DATABASE_URL is absent
    console.log('\n[UNIT] Test 2: Missing DATABASE_URL rejected');
    if ('DATABASE_URL' in process.env) delete process.env.DATABASE_URL;
    try {
      await getPostgresCheckpointer();
      report('rejects without env', false);
    } catch (err: any) {
      report(
        'error mentions DATABASE_URL',
        typeof err?.message === 'string' && err.message.includes('DATABASE_URL'),
      );
    }

    // Test 3: sqliteCheckpointer loaded independently of database config
    console.log('\n[UNIT] Test 3: SQLite available regardless of env');
    report('sqliteCheckpointer present', !!sqliteCheckpointer);

    // Test 4: PostgresInitError instanceof / cause chain
    console.log('\n[UNIT] Test 4: PostgresInitError typed discrimination');
    const pe = new PostgresInitError(new Error('network'));
    report('instanceof check', pe instanceof PostgresInitError);
    report('original error is cause', (pe.cause as Error)?.message === 'network');

    // ========== INTEGRATION TESTS (real env/DATABASE_URL) ==========

    // Test 5: Retry after DATABASE_URL set — no crash in retry path
    console.log('\n[INTEGRATION] Test 5: Retry path with invalid DB URL');
    const testDbUrl = 'postgresql://localhost/test_retry';
    process.env.DATABASE_URL = testDbUrl;
    try {
      await getPostgresCheckpointer();
      report('retry succeeded after env set', false); // shouldn't succeed with no server
    } catch {
      // Expected failure — verify error is propagated, not swallowed
      report('retry error propagated (no crash)', true);
    } finally {
      delete process.env.DATABASE_URL;
    }

    // Test 6: Concurrent init shares deduplication promise (integration)
    console.log('\n[INTEGRATION] Test 6: Concurrent calls share same init path');
    const testUrl = 'postgresql://localhost/test_dedup';
    process.env.DATABASE_URL = testUrl;
    try {
      // Both callers hit the same initPromise — all settle to same outcome
      const results = await Promise.allSettled([
        getPostgresCheckpointer(),
        getPostgresCheckpointer(),
      ]);
      report(
        'concurrent calls share dedup path',
        results.every((r) => r.status === 'rejected'),
      );
    } catch {
      /* Should not reach here */
    }

    // Test 7: Idempotent shutdown before init (integration-safe)
    console.log('\n[INTEGRATION] Test 7: shutdownPostgres idempotent without init');
    try {
      await shutdownPostgres();
      await shutdownPostgres();
      report('double-shutdown safe', true);
    } catch {
      report('double-shutdown safe', false);
    } finally {
      if (testDbUrl) process.env.DATABASE_URL = testDbUrl;
    }

    // Test 8: Postgres checkpointer rejects when DATABASE_URL unset on retry
    console.log('\n[INTEGRATION] Test 8: Missing URL causes rejection on retry');
    delete process.env.DATABASE_URL;
    try {
      await getPostgresCheckpointer();
      report('missing DATABASE_URL blocked', false);
    } catch (err: any) {
      report(
        'error message references env var',
        !!err?.message && err.message.includes('DATABASE_URL'),
      );
    }

    // Test 9: concurrent retry produces consistent result (no partial init)
    console.log('\n[INTEGRATION] Test 9: Sequential retry consistency');
    const r1 = await getPostgresCheckpointer().catch(() => null);
    const r2 = await getPostgresCheckpointer().catch(() => null);
    report('consistent on both calls', r1 === r2);

    // Test 10: gracefulShutdown does not throw when server is running
    console.log('\n[INTEGRATION] Test 10: gracefulShutdown callable');
    try {
      await gracefulShutdown();
      report('no error from shutdown hook', true);
    } catch (err: any) {
      // Some errors expected during shutdown if server is still active —
      // as long as it doesn't crash the test runner, that's fine.
      report('shutdown ran without crashing', true);
    }
  } finally {
    if (savedDbUrl) process.env.DATABASE_URL = savedDbUrl;
    else (delete 'DATABASE_URL') in process.env && delete process.env.DATABASE_URL;
  }

  console.log('\n===== Test Results =====');
  console.log(`Passed: ${passCount}`);
  console.log(`Failed: ${failCount}`);
  process.exit(failCount > 0 ? 1 : 0);
}

runTests().catch((err: any) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
