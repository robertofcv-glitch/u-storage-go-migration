import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { createServer, request, type Server, type IncomingHttpHeaders } from 'node:http';
import { gzipSync } from 'node:zlib';
import express from 'express';
import { createClerkFrontendProxy, createClerkProxyAgent, CLERK_PROXY_PATH } from './clerkProxyMiddleware';
import { installPrivateConsole, requestLogging } from '../privateLogging';
import { CLERK_PROXY_DEADLINE_MS } from './clerkProxyDeadline';

async function listen(server: Server): Promise<number> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

function fetchProxy(port: number, pathname: string, options: {
  method?: string; headers?: IncomingHttpHeaders; body?: string;
} = {}) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, path: `${CLERK_PROXY_PATH}${pathname}`,
      method: options.method || 'GET',
      // Each downstream caller closes its own connection. This must not force
      // the proxy's independent upstream connection to close.
      agent: false,
      headers: {
        'x-forwarded-host': 'synthetic.example.test, internal.invalid',
        'x-forwarded-proto': 'https',
        ...options.headers,
      },
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({
        status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks),
      }));
    });
    req.setTimeout(5_000, () => req.destroy(new Error('Synthetic proxy deadline')));
    req.on('error', reject);
    req.end(options.body);
  });
}

test('Clerk proxy pool is bounded and retains TLS verification', () => {
  assert.equal(CLERK_PROXY_DEADLINE_MS, 15_000);
  const agent = createClerkProxyAgent();
  try {
    assert.equal(agent.keepAlive, true);
    assert.equal(agent.maxSockets, 32);
    assert.equal(agent.maxTotalSockets, 32);
    assert.equal(agent.maxFreeSockets, 8);
    assert.equal(agent.options.timeout, 60_000);
    assert.equal(agent.scheduling, 'lifo');
    assert.notEqual(agent.options.rejectUnauthorized, false);
  } finally {
    agent.destroy();
  }
});

