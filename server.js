import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { AuthError, currentUser, finishLogin, listLogs, loginUrl, signedIn, signOut, userInfo } from './mcp.js';

const PORT = Number(process.env.PORT ?? 7777);
const SITE = process.env.DD_SITE ?? 'datadoghq.com';
const page = await readFile(new URL('./index.html', import.meta.url));
const logo = await readFile(new URL('./public/mini-dog.svg', import.meta.url));
const modules = {
  '/log-file.js': await readFile(new URL('./log-file.js', import.meta.url)),
  '/columns.js': await readFile(new URL('./columns.js', import.meta.url)),
};

// The web app is app.<site> for top-level sites (datadoghq.com, datadoghq.eu) but the site itself for regional ones (us5.datadoghq.com).
export const appOrigin = site => `https://${site.split('.').length > 2 ? site : `app.${site}`}`;

export function toRow({ id, attributes: a = {} }) {
  return {
    id,
    time: a.timestamp ?? '',
    status: String(a.status ?? 'info').toLowerCase(),
    service: a.service ?? '',
    host: a.host ?? '',
    message: a.message ?? '',
    tags: a.tags ?? [],
    attributes: a.attributes ?? {},
  };
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'content-type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

export async function handler(req, res) {
  // Blocks DNS rebinding: a remote page must not be able to read logs through this proxy.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return send(res, 403, { error: 'Forbidden host' });
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/') return send(res, 200, page, 'text/html; charset=utf-8');
  if (req.method === 'GET' && url.pathname === '/public/mini-dog.svg') return send(res, 200, logo, 'image/svg+xml');
  if (req.method === 'GET' && Object.hasOwn(modules, url.pathname)) return send(res, 200, modules[url.pathname], 'text/javascript; charset=utf-8');
  if (req.method === 'GET' && url.pathname === '/api/config') return send(res, 200, { app: appOrigin(SITE) });
  if (req.method === 'GET' && url.pathname === '/auth/login') {
    try {
      res.writeHead(302, { location: await loginUrl(`http://${req.headers.host}/auth/callback`) }).end();
    } catch (e) {
      send(res, 502, e.message, 'text/plain; charset=utf-8');
    }
    return;
  }
  if (req.method === 'GET' && url.pathname === '/auth/callback') {
    try {
      await finishLogin(url.searchParams);
      res.writeHead(302, { location: '/' }).end();
    } catch (e) {
      send(res, 400, e.message, 'text/plain; charset=utf-8');
    }
    return;
  }
  const { DD_API_KEY, DD_APP_KEY } = process.env;
  const useKeys = Boolean(DD_API_KEY && DD_APP_KEY);
  if (req.method === 'GET' && url.pathname === '/api/session') {
    if (!useKeys && !signedIn()) return send(res, 200, { user: null });
    try {
      const user = useKeys ? await currentUserWithKeys(DD_API_KEY, DD_APP_KEY) : await currentUser();
      return send(res, 200, { user, canSignOut: !useKeys });
    } catch (e) {
      if (!useKeys && !(e instanceof AuthError)) return send(res, 200, { user: null, canSignOut: true });
      return send(res, e instanceof AuthError ? 401 : e.status ?? 502, { error: e.message });
    }
  }
  if (req.method === 'POST' && url.pathname === '/auth/logout') {
    if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'Expected a JSON body' });
    await signOut();
    return send(res, 200, { ok: true });
  }
  if (req.method !== 'POST' || url.pathname !== '/api/search') return send(res, 404, { error: 'Not found' });
  if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'Expected a JSON body' });

  if (!useKeys && !signedIn()) return send(res, 401, { error: new AuthError().message, login: true });

  let q;
  try {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    q = JSON.parse(raw) ?? {};
  } catch {
    return send(res, 400, { error: 'Invalid JSON body' });
  }

  const body = {
    filter: {
      query: typeof q.query === 'string' && q.query.trim() ? q.query : '*',
      from: typeof q.from === 'string' ? q.from : 'now-15m',
      to: typeof q.to === 'string' ? q.to : 'now',
    },
    sort: '-timestamp',
    page: { limit: Math.min(Math.max(Number(q.limit) || 100, 1), 1000) },
  };
  if (typeof q.cursor === 'string') body.page.cursor = q.cursor;

  try {
    const data = useKeys ? await searchWithKeys(body, DD_API_KEY, DD_APP_KEY) : await listLogs(body);
    send(res, 200, {
      rows: (data.data ?? []).map(toRow),
      cursor: data.meta?.page?.after ?? null,
      elapsed: data.meta?.elapsed ?? null,
    });
  } catch (e) {
    if (e instanceof AuthError) return send(res, 401, { error: e.message, login: true });
    send(res, e.status ?? 502, { error: e.message });
  }
}

async function currentUserWithKeys(apiKey, appKey) {
  let r;
  try {
    r = await fetch(`https://api.${SITE}/api/v2/current_user`, {
      headers: { 'DD-API-KEY': apiKey, 'DD-APPLICATION-KEY': appKey },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new Error(`Could not reach Datadog at api.${SITE}: ${e.message}`);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.errors?.join('; ') || `Datadog returned HTTP ${r.status}`), { status: r.status });
  return userInfo(data);
}

async function searchWithKeys(body, apiKey, appKey) {
  let r;
  try {
    r = await fetch(`https://api.${SITE}/api/v2/logs/events/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'DD-API-KEY': apiKey, 'DD-APPLICATION-KEY': appKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new Error(`Could not reach Datadog at api.${SITE}: ${e.message}`);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.errors?.join('; ') || `Datadog returned HTTP ${r.status}`), { status: r.status });
  return data;
}

if (import.meta.main) {
  createServer(handler).listen(PORT, '127.0.0.1', () => console.log(`mini dog running at http://localhost:${PORT}`));
}
