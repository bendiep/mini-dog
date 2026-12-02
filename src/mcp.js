import { randomBytes } from 'node:crypto';
import { access, mkdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { auth as authorize, Client, discoverOAuthServerInfo, SdkErrorCode, SdkHttpError, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';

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
let auth = fromLegacy(await readFile(STORE, 'utf8').then(JSON.parse, () => ({})));
function exists(path) {
  return access(path).then(() => true, () => false);
}
async function save() {
  await mkdir(dirname(STORE), { recursive: true, mode: 0o700 });
  await writeFile(STORE, JSON.stringify(auth), { mode: 0o600 });
}

// Sign-ins saved before mini dog used the MCP SDK keep working.
function fromLegacy(a) {
  if (!a.clientId) return a;
  const tokens = (a.accessToken || a.refreshToken) && { access_token: a.accessToken, token_type: 'Bearer', refresh_token: a.refreshToken, expiresAt: a.expiresAt };
  return { client: { client_id: a.clientId }, redirectUri: a.redirectUri, ...(tokens && { tokens }) };
}

const timed = (ms = 30_000) => (url, init = {}) =>
  fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms) });

let discovery;
const serverInfo = async () => (discovery ??= await discoverOAuthServerInfo(MCP_URL, { fetchFn: timed() }));

// While signing in, `login` carries that attempt's redirect URI, state and PKCE verifier. Refreshes pass none.
function oauth(login = {}) {
  return {
    get redirectUrl() { return login.redirectUri ?? auth.redirectUri; },
    get clientMetadata() {
      return {
        client_name: 'mini dog',
        redirect_uris: [String(this.redirectUrl)],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'mcp_all',
      };
    },
    state: () => login.state,
    // A new port means a new redirect URI, which Datadog only accepts from a client registered with it.
    clientInformation: () => (!login.redirectUri || login.redirectUri === auth.redirectUri ? auth.client : undefined),
    // The SDK also calls this and saveTokens to stamp the issuer on what it read, so only a new client drops the tokens.
    async saveClientInformation(client) {
      if (client.client_id !== auth.client?.client_id) delete auth.tokens;
      Object.assign(auth, { client, redirectUri: login.redirectUri ?? auth.redirectUri });
      await save();
    },
    tokens: () => auth.tokens,
    async saveTokens(tokens) {
      auth.tokens = { ...tokens, expiresAt: tokens.expiresAt ?? Date.now() + (tokens.expires_in ?? 3600) * 1000 };
      await save();
    },
    redirectToAuthorization(url) { login.url = url.href; },
    saveCodeVerifier(verifier) { login.verifier = verifier; },
    codeVerifier: () => login.verifier,
    discoveryState: () => discovery,
    saveDiscoveryState(state) { discovery = state; },
    async invalidateCredentials(scope) {
      if (scope === 'all' || scope === 'client') delete auth.client;
      if (scope === 'all' || scope === 'tokens') delete auth.tokens;
      if (scope === 'all' || scope === 'discovery') discovery = undefined;
      await save();
    },
  };
}

export const signedIn = () => Boolean(auth.tokens?.refresh_token || auth.tokens?.access_token);

export async function signOut() {
  await refreshing?.catch(() => {});
  const { client: registration, tokens = {} } = auth;
  auth = { client: registration, redirectUri: auth.redirectUri };
  await disconnect();
  await save();
  await Promise.allSettled([
    tokens.refresh_token && revoke(registration.client_id, tokens.refresh_token, 'refresh_token'),
    tokens.access_token && revoke(registration.client_id, tokens.access_token, 'access_token'),
  ]);
}

// Datadog doesn't advertise a revocation endpoint for MCP clients, so this is best effort and failures are ignored.
async function revoke(clientId, token, hint) {
  const { authorizationServerMetadata: m } = await serverInfo();
  await timed(10_000)(m.revocation_endpoint ?? new URL('/oauth2/v1/revoke', m.token_endpoint).href, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token, token_type_hint: hint, client_id: clientId }),
  });
}

const pending = new Map();

export async function loginUrl(redirectUri) {
  const login = { redirectUri, state: randomBytes(16).toString('base64url') };
  try {
    await authorize(oauth(login), { serverUrl: MCP_URL, fetchFn: timed(), forceReauthorization: true });
  } catch (e) {
    throw new Error(`Could not start Datadog sign-in: ${e.message}`);
  }
  pending.set(login.state, login);
  return login.url;
}

export async function finishLogin(params) {
  const login = pending.get(params.get('state'));
  pending.delete(params.get('state'));
  if (params.get('error')) throw new AuthError(params.get('error_description') ?? params.get('error'));
  if (!login) throw new AuthError('This sign-in link expired. Start sign-in again from mini dog.');
  try {
    await authorize(oauth(login), { serverUrl: MCP_URL, authorizationCode: params.get('code'), iss: params.get('iss') ?? undefined, fetchFn: timed() });
  } catch (e) {
    throw new AuthError(`Datadog sign-in failed: ${e.message}`);
  }
  await disconnect();
}

// A refresh token may only be accepted once, so overlapping callers share a single refresh.
let refreshing = null;
function refresh() {
  refreshing ??= authorize(oauth(), { serverUrl: MCP_URL, fetchFn: timed() })
    .then(r => { if (r !== 'AUTHORIZED') throw new AuthError(); }, e => { throw e instanceof AuthError ? e : new AuthError(`Datadog sign-in failed: ${e.message}`); })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function accessToken() {
  const t = auth.tokens;
  if (t?.access_token && t.expiresAt > Date.now() + 60_000) return t.access_token;
  if (!t?.refresh_token) throw new AuthError();
  await refresh();
  return auth.tokens.access_token;
}

const authProvider = {
  token: accessToken,
  async onUnauthorized() {
    if (!auth.tokens?.refresh_token) throw new AuthError();
    auth.tokens.expiresAt = 0;
    await accessToken();
  },
};

let client = null, connecting = null;

function connect() {
  connecting ??= (async () => {
    const c = new Client({ name: 'mini-dog', version: '0.1.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { authProvider }));
    client = c;
  })().finally(() => { connecting = null; });
  return connecting;
}

async function disconnect() {
  const c = client;
  client = null;
  await c?.close().catch(() => {});
}

function mcpError(e) {
  if (e instanceof AuthError) return e;
  if (e instanceof UnauthorizedError || (e instanceof SdkHttpError && e.code === SdkErrorCode.ClientHttpAuthentication)) return new AuthError();
  return new Error(`Datadog MCP error: ${e.message}`);
}

async function callTool(params, retried = false) {
  try {
    if (!client) await connect();
  } catch (e) {
    throw mcpError(e);
  }
  const c = client;
  try {
    return await c.callTool(params);
  } catch (e) {
    // Datadog answers 404 once it has dropped the MCP session, so start a new one and try again.
    if (retried || !(e instanceof SdkHttpError && e.status === 404)) throw mcpError(e);
    if (client === c) await disconnect();
    return callTool(params, true);
  }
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
  if (r.status === 401 && !retried && auth.tokens?.refresh_token) { auth.tokens.expiresAt = 0; return currentUser(true); }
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
  const r = await callTool({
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