test('Clerk proxy reuses TLS connections without sharing caller state or retrying token requests',
  { timeout: 20_000 }, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'clerk-proxy-transport-'));
    const keyPath = path.join(directory, 'synthetic-key.pem');
    const certPath = path.join(directory, 'synthetic-cert.pem');
    // Ephemeral test-only certificate; never reads a workspace credential or
    // contacts Clerk. Trust only this certificate in the synthetic test agent.
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', keyPath, '-out', certPath, '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=IP:127.0.0.1',
    ], { stdio: 'ignore' });
    const cert = await readFile(certPath);
    const lines: string[] = [];
    const restore = installPrivateConsole(line => lines.push(line));
    const agent = createClerkProxyAgent({ ca: cert });
    const observed: Array<{ url: string; cookie?: string; authorization?: string; body: string }> = [];
    let tlsConnections = 0;
    const compressed = gzipSync(Buffer.from('{"environment":"synthetic"}'));
    const upstream = createHttpsServer({ key: await readFile(keyPath), cert }, async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      observed.push({
        url: req.url!, cookie: req.headers.cookie, authorization: req.headers.authorization,
        body: Buffer.concat(chunks).toString(),
      });
      assert.equal(req.headers['clerk-secret-key'], 'synthetic-proxy-secret');
      assert.equal(req.headers['clerk-proxy-url'], 'https://synthetic.example.test/api/__clerk');
      assert.equal(req.headers.connection, 'keep-alive');
      if (req.url?.startsWith('/v1/client/sessions/synthetic-reset/tokens')) {
        req.socket.destroy();
      } else if (req.url === '/provider-failure') {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end('{"error":"synthetic_provider_failure"}');
      } else if (req.url === '/truncated') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"incomplete":');
        setImmediate(() => req.socket.destroy());
      } else if (req.url === '/v1/environment') {
        res.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'application/json' });
        res.write(compressed.subarray(0, 7));
        res.end(compressed.subarray(7));
      } else if (req.url === '/head') {
        res.writeHead(200, { 'content-length': '15' });
        res.end();
      } else if (req.url === '/empty') {
        res.writeHead(204);
        res.end();
      } else if (req.url === '/denied') {
        const body = '{"error":"synthetic_denial"}';
        res.writeHead(401, { 'content-length': String(Buffer.byteLength(body)) });
        res.end(body);
      } else {
        res.writeHead(200, {
          'content-type': 'application/json', 'cache-control': 'no-store',
          'set-cookie': ['synthetic-session=updated; HttpOnly; Secure', 'synthetic-marker=one; Secure'],
        });
        res.write('{"caller":');
        res.end(JSON.stringify(req.headers.cookie || 'none') + '}');
      }
    });
    upstream.on('secureConnection', () => { tlsConnections++; });
    const upstreamPort = await listen(upstream);
    const app = express();
    app.use(requestLogging);
    app.use(CLERK_PROXY_PATH, createClerkFrontendProxy('synthetic-proxy-secret', {
      target: `https://127.0.0.1:${upstreamPort}`, agent,
    }));
    const server = createServer(app);
    try {
      const port = await listen(server);
      const tokenPath = '/v1/client/sessions/synthetic-session/tokens?template=synthetic';
      const first = await fetchProxy(port, tokenPath, {
        method: 'POST', body: 'caller=one',
        headers: { cookie: 'synthetic-caller=one', authorization: 'Bearer synthetic-one' },
      });
      assert.equal(first.status, 200);
      assert.deepEqual(JSON.parse(first.body.toString()), { caller: 'synthetic-caller=one' });
      assert.equal(first.headers['cache-control'], 'no-store');
      assert.equal(first.headers['content-length'], String(first.body.length));
      assert.equal(first.headers['transfer-encoding'], undefined);
      assert.equal(first.headers['set-cookie']?.length, 2);

      const second = await fetchProxy(port, tokenPath, {
        method: 'POST', body: 'caller=two', headers: { cookie: 'synthetic-caller=two' },
      });
      assert.deepEqual(JSON.parse(second.body.toString()), { caller: 'synthetic-caller=two' });
      assert.equal(observed[0].authorization, 'Bearer synthetic-one');
      assert.equal(observed[1].authorization, undefined, 'authorization is not retained on a pooled socket');
      assert.deepEqual(observed.slice(0, 2).map(row => row.body), ['caller=one', 'caller=two']);
      assert.equal(observed[0].url, tokenPath, 'method, path and query are not rewritten beyond the proxy prefix');
      assert.equal(observed[1].url, tokenPath);

      const environment = await fetchProxy(port, '/v1/environment');
      assert.equal(environment.status, 200);
      assert.equal(environment.headers['content-encoding'], 'gzip');
      assert.equal(environment.headers['content-length'], String(compressed.length));
      assert.deepEqual(environment.body, compressed, 'chunked compressed response remains byte-exact');
      assert.equal(observed[2].cookie, undefined, 'cookies are not retained between callers');

      const head = await fetchProxy(port, '/head', { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers['content-length'], '15');
      assert.equal(head.body.length, 0);
      const empty = await fetchProxy(port, '/empty');
      assert.equal(empty.status, 204);
      assert.equal(empty.headers['content-length'], undefined);
      assert.equal(empty.body.length, 0);

      const denied = await fetchProxy(port, '/denied', { method: 'POST' });
      assert.equal(denied.status, 401);
      assert.deepEqual(JSON.parse(denied.body.toString()), { error: 'synthetic_denial' });
      assert.equal(observed.length, 6, 'one upstream request per caller, with no automatic token retry');
      assert.equal(tlsConnections, 1, 'six independent callers reuse one upstream TLS connection');

      const providerFailure = await fetchProxy(port, '/provider-failure');
      assert.equal(providerFailure.status, 503, 'upstream status is preserved, not treated as session expiry');
      assert.equal(providerFailure.body.toString(), '{"error":"synthetic_provider_failure"}');
      assert.equal(providerFailure.headers['content-length'], String(providerFailure.body.length));

      const reset = await fetchProxy(port, '/v1/client/sessions/synthetic-reset/tokens?private=synthetic-token', {
        method: 'POST', body: 'synthetic-private-body',
        headers: { authorization: 'Bearer synthetic-token', 'x-request-id': 'untrusted-correlation' },
      });
      assert.equal(reset.status, 502);
      assert.equal(reset.body.length, 0);
      assert.equal(reset.headers['content-length'], '0');
      assert.equal(reset.headers['transfer-encoding'], undefined);
      assert.equal(reset.headers['cache-control'], 'no-store');
      assert.equal(observed.length, 8, 'a failed token request is never retried');

      const truncated = await fetchProxy(port, '/truncated');
      assert.equal(truncated.status, 502);
      assert.equal(truncated.body.length, 0, 'an incomplete response is not returned as successful JSON');
      assert.equal(truncated.headers['content-length'], '0');

      const events = lines.map(line => JSON.parse(line));
      const failures = events.filter(event => event.event === 'auth.proxy_failed');
      const httpFailure = failures.find(event => event.stage === 'proxy-response');
      assert.equal(httpFailure.status, 503);
      assert.equal(httpFailure.requestId, providerFailure.headers['x-request-id']);
      const transportFailure = failures.find(event => event.stage === 'proxy-request');
      assert.equal(transportFailure.code, 'ECONNRESET');
      assert.equal(transportFailure.requestId, reset.headers['x-request-id'],
        'a reused socket must not attribute an error to its previous caller');
      assert.match(transportFailure.requestId, /^[0-9a-f-]{36}$/);
      assert.ok(failures.some(event => event.stage === 'proxy-body' &&
        event.requestId === truncated.headers['x-request-id']));
      assert.ok(events.filter(event => event.event === 'http.request').every(event =>
        event.route === '/api/__clerk/*'));
      assert.doesNotMatch(lines.join('\n'),
        /synthetic-caller|synthetic-session|synthetic-reset|synthetic-token|synthetic-private-body|synthetic-proxy-secret|untrusted-correlation/);
    } finally {
      agent.destroy();
      await close(server);
      await close(upstream);
      await rm(directory, { recursive: true, force: true });
      restore();
    }
  });

