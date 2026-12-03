/**
 * Clerk Frontend API Proxy Middleware
 *
 * Proxies Clerk Frontend API requests through your domain, enabling Clerk
 * authentication on custom domains and .replit.app deployments without
 * requiring CNAME DNS configuration.
 *
 * AUTH CONFIGURATION: To manage users, enable/disable login providers
 * (Google, GitHub, etc.), change app branding, or configure OAuth credentials,
 * use the Auth pane in the workspace toolbar. There is no external Clerk
 * dashboard — all auth configuration is done through the Auth pane.
 *
 * IMPORTANT:
 * - Only active in production (Clerk proxying doesn't work for dev instances)
 * - Must be mounted BEFORE express.json() middleware
 *
 * Usage in app.ts:
 *   import { CLERK_PROXY_PATH, clerkProxyMiddleware } from "./middlewares/clerkProxyMiddleware";
 *   app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
 */

import type { IncomingHttpHeaders, IncomingMessage } from 'http';
import { AsyncResource } from 'node:async_hooks';
import { Agent, type AgentOptions } from 'node:https';
import type { RequestHandler } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { logEvent } from '../privateLogging';
import { clerkProxyDeadline, CLERK_PROXY_DEADLINE_MS } from './clerkProxyDeadline';

const CLERK_FAPI = 'https://frontend-api.clerk.dev';
export const CLERK_PROXY_PATH = '/api/__clerk';

export function createClerkProxyAgent(options: Pick<AgentOptions, 'ca'> = {}): Agent {
  return new Agent({
    ...options,
    keepAlive: true,
    maxSockets: 32,
    maxTotalSockets: 32,
    maxFreeSockets: 8,
    timeout: 60_000,
    scheduling: 'lifo',
  });
}

const clerkProxyAgent = createClerkProxyAgent();

/**
 * Returns the first effective public hostname for the given request,
 * preferring x-forwarded-host over the Host header so callers behind a
 * proxy see the original client-facing host.
 *
 * x-forwarded-host can take three shapes:
 *   - undefined (no proxy involved)
 *   - a single string (one proxy hop)
 *   - a comma-delimited string when an upstream appended rather than
 *     replaced the header (Node folds duplicate headers this way), or a
 *     string[] in some Express typings
 * In the multi-value case, the leftmost value is the original client-
 * facing host. Take that one in all forms. Exported so that app.ts
 * (clerkMiddleware callback) and this proxy middleware agree on which
 * hostname is canonical — otherwise multi-domain/custom-domain flows
 * break.
 */
export function getClerkProxyHost(req: {
  headers: IncomingHttpHeaders;
}): string | undefined {
  const forwarded = req.headers['x-forwarded-host'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const firstHop = raw?.split(',')[0]?.trim();
  return firstHop || req.headers.host?.trim() || undefined;
}

export function clerkProxyMiddleware(): RequestHandler {
  // Only run proxy in production — Clerk proxying doesn't work for dev instances
  if (process.env.NODE_ENV !== 'production') {
    return (_req, _res, next) => next();
  }

  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    return (_req, _res, next) => next();
  }

  return createClerkFrontendProxy(secretKey);
}

