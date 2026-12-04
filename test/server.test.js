import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, request } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatCsvLogFile, parseCsvLogFile, parseLogFile } from '../src/log-file.js';
import { compareRows, excludeLevels, fieldsOf } from '../src/columns.js';

process.env.HOME = mkdtempSync(join(tmpdir(), 'mini-dog-test-'));
mkdirSync(join(process.env.HOME, '.mini-dog'));
writeFileSync(join(process.env.HOME, '.mini-dog', 'auth.json'), JSON.stringify({ clientId: 'c', accessToken: 'mcp-token', expiresAt: Date.now() + 3_600_000 }));
process.env.DD_API_KEY = 'api-key';
process.env.DD_APP_KEY = 'app-key';
const { appOrigin, handler, toRow } = await import('../src/server.js');
const { listLogs } = await import('../src/mcp.js');

const server = createServer(handler).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
after(() => server.close());

const MCP_URL = 'https://mcp.datadoghq.com/v1/mcp';
const initialized = (msg, session) => Response.json(
  { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake datadog', version: '1' } } },
  { headers: { 'mcp-session-id': session } },
);
// Unpacks what the MCP SDK passes to fetch. Its GET stream for server notifications is answered 405, as Datadog doesn't offer one.
const mcpRequest = (url, init) => (init.method === 'GET' ? null : { url: String(url), headers: new Headers(init.headers), msg: JSON.parse(init.body) });
const notAllowed = () => new Response(null, { status: 405 });

function call(path, { method = 'POST', host = 'localhost', body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ port: server.address().port, path, method, headers: { host, 'content-type': 'application/json' } }, res => {
      let raw = '';
      res.on('data', c => (raw += c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: raw }));
    });
    req.on('error', reject).end(body && JSON.stringify(body));
  });
}