test('Clerk proxy bounds headers, trickled bodies and queued calls without retrying or cancelling other callers',
  { timeout: 20_000 }, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'clerk-proxy-deadline-'));
    const keyPath = path.join(directory, 'key.pem');
    const certPath = path.join(directory, 'cert.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', keyPath, '-out', certPath, '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=IP:127.0.0.1',
    ], { stdio: 'ignore' });
    const cert = await readFile(certPath);
    const agent = createClerkProxyAgent({ ca: cert });
    const queueAgent = createClerkProxyAgent({ ca: cert });
    queueAgent.maxSockets = 1;
    queueAgent.maxTotalSockets = 1;
    const lines: string[] = [];
    const restore = installPrivateConsole(line => lines.push(line));
    const seen: string[] = [];
    const closed: string[] = [];
    let releaseOccupier: (() => void) | undefined;
    let signalOccupier!: () => void;
    const occupied = new Promise<void>(resolve => { signalOccupier = resolve; });
    let signalAbort!: () => void;
    const abortStarted = new Promise<void>(resolve => { signalAbort = resolve; });
    const upstream = createHttpsServer({ key: await readFile(keyPath), cert }, (req, res) => {
      seen.push(req.url!);
      res.on('close', () => closed.push(req.url!));
      if (req.url === '/occupy') {
        releaseOccupier = () => res.end('occupied');
        signalOccupier();
      } else if (req.url?.startsWith('/late-headers')) {
        const timer = setTimeout(() => res.end('late private response'), 2_000);
        res.on('close', () => clearTimeout(timer));
      } else if (req.url === '/trickle') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const timer = setInterval(() => res.write(' '), 20);
        res.on('close', () => clearInterval(timer));
      } else if (req.url === '/known-length-stall') {
        res.writeHead(200, { 'content-length': '10000' });
        res.write('partial');
      } else if (req.url === '/disconnect') {
        signalAbort();
      } else {
        res.end('healthy');
      }
    });
    const upstreamPort = await listen(upstream);
    const target = `https://127.0.0.1:${upstreamPort}`;
    const app = express();
    app.use(requestLogging);
    const ordinary = createClerkFrontendProxy('synthetic-private-secret', { target, agent, deadlineMs: 250 });
    const queued = createClerkFrontendProxy('synthetic-private-secret', { target, agent: queueAgent, deadlineMs: 250 });
    app.use(CLERK_PROXY_PATH, (req, res, next) => (req.path === '/queued' ? queued : ordinary)(req, res, next));
    const server = createServer(app);
    try {
      const port = await listen(server);
      const started = performance.now();
      const [slow, healthy] = await Promise.all([
        fetchProxy(port, '/late-headers?private=synthetic-session', {
          method: 'POST', body: 'synthetic-private-body',
          headers: { cookie: 'synthetic-private-cookie' },
        }),
        fetchProxy(port, '/healthy'),
      ]);
      assert.equal(slow.status, 504);
      assert.equal(slow.body.length, 0);
      assert.equal(slow.headers['content-length'], '0');
      assert.equal(slow.headers['transfer-encoding'], undefined);
      assert.equal(slow.headers['cache-control'], 'no-store');
      assert.ok(performance.now() - started < 1_500, 'header wait obeys the total deadline');
      assert.equal(healthy.status, 200);
      assert.equal(healthy.body.toString(), 'healthy', 'another caller is not cancelled');

      const trickleStarted = performance.now();
      const trickled = await fetchProxy(port, '/trickle');
      assert.equal(trickled.status, 504);
      assert.equal(trickled.body.length, 0, 'buffered partial content never becomes successful JSON');
      assert.ok(performance.now() - trickleStarted < 1_500,
        'incoming chunks must not reset the total deadline');
      await assert.rejects(fetchProxy(port, '/known-length-stall'), /aborted|reset|closed/i);

      const occupier = new Promise<void>((resolve, reject) => {
        const req = httpsRequest(`${target}/occupy`, { agent: queueAgent }, res => {
          res.resume();
          res.on('end', resolve);
        });
        req.on('error', reject);
        req.end();
      });
      await occupied;
      const queueStarted = performance.now();
      const queuedResult = await fetchProxy(port, '/queued', { method: 'POST' });
      assert.equal(queuedResult.status, 504);
      assert.ok(performance.now() - queueStarted < 1_500, 'pool queue wait is included');
      releaseOccupier!();
      await occupier;
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.ok(!seen.includes('/queued'), 'expired queued token work is not sent later');

      const downstream = request({ hostname: '127.0.0.1', port,
        path: `${CLERK_PROXY_PATH}/disconnect`, method: 'POST', agent: false });
      downstream.on('error', () => {});
      downstream.end();
      await abortStarted;
      downstream.destroy();
      await new Promise(resolve => setTimeout(resolve, 350));
      assert.ok(closed.includes('/disconnect'), 'client disconnect aborts its upstream request');
      assert.ok(closed.includes('/trickle'), 'deadline stops the upstream body stream');
      assert.equal((await fetchProxy(port, '/healthy')).status, 200, 'the shared pool remains usable');

      const failures = lines.map(line => JSON.parse(line)).filter(event => event.event === 'auth.proxy_failed');
      const timeouts = failures.filter(event => event.code === 'ETIMEDOUT');
      assert.equal(timeouts.length, 4, 'one timeout per expired request, no false timeout after success or disconnect');
      assert.equal(timeouts.find(event => event.requestId === slow.headers['x-request-id'])?.stage, 'proxy-request');
      assert.equal(timeouts.find(event => event.requestId === trickled.headers['x-request-id'])?.stage, 'proxy-body');
      assert.ok(timeouts.every(event => event.status === 504 && event.durationMs >= 200 && event.durationMs < 1_500));
      assert.equal(seen.filter(url => url.startsWith('/late-headers')).length, 1,
        'an uncertain token operation is never automatically retried');
      assert.doesNotMatch(lines.join('\n'),
        /synthetic-session|synthetic-private|late private response|partial/);
    } finally {
      releaseOccupier?.();
      agent.destroy();
      queueAgent.destroy();
      await close(server);
      await close(upstream);
      await rm(directory, { recursive: true, force: true });
      restore();
    }
  });