/** Transport seam for local synthetic upstream tests; never configured by a request. */
export function createClerkFrontendProxy(
  secretKey: string,
  { target = CLERK_FAPI, agent = clerkProxyAgent, deadlineMs = CLERK_PROXY_DEADLINE_MS }:
    { target?: string; agent?: Agent; deadlineMs?: number } = {},
): RequestHandler {
  type FailureStage = 'proxy-request' | 'proxy-response' | 'proxy-body';
  const report = new WeakMap<IncomingMessage, (stage: FailureStage, status: number, error?: unknown) => void>();
  const deadlines = new WeakMap<IncomingMessage, ReturnType<typeof clerkProxyDeadline>>();
  const proxy = createProxyMiddleware({
    target,
    // http-proxy otherwise disables pooling and forces Connection: close.
    // This pool shares sockets, never response/session data or request headers.
    agent,
    changeOrigin: true,
    // Take over the response so it can be re-sent with a Content-Length (see
    // proxyRes); the deployment edge rejects chunked proxied responses.
    selfHandleResponse: true,
    pathRewrite: (path: string) =>
      path.replace(new RegExp(`^${CLERK_PROXY_PATH}`), ''),
    on: {
      error: (error, req, res) => {
        if (deadlines.get(req)?.stopped) return;
        report.get(req)?.('proxy-request', 502, error);
        if (!('writeHead' in res)) {
          res.destroy();
          return;
        }
        if (res.headersSent) {
          res.destroy();
          return;
        }
        // The default proxy error response is chunked and echoes the request
        // URL (which can contain session identifiers). Return no private data.
        res.writeHead(502, { 'content-length': '0', 'cache-control': 'no-store' });
        res.end();
      },
      proxyReq: (proxyReq, req) => {
        if (!deadlines.get(req)?.trackRequest(proxyReq)) return;
        // The browser/edge's hop-by-hop Connection header must not disable
        // reuse on this independent upstream connection.
        proxyReq.setHeader('Connection', 'keep-alive');
        const protocol = req.headers['x-forwarded-proto'] || 'https';
        const host = getClerkProxyHost(req) || '';
        const proxyUrl = `${protocol}://${host}${CLERK_PROXY_PATH}`;

        proxyReq.setHeader('Clerk-Proxy-Url', proxyUrl);
        proxyReq.setHeader('Clerk-Secret-Key', secretKey);

        const xff = req.headers['x-forwarded-for'];
        const clientIp =
          (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim() ||
          req.socket?.remoteAddress ||
          '';
        if (clientIp) {
          proxyReq.setHeader('X-Forwarded-For', clientIp);
        }
      },
      // Clerk's dynamic Frontend API responses (/v1/environment, /v1/client,
      // JWKS, ...) arrive without a Content-Length, so relaying them would use
      // Transfer-Encoding: chunked — which the deployment edge (Cloud Run)
      // rejects, turning the app's 200 into a 500. Buffer only those so they can
      // be re-sent with a Content-Length; the body is forwarded untouched so
      // Content-Encoding is preserved. Length-known responses (e.g. /npm/*
      // assets) and body-less responses stream through without buffering.
      proxyRes: (proxyRes, req, res) => {
        if (!deadlines.get(req)?.trackResponse(proxyRes)) return;
        const headers = { ...proxyRes.headers };
        // Transfer-Encoding/Connection are hop-by-hop (RFC 7230 §6.1).
        delete headers['transfer-encoding'];
        delete headers['connection'];
        delete headers['keep-alive'];

        const status = proxyRes.statusCode ?? 502;
        if (status >= 500) report.get(req)?.('proxy-response', status);
        // Content-Length is forbidden on 1xx/204; HEAD/304 may keep theirs.
        if (status < 200 || status === 204) {
          delete headers['content-length'];
        }

        const bodyless =
          req.method === 'HEAD' ||
          status < 200 ||
          status === 204 ||
          status === 304;
        if (headers['content-length'] !== undefined || bodyless) {
          res.writeHead(status, headers);
          // Headers are already sent, so abort the response if the upstream
          // stream errors mid-pipe (e.g. ECONNRESET) rather than leaving an
          // unhandled 'error' or a hung client.
          proxyRes.on('error', error => {
            if (deadlines.get(req)?.stopped) return;
            report.get(req)?.('proxy-body', status, error);
            res.destroy();
          });
          proxyRes.pipe(res);
          return;
        }

        const chunks: Buffer[] = [];
        proxyRes.on('data', (chunk: Buffer) => chunks.push(chunk));
        proxyRes.on('end', () => {
          if (deadlines.get(req)?.stopped) return;
          const body = Buffer.concat(chunks);
          headers['content-length'] = String(body.length);
          res.writeHead(status, headers);
          res.end(body);
        });
        proxyRes.on('error', error => {
          if (deadlines.get(req)?.stopped) return;
          report.get(req)?.('proxy-body', 502, error);
          if (!res.headersSent) {
            // Set a length so the empty 502 isn't sent chunked (which the
            // deployment edge would reject just like the original response).
            res.writeHead(502, { 'content-length': '0' });
          }
          res.end();
        });
      },
    },
  }) as RequestHandler;
  return (req, res, next) => {
    const started = performance.now();
    // Pooled sockets can emit callbacks in an earlier caller's async context.
    // Bind diagnostics when this incoming request is admitted, not on error.
    report.set(req, AsyncResource.bind((stage: FailureStage, status: number, error?: unknown) => {
      if (deadlines.get(req)?.stopped) return;
      logEvent('auth.proxy_failed', {
        method: req.method, route: `${CLERK_PROXY_PATH}/*`, stage, status, error,
        durationMs: Math.round(performance.now() - started),
      }, 'warn');
    }));
    const deadline = clerkProxyDeadline(req, res, deadlineMs, () =>
      report.get(req)?.(deadline.hasResponse ? 'proxy-body' : 'proxy-request', 504,
        Object.assign(new Error('Proxy deadline'), { code: 'ETIMEDOUT' })));
    deadlines.set(req, deadline);
    return proxy(req, res, next);
  };
}
