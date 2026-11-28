import { createHash, randomBytes } from 'node:crypto';
import { access, mkdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const SITE = process.env.DD_SITE ?? 'datadoghq.com';
export const MCP_URL = `https://mcp.${SITE}/v1/mcp`;
const STORE = join(homedir(), '.mini-dog', 'auth.json');

export class AuthError extends Error {
  constructor(message = 'Sign in with Datadog to search logs.') { super(message); }
}

const LEGACY_STORE = join(homedir(), '.minidog', 'auth.json');
if (!await exists(STORE) && await exists(LEGACY_STORE)) {
  await mkdir(dirname(STORE), { recursive: true, mode: 0o700 });
  await rename(LEGACY_STORE, STORE);
  await rmdir(dirname(LEGACY_STORE)).catch(() => {});
}
let auth = await readFile(STORE, 'utf8').then(JSON.parse, () => ({}));
function exists(path) {
  return access(path).then(() => true, () => false);
}
async function save() {
  await mkdir(dirname(STORE), { recursive: true, mode: 0o700 });
  await writeFile(STORE, JSON.stringify(auth), { mode: 0o600 });
}

const b64url = buf => buf.toString('base64url');
let meta;
async function discover() {
  if (!meta) {
    const r = await fetch(`https://mcp.${SITE}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`Datadog sign-in discovery failed: HTTP ${r.status}`);
    meta = await r.json();
  }
  return meta;
}

export const signedIn = () => Boolean(auth.refreshToken || auth.accessToken);

export async function signOut() {
  await refreshing?.catch(() => {});
  const { clientId, refreshToken, accessToken } = auth;
  auth = { clientId, redirectUri: auth.redirectUri };
  session = null;
  ready = false;
  await save();
  await Promise.allSettled([
    refreshToken && revoke(clientId, refreshToken, 'refresh_token'),
    accessToken && revoke(clientId, accessToken, 'access_token'),
  ]);
}

// Datadog doesn't advertise a revocation endpoint for MCP clients, so this is best effort and failures are ignored.
async function revoke(clientId, token, hint) {
  const m = await discover();
  await fetch(new URL('/oauth2/v1/revoke', m.token_endpoint).href, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token, token_type_hint: hint, client_id: clientId }),
    signal: AbortSignal.timeout(10_000),
  });
}

const pending = new Map();

export async function loginUrl(redirectUri) {
  const m = await discover();
  if (!auth.clientId || auth.redirectUri !== redirectUri) {
    const r = await fetch(m.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'mini dog',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const reg = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Datadog rejected app registration: ${reg.error_description ?? reg.error ?? `HTTP ${r.status}`}`);
    auth = { clientId: reg.client_id, redirectUri };
    await save();
  }
  const verifier = b64url(randomBytes(32));
  const state = b64url(randomBytes(16));
  pending.set(state, verifier);
  const url = new URL(m.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: auth.clientId,
    redirect_uri: redirectUri,
    scope: 'mcp_all',
    state,
    code_challenge: b64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    resource: MCP_URL,
  });
  return url.href;
}

export async function finishLogin(params) {
  const verifier = pending.get(params.get('state'));
  pending.delete(params.get('state'));
  if (params.get('error')) throw new AuthError(params.get('error_description') ?? params.get('error'));
  if (!verifier) throw new AuthError('This sign-in link expired. Start sign-in again from mini dog.');
  await token({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: auth.redirectUri, code_verifier: verifier });
  ready = false;
}

async function token(params) {
  const m = await discover();
  const r = await fetch(m.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: auth.clientId, resource: MCP_URL }),
    signal: AbortSignal.timeout(30_000),
  });
  const t = await r.json().catch(() => ({}));
  if (!r.ok) throw new AuthError(`Datadog sign-in failed: ${t.error_description ?? t.error ?? `HTTP ${r.status}`}`);
  auth = {
    ...auth,
    accessToken: t.access_token,
    refreshToken: t.refresh_token ?? auth.refreshToken,
    expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000,
  };
  await save();
}

// A refresh token may only be accepted once, so overlapping callers share a single refresh.
let refreshing = null;
async function accessToken() {
  if (auth.accessToken && auth.expiresAt > Date.now() + 60_000) return auth.accessToken;
  if (!auth.refreshToken) throw new AuthError();
  refreshing ??= token({ grant_type: 'refresh_token', refresh_token: auth.refreshToken }).finally(() => { refreshing = null; });
  await refreshing;
  return auth.accessToken;
}

let session = null, ready = false, initializing = null, nextId = 1;

