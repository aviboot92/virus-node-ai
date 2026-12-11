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
    console.log('\n[UNIT] Test 1: Modules load without PostgreSQL');
    report('chatbot module loads', typeof PostgresInitError === 'function');

    const { gracefulShutdown } = await import('../src/server.js');
    report('gracefulShutdown exists', typeof gracefulShutdown === 'function');

    console.log('\n[UNIT] Test 2: Missing DATABASE_URL rejected');
    delete process.env.DATABASE_URL;

    try {
      await getPostgresCheckpointer();
      report('rejects without env', false);
    } catch (err: any) {
      report(
        'error mentions DATABASE_URL',
        typeof err?.message === 'string' && err.message.includes('DATABASE_URL'),
      );
    }

    console.log('\n[UNIT] Test 3: SQLite available regardless of env');
    report('sqliteCheckpointer present', !!sqliteCheckpointer);

    console.log('\n[UNIT] Test 4: PostgresInitError typed discrimination');
    const pe = new PostgresInitError(new Error('network'));
    report('instanceof check', pe instanceof PostgresInitError);
    report('original error is cause', (pe.cause as Error)?.message === 'network');

    console.log('\n[INTEGRATION] Test 5: Retry path with invalid DB URL');
    process.env.DATABASE_URL = 'postgresql://localhost/test_retry';

    try {
      await getPostgresCheckpointer();
      report('invalid DB URL rejected', false);
    } catch {
      report('retry error propagated', true);
    }

    console.log('\n[INTEGRATION] Test 6: Concurrent initialization deduplication');
    process.env.DATABASE_URL = 'postgresql://localhost/test_dedup';

    const results = await Promise.allSettled([
      getPostgresCheckpointer(),
      getPostgresCheckpointer(),
    ]);

    report(
      'both concurrent calls settle consistently',
      results.every((result) => result.status === 'rejected'),
    );

    console.log('\n[INTEGRATION] Test 7: Missing URL rejected after failed initialization');
    delete process.env.DATABASE_URL;

    try {
      await getPostgresCheckpointer();
      report('missing DATABASE_URL blocked', false);
    } catch (err: any) {
      report(
        'error references DATABASE_URL',
        typeof err?.message === 'string' && err.message.includes('DATABASE_URL'),
      );
    }

    console.log('\n[INTEGRATION] Test 8: Sequential retry consistency');

    const r1 = await getPostgresCheckpointer().catch(() => null);
    const r2 = await getPostgresCheckpointer().catch(() => null);

    report('consistent result on both calls', r1 === r2);

    console.log('\n[INTEGRATION] Test 9: PostgreSQL shutdown is idempotent');

    try {
      await shutdownPostgres();
      await shutdownPostgres();
      report('double shutdown safe', true);
    } catch {
      report('double shutdown safe', false);
    }

    console.log('\n[INTEGRATION] Test 10: Graceful shutdown callable');

    try {
      await gracefulShutdown();
      report('graceful shutdown completed', true);
    } catch {
      report('graceful shutdown completed', false);
    }
  } finally {
    if (savedDbUrl) process.env.DATABASE_URL = savedDbUrl;
    else delete process.env.DATABASE_URL;
  }

  console.log('\n===== Test Results =====');
  console.log(`Passed: ${passCount}`);
  console.log(`Failed: ${failCount}`);

  if (failCount > 0) process.exitCode = 1;
}

runTests().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exitCode = 1;
});
