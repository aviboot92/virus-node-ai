import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';

import { shutdownServer } from '../src/serverLifecycle.js';

test('PostgreSQL cleanup waits until active HTTP request finishes', async () => {
  let releaseRequest!: () => void;
  let signalRequestStarted!: () => void;

  const requestStarted = new Promise<void>((resolve) => {
    signalRequestStarted = resolve;
  });

  const requestRelease = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });

  const server = http.createServer(async (_req, res) => {
    signalRequestStarted();

    await requestRelease;

    res.end('request completed');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();

  assert.ok(address && typeof address !== 'string');

  let postgresShutdownStarted = false;

  const responsePromise = new Promise<string>((resolve, reject) => {
    http
      .get(
        {
          hostname: '127.0.0.1',
          port: address.port,
          path: '/',
        },
        (res) => {
          let body = '';

          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => resolve(body));
          res.on('error', reject);
        },
      )
      .on('error', reject);
  });

  try {
    await requestStarted;

    const shutdownPromise = shutdownServer(server, async () => {
      postgresShutdownStarted = true;
    });

    // Allow shutdown to start while the request is still held open.
    await new Promise<void>((resolve) => setTimeout(resolve, 50));

    assert.equal(
      postgresShutdownStarted,
      false,
      'PostgreSQL must not close while HTTP requests are active',
    );

    releaseRequest();

    const response = await responsePromise;
    await shutdownPromise;

    assert.equal(response, 'request completed');
    assert.equal(postgresShutdownStarted, true);
  } finally {
    releaseRequest();

    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});