async function post(body, retried = false) {
  const headers = {
    authorization: `Bearer ${await accessToken()}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  };
  const sent = session;
  if (sent) headers['mcp-session-id'] = sent;
  const r = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  if (r.status === 401 && !retried && auth.refreshToken) { auth.expiresAt = 0; return post(body, true); }
  if (r.status === 401) throw new AuthError();
  if (r.status === 404 && sent && !retried) {
    if (session === sent) ready = false;
    if (!ready) await init();
    return post(body, true);
  }
  if (!r.ok) throw new Error(`Datadog MCP returned HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r;
}

async function request(method, params) {
  const id = nextId++;
  const r = await post({ jsonrpc: '2.0', id, method, params });
  if (method === 'initialize') session = r.headers.get('mcp-session-id');
  // shortcut: assumes each SSE event fits on one `data:` line, which holds for JSON-RPC payloads.
  const msg = r.headers.get('content-type')?.includes('text/event-stream')
    ? (await r.text()).split('\n').filter(l => l.startsWith('data:')).map(l => JSON.parse(l.slice(5))).find(m => m.id === id)
    : await r.json();
  if (msg?.error) throw new Error(`Datadog MCP error: ${msg.error.message}`);
  return msg?.result;
}

function init() {
  initializing ??= (async () => {
    session = null;
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mini-dog', version: '0.1.0' } });
    // Marked as already retried: a session 404 here must not re-enter init(), which would wait on itself.
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, true);
    ready = true;
  })().finally(() => { initializing = null; });
  return initializing;
}

export async function mcp(method, params) {
  if (!ready) await init();
  return request(method, params);
}

export const userInfo = data => {
  const a = data.data?.attributes ?? {};
  return { name: a.name ?? a.handle ?? a.email, email: a.email, handle: a.handle };
};

export async function currentUser(retried = false) {
  const r = await fetch(`https://api.${SITE}/api/v2/current_user`, {
    headers: { authorization: `Bearer ${await accessToken()}`, accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (r.status === 401 && !retried && auth.refreshToken) { auth.expiresAt = 0; return currentUser(true); }
  if (r.status === 401) throw new AuthError();
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.errors?.join('; ') || `Datadog returned HTTP ${r.status}`), { status: r.status });
  return userInfo(data);
}

// The MCP sandbox caps how much data one call may return, so large pages are fetched as several smaller ones.
// The page size halves whenever the cap is hit. A call over the cap still runs the whole query, so a 1.5x larger size
// is only tried once no call has hit the cap for PROBE_AFTER, and if that fails the size falls back to the one that worked.
const PROBE_AFTER = 10 * 60_000;
let chunk = 1000, failedAt = 0;

export async function listLogs(body) {
  const { limit } = body.page;
  const data = [];
  let after = body.page.cursor, elapsed = 0;
  let size = Date.now() - failedAt > PROBE_AFTER ? Math.min(Math.ceil(chunk * 1.5), 1000) : chunk;
  while (data.length < limit) {
    const n = Math.min(size, limit - data.length);
    let r;
    try {
      r = await logsPage({ ...body, page: { limit: n, ...(after && { cursor: after }) } });
    } catch (e) {
      if (n === 1 || !/too much data/i.test(e.message)) throw e;
      chunk = size = n > chunk ? chunk : Math.floor(n / 2);
      failedAt = Date.now();
      continue;
    }
    if (n === size) chunk = size;
    data.push(...r.data);
    elapsed += r.meta?.elapsed ?? 0;
    after = r.meta?.page?.after;
    if (!after || !r.data.length) break;
  }
  return { data, meta: { page: { after }, elapsed } };
}

// Runs the Logs API search inside Datadog's MCP sandbox, so the signed-in user's access is used and results stay structured JSON.
async function logsPage(body) {
  const code = `import { client, v2 } from "@datadog/datadog-api-client";
const r = await new v2.LogsApi(client.createConfiguration()).listLogs({ body: ${JSON.stringify(body)} });
return { data: (r.data ?? []).map(({ id, attributes }) => ({ id, attributes })), meta: { page: r.meta?.page, elapsed: r.meta?.elapsed } };`;
  const r = await mcp('tools/call', {
    name: 'execute_code',
    arguments: { code, timeout: 120, telemetry: { intent: 'mini dog local log browser: fetch a page of raw logs as JSON for a table view' } },
  });
  const text = (r?.content ?? []).map(c => c.text ?? '').join('');
  let out;
  try { out = JSON.parse(text); } catch {}
  if (r?.isError || !out?.success) throw new Error(`Datadog search failed: ${describe(out?.error) ?? text.slice(0, 500)}`);
  return out.value;
}

const describe = e => (e == null ? undefined : typeof e === 'string' ? e : e.message ?? JSON.stringify(e));