test('sign-in saved by the previous version moves to the new location', () => {
  const home = mkdtempSync(join(tmpdir(), 'mini-dog-test-'));
  mkdirSync(join(home, '.minidog'));
  writeFileSync(join(home, '.minidog', 'auth.json'), '{"accessToken":"old"}');
  execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL('../src/mcp.js', import.meta.url).href)})`], { env: { ...process.env, HOME: home } });
  assert.equal(readFileSync(join(home, '.mini-dog', 'auth.json'), 'utf8'), '{"accessToken":"old"}');
  assert.equal(existsSync(join(home, '.minidog')), false);
});

test('toRow flattens a Datadog log and fills defaults', () => {
  assert.deepEqual(toRow({ id: 'x', attributes: { timestamp: 't', status: 'ERROR', message: 'boom' } }), {
    id: 'x', time: 't', status: 'error', service: '', host: '', message: 'boom', tags: [], attributes: {},
  });
});

test('fieldsOf flattens nested attributes and merges repeated tags', () => {
  assert.deepEqual(fieldsOf({ attributes: { http: { status: 500, url: '/x' }, empty: {}, ids: [1] }, tags: ['env:prod', 'team:a', 'team:b', 'bare', ':x'] }), {
    '@http.status': 500, '@http.url': '/x', '@empty': {}, '@ids': [1], '#env': 'prod', '#team': 'a, b',
  });
});

test('sorting keeps missing values last and orders numbers before strings', () => {
  const rows = [5, undefined, 'b', -1, null, 'A', 20, ''].map((v, i) => ({ id: i, fields: { '@n': v } }));
  const order = dir => rows.toSorted((a, b) => compareRows(a, b, '@n', dir)).map(r => r.fields['@n']);
  assert.deepEqual(order(1), [-1, 5, 20, 'A', 'b', undefined, null, '']);
  assert.deepEqual(order(-1), ['b', 'A', 20, 5, -1, undefined, null, '']);

  const levels = ['debug', 'error', 'info', 'warn'].map(level => ({ level }));
  assert.deepEqual(levels.toSorted((a, b) => compareRows(a, b, 'status', 1)).map(r => r.level), ['debug', 'info', 'warn', 'error']);
});

test('hidden levels are excluded from the Datadog query', () => {
  assert.equal(excludeLevels('service:api', []), 'service:api');
  assert.equal(excludeLevels('service:api OR host:x', ['warn']), '(service:api OR host:x) -status:(warn OR warning)');
  assert.equal(excludeLevels('*', ['warn', 'debug']), '-status:(warn OR warning OR debug OR trace)');
  assert.equal(excludeLevels('', ['warn']), '-status:(warn OR warning)');
});

test('parseLogFile accepts exported logs and rejects incomplete data', () => {
  const log = { id: '1', time: 't', status: 'info', service: 'api', host: 'web-1', message: 'ok', tags: ['env:test'], attributes: { request_id: 'r1' } };
  const search = { query: 'service:api', from: 'now-1h', limit: 250 };
  assert.deepEqual(parseLogFile(JSON.stringify([{ ...log, hay: 'internal' }])), { search: null, logs: [log] });
  assert.deepEqual(parseLogFile(JSON.stringify({ version: 1, search, logs: [log] })), { search, logs: [log] });
  assert.deepEqual(parseLogFile(JSON.stringify({ version: 1, search: { ...search, hide: ['warn'] }, logs: [log] })).search, { ...search, hide: ['warn'] });
  assert.throws(() => parseLogFile(JSON.stringify({ version: 1, search: { ...search, hide: ['loud'] }, logs: [log] })), /search settings are invalid/);
  assert.throws(() => parseLogFile(JSON.stringify([{ ...log, tags: 'env:test' }])), /Log 1 does not have the full mini dog structure/);
  assert.throws(() => parseLogFile(JSON.stringify({ version: 1, search: { ...search, limit: 50 }, logs: [log] })), /search settings are invalid/);
  assert.throws(() => parseLogFile('{'), /not valid JSON/);
});

test('CSV logs and search settings round-trip and older exports still load', () => {
  const log = {
    id: '1', time: '2026-11-26T01:00:00Z', status: 'error', service: 'api', host: 'web-1',
    message: '=failed, with "quotes"\nand a newline', tags: ['env:test', 'label:two words'], attributes: { request_id: 'r1' },
  };
  const search = { query: 'service:api status:error', from: '2026-11-26T00:00:00.000Z', to: '2026-11-26T02:00:00.000Z', limit: 500, hide: ['warn', 'debug'] };
  const csv = formatCsvLogFile([log], search);
  assert.match(csv, /^\uFEFFtime,status,service,host,message,tags,attributes,id,mini_dog_version,/);
  assert.deepEqual(parseCsvLogFile(csv), { search, logs: [log] });
  assert.deepEqual(parseCsvLogFile(csv.replace(/mini_dog_/g, 'minidog_')), { search, logs: [log] });

  const legacy = 'time,status,service,host,message,tags,attributes,id\r\n"t","info","api","web","ok","env:test team:web","{""request_id"":""r1""}","1"';
  assert.deepEqual(parseCsvLogFile(legacy), {
    search: null,
    logs: [{ id: '1', time: 't', status: 'info', service: 'api', host: 'web', message: 'ok', tags: ['env:test', 'team:web'], attributes: { request_id: 'r1' } }],
  });
});

test('search forwards the query to Datadog and returns compact rows', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = { url, init };
    return Response.json({
      data: [{ id: '1', attributes: { timestamp: '2026-11-18T01:00:00Z', status: 'warn', service: 'api', message: 'slow', tags: ['env:prod'] } }],
      meta: { page: { after: 'next-cursor' }, elapsed: 42 },
    });
  });

  const res = await call('/api/search', { body: { query: 'service:api', from: 'now-1h', limit: 5000, cursor: 'c1' } });
  assert.equal(res.status, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.cursor, 'next-cursor');
  assert.equal(body.elapsed, 42);
  assert.equal(body.rows[0].service, 'api');

  assert.equal(sent.url, 'https://api.datadoghq.com/api/v2/logs/events/search');
  assert.equal(sent.init.headers['DD-API-KEY'], 'api-key');
  assert.deepEqual(JSON.parse(sent.init.body), {
    filter: { query: 'service:api', from: 'now-1h', to: 'now' },
    sort: '-timestamp',
    page: { limit: 1000, cursor: 'c1' },
  });
});

test('a custom time range is forwarded to Datadog', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = JSON.parse(init.body);
    return Response.json({ data: [], meta: {} });
  });

  const res = await call('/api/search', { body: { from: '2026-11-17T00:00:00.000Z', to: '2026-11-18T00:00:00.000Z' } });
  assert.equal(res.status, 200);
  assert.deepEqual(sent.filter, { query: '*', from: '2026-11-17T00:00:00.000Z', to: '2026-11-18T00:00:00.000Z' });
});

test('session reports the Datadog user associated with API keys', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = { url, init };
    return Response.json({ data: { attributes: { name: 'Mini Dog', email: 'dog@example.com', handle: 'dog' } } });
  });

  const res = await call('/api/session', { method: 'GET' });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), {
    user: { name: 'Mini Dog', email: 'dog@example.com', handle: 'dog' },
    canSignOut: false,
  });
  assert.equal(sent.url, 'https://api.datadoghq.com/api/v2/current_user');
  assert.equal(sent.init.headers['DD-API-KEY'], 'api-key');
  assert.equal(sent.init.headers['DD-APPLICATION-KEY'], 'app-key');
});

test('Datadog errors are passed through with their message', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ errors: ['Forbidden'] }, { status: 403 }));
  const res = await call('/api/search', { body: {} });
  assert.equal(res.status, 403);
  assert.deepEqual(JSON.parse(res.body), { error: 'Forbidden' });
});

test('without API keys, search runs through the Datadog MCP sign-in', async t => {
  const { DD_API_KEY, DD_APP_KEY } = process.env;
  delete process.env.DD_API_KEY;
  delete process.env.DD_APP_KEY;
  t.after(() => Object.assign(process.env, { DD_API_KEY, DD_APP_KEY }));

  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const req = mcpRequest(url, init);
    if (!req) return notAllowed();
    const { msg } = req;
    calls.push({ url: req.url, auth: req.headers.get('authorization'), msg });
    if (msg.method === 'initialize') return initialized(msg, 's1');
    if (!msg.id) return new Response(null, { status: 202 });
    const value = { data: [{ id: '9', attributes: { timestamp: 't', status: 'error', service: 'web', message: 'down' } }], meta: { page: { after: 'c2' }, elapsed: 7 } };
    const result = { content: [{ type: 'text', text: JSON.stringify({ success: true, value }) }] };
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  });

  const res = await call('/api/search', { body: { query: 'service:"web"', from: 'now-1h', limit: 1 } });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { rows: [toRow({ id: '9', attributes: { timestamp: 't', status: 'error', service: 'web', message: 'down' } })], cursor: 'c2', elapsed: 7 });

  assert.deepEqual(calls.map(c => c.msg.method), ['initialize', 'notifications/initialized', 'tools/call']);
  assert.ok(calls.every(c => c.url === MCP_URL && c.auth === 'Bearer mcp-token'));
  const tool = calls[2].msg.params;
  assert.equal(tool.name, 'execute_code');
  assert.ok(tool.arguments.code.includes(JSON.stringify({ query: 'service:"web"', from: 'now-1h', to: 'now' })));
});

test('MCP searches too large for one response are split into smaller pages', async t => {
  const { DD_API_KEY, DD_APP_KEY } = process.env;
  delete process.env.DD_API_KEY;
  delete process.env.DD_APP_KEY;
  t.after(() => Object.assign(process.env, { DD_API_KEY, DD_APP_KEY }));

  const pages = [];
  let cap = 100;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const msg = mcpRequest(url, init)?.msg;
    if (!msg) return notAllowed();
    if (msg.method === 'initialize') return initialized(msg, 's1');
    if (!msg.id) return new Response(null, { status: 202 });
    const code = msg.params.arguments.code;
    const limit = Number(code.match(/"limit":(\d+)/)[1]);
    const cursor = code.match(/"cursor":"([^"]+)"/)?.[1] ?? null;
    pages.push({ limit, cursor });
    const out = limit > cap
      ? { success: false, error: 'JavaScript execution returned too much data for an inline response.' }
      : { success: true, value: { data: Array.from({ length: limit }, (_, i) => ({ id: `${pages.length}-${i}`, attributes: {} })), meta: { page: { after: `p${pages.length}` }, elapsed: 1 } } };
    return Response.json({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(out) }] } });
  });

  const res = await call('/api/search', { body: { limit: 300, cursor: 'start' } });
  assert.equal(res.status, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.rows.length, 300);
  assert.equal(new Set(body.rows.map(r => r.id)).size, 300);
  assert.equal(body.cursor, 'p6');
  assert.equal(body.elapsed, 4);
  assert.deepEqual(pages, [
    { limit: 300, cursor: 'start' },
    { limit: 150, cursor: 'start' },
    { limit: 75, cursor: 'start' },
    { limit: 75, cursor: 'p3' },
    { limit: 75, cursor: 'p4' },
    { limit: 75, cursor: 'p5' },
  ]);

  const limits = async () => {
    pages.length = 0;
    assert.equal((await call('/api/search', { body: { limit: 300 } })).status, 200);
    return pages.map(p => p.limit);
  };
  // Soon after hitting the cap, searches reuse the size that worked instead of probing a larger one.
  assert.deepEqual(await limits(), [75, 75, 75, 75]);

  // After 10 minutes a 1.5x size is tried once. When it is still too much, the size falls back to 75 rather than halving.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60_000 });
  assert.deepEqual(await limits(), [113, 75, 75, 75, 75]);
  assert.deepEqual(await limits(), [75, 75, 75, 75]);

  cap = 200;
  assert.deepEqual(await limits(), [75, 75, 75, 75]);
  t.mock.timers.tick(11 * 60_000);
  assert.deepEqual(await limits(), [113, 113, 74]);
});

test('Datadog links use the web app origin for the configured site', async () => {
  assert.equal(appOrigin('datadoghq.com'), 'https://app.datadoghq.com');
  assert.equal(appOrigin('datadoghq.eu'), 'https://app.datadoghq.eu');
  assert.equal(appOrigin('ddog-gov.com'), 'https://app.ddog-gov.com');
  assert.equal(appOrigin('us5.datadoghq.com'), 'https://us5.datadoghq.com');
  assert.equal(appOrigin('ap1.datadoghq.com'), 'https://ap1.datadoghq.com');

  const res = await call('/api/config', { method: 'GET' });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { app: 'https://app.datadoghq.com' });
});

test('requests addressed to another host are rejected', async () => {
  const res = await call('/api/search', { host: 'evil.example', body: {} });
  assert.equal(res.status, 403);
});

test('serves the UI', async () => {
  const res = await call('/', { method: 'GET' });
  assert.equal(res.status, 200);
  assert.match(res.body, /<title>mini dog<\/title>/);
  assert.match(res.body, />Sign out<\/button>/);
  assert.match(res.body, /data-import="json"/);
  assert.match(res.body, /data-import="csv"/);
  assert.match(res.body, /id="open-dd"/);

  for (const path of ['/log-file.js', '/columns.js']) {
    const module = await call(path, { method: 'GET' });
    assert.equal(module.status, 200, path);
    assert.match(module.headers['content-type'], /^text\/javascript/);
  }
});

const OAUTH = {
  issuer: MCP_URL,
  authorization_endpoint: 'https://app.datadoghq.com/oauth2/v1/authorize',
  token_endpoint: 'https://api.datadoghq.com/oauth2/v1/token',
  registration_endpoint: 'https://api.datadoghq.com/oauth2/v1/register',
  response_types_supported: ['code'],
  code_challenge_methods_supported: ['S256'],
  scopes_supported: ['mcp_all'],
  token_endpoint_auth_methods_supported: ['none'],
};
const TOKEN = { access_token: 'access-1', token_type: 'Bearer', refresh_token: 'refresh-1', expires_in: 3600 };
let issued = 0;

// Fakes Datadog's sign-in and MCP endpoints. Each fake only knows the MCP sessions it issued, so older ones get a 404.
function fakeDatadog(t, { tokens = [], onMcp = () => {}, revokeStatus = 200 } = {}) {
  const dd = { register: [], token: [], revoke: [], mcp: [], user: [], sessions: new Set() };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(init?.signal, `${url} was fetched without a timeout`);
    url = String(url);
    const form = () => Object.fromEntries(new URLSearchParams(init.body));
    if (url === 'https://mcp.datadoghq.com/.well-known/oauth-protected-resource/v1/mcp') return Response.json({ resource: MCP_URL, authorization_servers: [MCP_URL] });
    if (url === 'https://mcp.datadoghq.com/.well-known/oauth-authorization-server/v1/mcp') return Response.json(OAUTH);
    if (url === OAUTH.registration_endpoint) {
      const body = JSON.parse(init.body);
      dd.register.push(body);
      return Response.json({ ...body, client_id: 'mini-dog-client' }, { status: 201 });
    }
    if (url === OAUTH.token_endpoint) {
      dd.token.push(form());
      return tokens.length ? Response.json(tokens.shift()) : Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    if (url === 'https://api.datadoghq.com/oauth2/v1/revoke') {
      dd.revoke.push(form());
      return new Response(null, { status: revokeStatus });
    }
    if (url === 'https://api.datadoghq.com/api/v2/current_user') {
      dd.user.push(new Headers(init.headers).get('authorization'));
      return Response.json({ data: { attributes: { name: 'Mini Dog', email: 'dog@example.com', handle: 'dog' } } });
    }
    if (url !== MCP_URL) return new Response(null, { status: 404 });
    const req = mcpRequest(url, init);
    if (!req) return notAllowed();
    const { msg, headers } = req;
    const c = { method: msg.method, auth: headers.get('authorization'), session: headers.get('mcp-session-id') ?? undefined };
    dd.mcp.push(c);
    const reply = await onMcp(c);
    if (reply) return reply;
    if (c.session && !dd.sessions.has(c.session)) return new Response(null, { status: 404 });
    if (msg.method === 'initialize') {
      const id = `fake-${++issued}`;
      dd.sessions.add(id);
      return initialized(msg, id);
    }
    if (!msg.id) return new Response(null, { status: 202 });
    const out = { success: true, value: { data: [], meta: {} } };
    return Response.json({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(out) }] } });
  });
  return dd;
}

const login = async host => new URL((await call('/auth/login', { method: 'GET', host })).headers.location).searchParams;

// Signs in from scratch, so a test starts from TOKEN and a fresh MCP session whichever tests ran before it.
async function signIn() {
  const res = await call(`/auth/callback?code=the-code&state=${(await login()).get('state')}`, { method: 'GET' });
  assert.equal(res.status, 302);
}

const search = () => listLogs({ filter: { query: '*', from: 'now-15m', to: 'now' }, sort: '-timestamp', page: { limit: 1 } });

test('sign-in registers mini dog with Datadog once and redirects to its consent page with PKCE', async t => {
  const dd = fakeDatadog(t);
  // A host no other test uses, so registration happens here whatever ran first.
  const params = await login('127.0.0.1');
  const { state, code_challenge, ...rest } = Object.fromEntries(params);
  assert.deepEqual(rest, {
    response_type: 'code',
    client_id: 'mini-dog-client',
    redirect_uri: 'http://127.0.0.1/auth/callback',
    scope: 'mcp_all',
    code_challenge_method: 'S256',
    resource: 'https://mcp.datadoghq.com/v1/mcp',
  });
  assert.ok(state && code_challenge);

  await login('127.0.0.1');
  assert.deepEqual(dd.register.map(r => r.redirect_uris), [['http://127.0.0.1/auth/callback']]);
});

test('the sign-in callback trades the code and PKCE verifier for tokens, and only once', async t => {
  const dd = fakeDatadog(t, { tokens: [TOKEN] });
  const params = await login();
  const callback = `/auth/callback?code=the-code&state=${params.get('state')}`;

  const res = await call(callback, { method: 'GET' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/');
  const [{ code_verifier, ...rest }] = dd.token;
  assert.deepEqual(rest, {
    grant_type: 'authorization_code',
    code: 'the-code',
    redirect_uri: 'http://localhost/auth/callback',
    client_id: 'mini-dog-client',
    resource: 'https://mcp.datadoghq.com/v1/mcp',
  });
  assert.equal(createHash('sha256').update(code_verifier).digest('base64url'), params.get('code_challenge'));

  const replay = await call(callback, { method: 'GET' });
  assert.equal(replay.status, 400);
  assert.match(replay.body, /expired/);
});

test('an MCP request rejected with 401 refreshes the token and retries', async t => {
  const dd = fakeDatadog(t, {
    tokens: [TOKEN, { ...TOKEN, access_token: 'access-2', refresh_token: 'refresh-2' }],
    onMcp: c => c.auth === 'Bearer access-1' && new Response(null, { status: 401 }),
  });
  await signIn();
  await search();

  assert.deepEqual(dd.token.slice(1), [{ grant_type: 'refresh_token', refresh_token: 'refresh-1', client_id: 'mini-dog-client', resource: 'https://mcp.datadoghq.com/v1/mcp' }]);
  assert.deepEqual(dd.mcp.map(c => [c.method, c.auth]), [
    ['initialize', 'Bearer access-1'],
    ['initialize', 'Bearer access-2'],
    ['notifications/initialized', 'Bearer access-2'],
    ['tools/call', 'Bearer access-2'],
  ]);
});

test('overlapping searches whose MCP session expired share one new session', async t => {
  const dd = fakeDatadog(t, { tokens: [TOKEN] });
  await signIn();
  await search();
  dd.sessions.clear();
  dd.mcp.length = 0;
  await Promise.all([search(), search()]);

  assert.deepEqual(dd.mcp.map(c => c.method), ['tools/call', 'tools/call', 'initialize', 'notifications/initialized', 'tools/call', 'tools/call']);
  const [first, second, init, initialized, ...retries] = dd.mcp;
  assert.ok(first.session && second.session === first.session);
  assert.equal(init.session, undefined);
  assert.notEqual(initialized.session, first.session);
  assert.ok(retries.every(c => c.session === initialized.session));
});

test('overlapping searches with an expired token refresh it once and keep the MCP session', async t => {
  const dd = fakeDatadog(t, { tokens: [TOKEN, { ...TOKEN, access_token: 'access-2', refresh_token: 'refresh-2' }] });
  await signIn();
  await search();
  const { session } = dd.mcp.at(-1);
  dd.mcp.length = 0;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 3_600_000 });
  await Promise.all([search(), search()]);

  assert.deepEqual(dd.token.slice(1).map(r => r.refresh_token), ['refresh-1']);
  assert.deepEqual(dd.mcp.map(c => [c.method, c.auth, c.session]), [
    ['tools/call', 'Bearer access-2', session],
    ['tools/call', 'Bearer access-2', session],
  ]);
});

test('OAuth session shows the current user and can sign out', async t => {
  const { DD_API_KEY, DD_APP_KEY } = process.env;
  delete process.env.DD_API_KEY;
  delete process.env.DD_APP_KEY;
  t.after(() => Object.assign(process.env, { DD_API_KEY, DD_APP_KEY }));

  const dd = fakeDatadog(t, { tokens: [TOKEN] });
  await signIn();

  const session = await call('/api/session', { method: 'GET' });
  assert.deepEqual(JSON.parse(session.body), {
    user: { name: 'Mini Dog', email: 'dog@example.com', handle: 'dog' },
    canSignOut: true,
  });
  assert.deepEqual(dd.user, ['Bearer access-1']);

  assert.equal((await call('/auth/logout')).status, 200);
  assert.deepEqual(dd.revoke, [
    { token: 'refresh-1', token_type_hint: 'refresh_token', client_id: 'mini-dog-client' },
    { token: 'access-1', token_type_hint: 'access_token', client_id: 'mini-dog-client' },
  ]);
  const searchAfterLogout = await call('/api/search', { body: {} });
  assert.equal(searchAfterLogout.status, 401);
});

test('sign-out still clears the saved token when Datadog rejects revocation', async t => {
  const { DD_API_KEY, DD_APP_KEY } = process.env;
  delete process.env.DD_API_KEY;
  delete process.env.DD_APP_KEY;
  t.after(() => Object.assign(process.env, { DD_API_KEY, DD_APP_KEY }));

  const dd = fakeDatadog(t, { tokens: [TOKEN], revokeStatus: 404 });
  await signIn();

  assert.equal((await call('/auth/logout')).status, 200);
  assert.equal(dd.revoke.length, 2);
  assert.equal((await call('/api/search', { body: {} })).status, 401);
});
