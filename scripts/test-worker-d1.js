#!/usr/bin/env node
'use strict';

/**
 * Automated Cloudflare Workers + local D1 integration test suite.
 * Covers all Opus security, crypto, rate-limiting, sync, concurrency,
 * sliding renewal, cron prune, account delete cascade, and HTTPS __Host- cookie checks.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WRANGLER_BIN = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${msg}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${msg}`);
  }
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function deriveClientKeyBase64Url(email, password) {
  const emailNorm = email.trim().toLowerCase();
  const salt = crypto.createHash('sha256').update(`ela-v1|${emailNorm}`).digest();
  // Note: Browser uses 600,000 iterations; test derives a valid 32-byte base64url key via PBKDF2-SHA256
  const dk = crypto.pbkdf2Sync(password.normalize('NFKC'), salt, 10000, 32, 'sha256');
  return dk.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function gzipJsonToBase64(obj) {
  const raw = Buffer.from(JSON.stringify(obj), 'utf8');
  return zlib.gzipSync(raw).toString('base64');
}

function gunzipBase64ToJson(b64) {
  const buf = Buffer.from(b64, 'base64');
  return JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
}

function extractCookiePair(setCookieHeader, cookieName) {
  if (!setCookieHeader) return null;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const h of list) {
    const first = h.split(';')[0].trim();
    if (first.startsWith(`${cookieName}=`)) {
      return first;
    }
  }
  return null;
}

function findSetCookieHeader(setCookieHeader, cookieName) {
  if (!setCookieHeader) return null;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return list.find((h) => h.trim().startsWith(`${cookieName}=`)) || null;
}

function rawRequest(urlStr, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const isHttps = u.protocol === 'https:';
    const mod = isHttps ? https : http;
    const bodyBuf =
      opts.body === undefined || opts.body === null
        ? null
        : Buffer.isBuffer(opts.body)
          ? opts.body
          : Buffer.from(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body), 'utf8');

    const headers = Object.assign({}, opts.headers || {});
    if (bodyBuf && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
      headers['Content-Length'] = String(bodyBuf.byteLength);
    }

    const reqOpts = {
      method: opts.method || 'GET',
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      headers,
      rejectUnauthorized: false,
    };

    const req = mod.request(reqOpts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text,
          json,
        });
      });
    });

    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function checkSecurityHeaders(res, label) {
  const h = res.headers;
  const ok =
    h['cache-control'] === 'no-store' &&
    typeof h['content-type'] === 'string' &&
    h['content-type'].toLowerCase().startsWith('application/json') &&
    h['x-content-type-options'] === 'nosniff' &&
    h['cross-origin-resource-policy'] === 'same-origin' &&
    h['referrer-policy'] === 'no-referrer' &&
    res.json !== null &&
    typeof res.json.serverNow === 'number' &&
    res.json.serverNow > 1_700_000_000_000;
  assert(ok, `${label}: enforces all 5 security headers + serverNow`);
}

function runWranglerSync(args) {
  return execFileSync(process.execPath, [WRANGLER_BIN, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function queryLocalD1(persistDir, sql) {
  const out = runWranglerSync([
    'd1',
    'execute',
    'english-learning-db',
    '--local',
    '--persist-to',
    persistDir,
    '--json',
    '--command',
    sql,
  ]);
  // Wrangler outputs a JSON array (sometimes preceded by non-JSON notice lines)
  const startIdx = out.indexOf('[');
  const parsed = JSON.parse(startIdx >= 0 ? out.slice(startIdx) : out);
  return (parsed && parsed[0] && parsed[0].results) || [];
}

function killProcessTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    const timer = setTimeout(() => resolve(), 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
        });
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    } else {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  });
}

async function startWranglerDev({ port, persistDir, protocol = 'http', testScheduled = true, vars = {} }) {
  const args = [
    WRANGLER_BIN,
    'dev',
    '--local',
    '--ip',
    '127.0.0.1',
    '--port',
    String(port),
    '--local-protocol',
    protocol,
    '--persist-to',
    persistDir,
    '--show-interactive-dev-session=false',
  ];
  if (testScheduled) {
    args.push('--test-scheduled');
  }
  if (!fs.existsSync(path.join(ROOT, '.dev.vars'))) {
    args.push('--var', 'AUTH_PEPPER:test_pepper_at_least_32_characters_long_0123456789');
  }
  for (const [k, v] of Object.entries(vars)) {
    args.push('--var', `${k}:${v}`);
  }

  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { CI: '1' }),
  });

  let logs = '';
  child.stdout.on('data', (d) => {
    logs += d.toString('utf8');
  });
  child.stderr.on('data', (d) => {
    logs += d.toString('utf8');
  });

  const baseUrl = `${protocol}://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early (${child.exitCode}):\n${logs}`);
    }
    try {
      const probe = await rawRequest(`${baseUrl}/api/nope`, { method: 'GET' });
      if (probe.status === 404 && probe.json && probe.json.error === 'not_found') {
        return { child, baseUrl, getLogs: () => logs };
      }
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  await killProcessTree(child);
  throw new Error(`Timed out waiting for wrangler dev on ${baseUrl}:\n${logs}`);
}

async function main() {
  const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ela-worker-d1-test-'));
  let httpServer = null;
  let httpsServer = null;
  let weatherServer = null;
  let weatherStub = null;
  const stubTimers = new Set();

  try {
    /* ----------------------------------------------------------------------
     * 1. Apply local D1 migration & verify schema
     * ---------------------------------------------------------------------- */
    section('1. Local D1 Migration & Schema Audit');
    runWranglerSync([
      'd1',
      'migrations',
      'apply',
      'english-learning-db',
      '--local',
      '--persist-to',
      persistDir,
      '--force',
    ]);
    assert(true, 'Applied migrations/0001_init.sql to isolated local D1');

    const tables = queryLocalD1(
      persistDir,
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).map((r) => r.name);
    assert(
      tables.includes('users') && tables.includes('sessions') && tables.includes('user_snapshots'),
      `D1 contains required tables (users, sessions, user_snapshots); got: ${tables.join(', ')}`
    );
    assert(
      !tables.includes('auth_rate_limits'),
      'D1 has NO auth_rate_limits table (rate limiting uses zero-write Workers binding)'
    );

    const indexes = queryLocalD1(
      persistDir,
      "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_autoindex_%'"
    ).map((r) => r.name);
    assert(indexes.includes('idx_sessions_user'), 'D1 has idx_sessions_user index');
    assert(!indexes.includes('idx_sessions_exp'), 'D1 has NO idx_sessions_exp index');

    /* ----------------------------------------------------------------------
     * Start wrangler dev (local HTTP)
     * ---------------------------------------------------------------------- */
    const port = await getFreePort();
    httpServer = await startWranglerDev({ port, persistDir, protocol: 'http', testScheduled: true });
    const ORIGIN = httpServer.baseUrl;

    async function apiPost(route, body, opts = {}) {
      const headers = Object.assign(
        {
          'Content-Type': 'application/json',
          Origin: ORIGIN,
          'CF-Connecting-IP': opts.ip || '198.51.100.10',
        },
        opts.headers || {}
      );
      if (opts.omitOrigin) delete headers.Origin;
      if (opts.cookie) headers.Cookie = opts.cookie;
      return rawRequest(`${ORIGIN}${route}`, {
        method: 'POST',
        headers,
        body: opts.rawBody !== undefined ? opts.rawBody : body,
      });
    }

    /* ----------------------------------------------------------------------
     * 2. Static Assets, Unknown /api/* JSON 404, Non-POST 405
     * ---------------------------------------------------------------------- */
    section('2. Static Assets, Unknown /api/* JSON 404 & POST-only 405');
    const staticRes = await rawRequest(`${ORIGIN}/`, { method: 'GET' });
    assert(
      staticRes.status === 200 && /<!DOCTYPE html>/i.test(staticRes.text),
      'GET / serves static HTML from dist/ via ASSETS fallback'
    );

    const nopeGet = await rawRequest(`${ORIGIN}/api/nope`, { method: 'GET' });
    assert(
      nopeGet.status === 404 && nopeGet.json && nopeGet.json.error === 'not_found',
      'GET /api/nope returns JSON 404 (not 404.html)'
    );
    checkSecurityHeaders(nopeGet, 'GET /api/nope');

    const nopePost = await apiPost('/api/nope', {});
    assert(
      nopePost.status === 404 && nopePost.json && nopePost.json.error === 'not_found',
      'POST /api/nope returns JSON 404'
    );
    checkSecurityHeaders(nopePost, 'POST /api/nope');

    const getMe = await rawRequest(`${ORIGIN}/api/auth/me`, { method: 'GET' });
    assert(
      getMe.status === 405 &&
        getMe.headers.allow === 'POST' &&
        getMe.json &&
        getMe.json.error === 'method_not_allowed',
      'GET /api/auth/me returns JSON 405 with Allow: POST (closes old SW GET caching)'
    );
    checkSecurityHeaders(getMe, 'GET /api/auth/me');

    const getPull = await rawRequest(`${ORIGIN}/api/sync/pull`, { method: 'GET' });
    assert(
      getPull.status === 405 && getPull.headers.allow === 'POST',
      'GET /api/sync/pull returns JSON 405 with Allow: POST'
    );
    checkSecurityHeaders(getPull, 'GET /api/sync/pull');

    /* ----------------------------------------------------------------------
     * 3. CSRF Protection (Origin, Sec-Fetch-Site, Content-Type)
     * ---------------------------------------------------------------------- */
    section('3. CSRF Enforcement (Origin / Sec-Fetch-Site / Content-Type)');
    const csrfMissingOrigin = await apiPost('/api/auth/me', {}, { omitOrigin: true });
    assert(
      csrfMissingOrigin.status === 403 && csrfMissingOrigin.json?.error === 'csrf_blocked',
      'Missing Origin & Sec-Fetch-Site returns 403 csrf_blocked'
    );
    checkSecurityHeaders(csrfMissingOrigin, 'CSRF missing origin');

    const csrfBadOrigin = await apiPost(
      '/api/auth/login',
      { email: 'a@b.com', clientKey: 'x' },
      { headers: { Origin: 'https://evil.attacker.example' } }
    );
    assert(
      csrfBadOrigin.status === 403 && csrfBadOrigin.json?.error === 'csrf_blocked',
      'Cross-origin Origin header returns 403 csrf_blocked'
    );

    const csrfBadCt = await apiPost('/api/auth/me', '{}', {
      headers: { 'Content-Type': 'text/plain' },
      rawBody: '{}',
    });
    assert(
      csrfBadCt.status === 403 && csrfBadCt.json?.error === 'csrf_blocked',
      'Non-JSON Content-Type returns 403 csrf_blocked'
    );

    const csrfSecFetch = await apiPost(
      '/api/auth/me',
      {},
      { omitOrigin: true, headers: { 'Sec-Fetch-Site': 'same-origin' } }
    );
    assert(
      csrfSecFetch.status === 200 && csrfSecFetch.json?.authenticated === false,
      'Absent Origin with Sec-Fetch-Site: same-origin + application/json passes CSRF'
    );
    checkSecurityHeaders(csrfSecFetch, 'POST /api/auth/me unauthenticated');

    /* ----------------------------------------------------------------------
     * 4. Register + First Push (No False 409!) + Pull Unchanged vs Full
     * ---------------------------------------------------------------------- */
    section('4. Register, Duplicate Check, First Push (No 409) & Sync Pull');
    const aliceEmail = 'Alice.Learner@Example.com';
    const aliceKey1 = deriveClientKeyBase64Url(aliceEmail, 'CorrectHorseBattery1!');
    const aliceKey2 = deriveClientKeyBase64Url(aliceEmail, 'NewStrongPassword2@');
    const aliceKey3 = deriveClientKeyBase64Url(aliceEmail, 'RecoveredPassword3#');

    const badKeyReg = await apiPost(
      '/api/auth/register',
      { email: aliceEmail, clientKey: 'short_key' },
      { ip: '198.51.100.11' }
    );
    assert(
      badKeyReg.status === 400 && badKeyReg.json?.error === 'invalid_client_key',
      'Rejects clientKey whose decoded length !== 32 bytes (400)'
    );

    const regRes = await apiPost(
      '/api/auth/register',
      { email: aliceEmail, clientKey: aliceKey1, displayName: 'Alice' },
      { ip: '198.51.100.12' }
    );
    assert(
      regRes.status === 201 &&
        regRes.json?.user?.email === aliceEmail &&
        regRes.json?.user?.displayName === 'Alice' &&
        regRes.json?.rev === 0 &&
        /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/.test(
          regRes.json?.recoveryCode || ''
        ),
      `POST /api/auth/register returns 201 with user, rev=0, and 4x5 Crockford recoveryCode (${regRes.json?.recoveryCode})`
    );
    checkSecurityHeaders(regRes, 'POST /api/auth/register');

    const aliceId = regRes.json.user.id;
    const recoveryCode1 = regRes.json.recoveryCode;
    const regCookieHdr = findSetCookieHeader(regRes.headers['set-cookie'], 'ela_sid');
    assert(
      !!regCookieHdr &&
        regCookieHdr.includes('HttpOnly') &&
        regCookieHdr.includes('SameSite=Lax') &&
        regCookieHdr.includes('Path=/') &&
        regCookieHdr.includes('Max-Age=2592000'),
      'Register sets HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000 cookie'
    );
    let cookie1 = extractCookiePair(regRes.headers['set-cookie'], 'ela_sid');

    const dupRegRes = await apiPost(
      '/api/auth/register',
      { email: aliceEmail.toLowerCase(), clientKey: aliceKey1 },
      { ip: '198.51.100.13' }
    );
    assert(
      dupRegRes.status === 409 && dupRegRes.json?.error === 'email_exists',
      'Duplicate email (case-insensitive) returns 409 email_exists'
    );

    const meRes = await apiPost('/api/auth/me', {}, { cookie: cookie1 });
    assert(
      meRes.status === 200 &&
        meRes.json?.authenticated === true &&
        meRes.json?.user?.id === aliceId &&
        meRes.json?.rev === 0 &&
        !meRes.headers['set-cookie'],
      'POST /api/auth/me authenticates fresh session without unnecessary sliding renewal Set-Cookie'
    );

    // First push (baseRev=0) MUST succeed with rev=1 (NO false 409!)
    const env1 = {
      schema: 3,
      resetEpoch: 0,
      deviceId: 'dev-a',
      maxHlc: Date.now(),
      dayScores: { 1: { bestScore: 95, completed: true } },
      vocabSrs: [['achieve', 2, 20700, 3, 0, 1, Date.now()]],
    };
    const push1 = await apiPost(
      '/api/sync/push',
      {
        baseRev: 0,
        payloadBase64: gzipJsonToBase64(env1),
        payloadSchema: 3,
        clientBuild: 'v5-test',
        maxHlc: Date.now(),
      },
      { cookie: cookie1 }
    );
    assert(
      push1.status === 200 && push1.json?.ok === true && push1.json?.rev === 1,
      'First push (baseRev=0) succeeds with rev=1 (no false 409!)'
    );
    checkSecurityHeaders(push1, 'POST /api/sync/push (first)');

    // Pull unchanged vs full
    const pullUnchanged = await apiPost('/api/sync/pull', { sinceRev: 1 }, { cookie: cookie1 });
    assert(
      pullUnchanged.status === 200 &&
        pullUnchanged.json?.unchanged === true &&
        pullUnchanged.json?.rev === 1 &&
        pullUnchanged.json?.payloadBase64 === undefined,
      'POST /api/sync/pull with matching sinceRev=1 returns unchanged:true without payload'
    );

    const pullFull = await apiPost('/api/sync/pull', { sinceRev: 0 }, { cookie: cookie1 });
    const decodedPull1 = pullFull.json?.payloadBase64 ? gunzipBase64ToJson(pullFull.json.payloadBase64) : null;
    assert(
      pullFull.status === 200 &&
        pullFull.json?.unchanged === false &&
        pullFull.json?.rev === 1 &&
        pullFull.json?.payloadSchema === 3 &&
        decodedPull1?.dayScores?.['1']?.bestScore === 95 &&
        decodedPull1?.vocabSrs?.[0]?.[0] === 'achieve',
      'POST /api/sync/pull with stale sinceRev=0 returns exact round-tripped gzip BLOB'
    );

    /* ----------------------------------------------------------------------
     * 5. 409 Conflict Detection & Multi-Round Convergence + Validations
     * ---------------------------------------------------------------------- */
    section('5. 409 Conflict, Future-HLC 422, Non-Gzip 400 & Oversized >256KB 413');
    const env2 = Object.assign({}, env1, { dayScores: { 1: { bestScore: 100, completed: true } } });
    const push2 = await apiPost(
      '/api/sync/push',
      { baseRev: 1, payloadBase64: gzipJsonToBase64(env2), payloadSchema: 3, maxHlc: Date.now() },
      { cookie: cookie1 }
    );
    assert(push2.status === 200 && push2.json?.rev === 2, 'Device A push baseRev=1 -> rev=2');

    // Device B pushes with stale baseRev=1 -> 409 Conflict returning rev=2 payload
    const envB = Object.assign({}, env1, { deviceId: 'dev-b', dayScores: { 2: { bestScore: 88, completed: true } } });
    const pushConflict = await apiPost(
      '/api/sync/push',
      { baseRev: 1, payloadBase64: gzipJsonToBase64(envB), payloadSchema: 3, maxHlc: Date.now() },
      { cookie: cookie1 }
    );
    const conflictPayload = pushConflict.json?.payloadBase64
      ? gunzipBase64ToJson(pushConflict.json.payloadBase64)
      : null;
    assert(
      pushConflict.status === 409 &&
        pushConflict.json?.error === 'conflict' &&
        pushConflict.json?.rev === 2 &&
        conflictPayload?.dayScores?.['1']?.bestScore === 100,
      'Stale baseRev=1 returns 409 conflict with current server rev=2 and gzip payload'
    );
    checkSecurityHeaders(pushConflict, 'POST /api/sync/push (409 conflict)');

    // Device B merges and retries with baseRev=2 -> converges at rev=3
    const mergedEnv = Object.assign({}, conflictPayload, {
      dayScores: Object.assign({}, conflictPayload.dayScores, envB.dayScores),
    });
    const pushConverge = await apiPost(
      '/api/sync/push',
      { baseRev: 2, payloadBase64: gzipJsonToBase64(mergedEnv), payloadSchema: 3, maxHlc: Date.now() },
      { cookie: cookie1 }
    );
    assert(
      pushConverge.status === 200 && pushConverge.json?.rev === 3,
      'Conflict retry after merge converges cleanly at rev=3'
    );

    // Future HLC > 10 min -> 422 clock_skew
    const futureHlcRes = await apiPost(
      '/api/sync/push',
      {
        baseRev: 3,
        payloadBase64: gzipJsonToBase64(mergedEnv),
        payloadSchema: 3,
        maxHlc: Date.now() + 15 * 60 * 1000,
      },
      { cookie: cookie1 }
    );
    assert(
      futureHlcRes.status === 422 && futureHlcRes.json?.error === 'clock_skew',
      'Future maxHlc (> 10 min ahead) rejected with 422 clock_skew'
    );
    checkSecurityHeaders(futureHlcRes, 'POST /api/sync/push (422 clock_skew)');

    // Non-gzip magic bytes -> 400 invalid_gzip_payload
    const nonGzipRes = await apiPost(
      '/api/sync/push',
      {
        baseRev: 3,
        payloadBase64: Buffer.from(JSON.stringify({ hello: 'not-gzip' }), 'utf8').toString('base64'),
        payloadSchema: 3,
        maxHlc: Date.now(),
      },
      { cookie: cookie1 }
    );
    assert(
      nonGzipRes.status === 400 && nonGzipRes.json?.error === 'invalid_gzip_payload',
      'Non-gzip base64 payload rejected with 400 invalid_gzip_payload'
    );

    // Oversized > 256 KB decoded gzip payload (inside 380 KB JSON wrapper) -> 413
    const over256Bytes = Buffer.alloc(257 * 1024);
    over256Bytes[0] = 0x1f;
    over256Bytes[1] = 0x8b;
    const over256Res = await apiPost(
      '/api/sync/push',
      {
        baseRev: 3,
        payloadBase64: over256Bytes.toString('base64'),
        payloadSchema: 3,
        maxHlc: Date.now(),
      },
      { cookie: cookie1 }
    );
    assert(
      over256Res.status === 413 && over256Res.json?.error === 'payload_too_large',
      'Decoded gzip payload > 256 KB rejected with 413 payload_too_large'
    );
    checkSecurityHeaders(over256Res, 'POST /api/sync/push (413 >256KB blob)');

    // Oversized > 380 KB raw JSON body (stream cap BEFORE JSON.parse) -> 413
    const over380Body = JSON.stringify({
      baseRev: 3,
      payloadBase64: 'A'.repeat(400 * 1024),
    });
    const over380Res = await apiPost('/api/sync/push', null, {
      cookie: cookie1,
      rawBody: over380Body,
    });
    assert(
      over380Res.status === 413 && over380Res.json?.error === 'payload_too_large',
      'Raw JSON body > 380 KB aborted via streamed cap with 413 payload_too_large'
    );

    /* ----------------------------------------------------------------------
     * 6. Wrong Password 401, Login, Logout, Password Change Session Rotation
     * ---------------------------------------------------------------------- */
    section('6. Login (401/200), Logout & Password Change Rotates All Sessions');
    const wrongPwRes = await apiPost(
      '/api/auth/login',
      { email: aliceEmail, clientKey: aliceKey2 },
      { ip: '198.51.100.20' }
    );
    assert(
      wrongPwRes.status === 401 && wrongPwRes.json?.error === 'invalid_credentials',
      'Wrong password returns 401 invalid_credentials'
    );
    checkSecurityHeaders(wrongPwRes, 'POST /api/auth/login (401)');

    const loginDev2 = await apiPost(
      '/api/auth/login',
      { email: aliceEmail, clientKey: aliceKey1 },
      { ip: '198.51.100.21' }
    );
    const cookie2 = extractCookiePair(loginDev2.headers['set-cookie'], 'ela_sid');
    assert(
      loginDev2.status === 200 && loginDev2.json?.rev === 3 && !!cookie2 && cookie2 !== cookie1,
      'Second device login succeeds with rev=3 and distinct session cookie'
    );

    // Logout Device 2 -> invalidates cookie2 only
    const logoutDev2 = await apiPost('/api/auth/logout', {}, { cookie: cookie2 });
    const logoutClearHdr = findSetCookieHeader(logoutDev2.headers['set-cookie'], 'ela_sid');
    assert(
      logoutDev2.status === 200 &&
        logoutDev2.json?.ok === true &&
        !!logoutClearHdr &&
        logoutClearHdr.includes('Max-Age=0'),
      'POST /api/auth/logout returns 200 ok:true and clears cookie with Max-Age=0'
    );
    const meAfterLogout2 = await apiPost('/api/auth/me', {}, { cookie: cookie2 });
    assert(meAfterLogout2.json?.authenticated === false, 'Logged-out session cookie immediately fails /me');

    // Login Device 2 again so there are TWO active sessions before password change
    const loginDev2b = await apiPost(
      '/api/auth/login',
      { email: aliceEmail, clientKey: aliceKey1 },
      { ip: '198.51.100.22' }
    );
    const cookie2b = extractCookiePair(loginDev2b.headers['set-cookie'], 'ela_sid');
    assert(loginDev2b.status === 200 && !!cookie2b, 'Device 2 logged in again (2 active sessions)');

    // Wrong current password rejected
    const badPwChange = await apiPost(
      '/api/auth/password',
      { currentClientKey: aliceKey2, newClientKey: aliceKey3 },
      { cookie: cookie1, ip: '198.51.100.23' }
    );
    assert(
      badPwChange.status === 401 && badPwChange.json?.error === 'invalid_credentials',
      'Password change rejects wrong currentClientKey with 401'
    );

    // Valid password change rotates ALL sessions (cookie1 AND cookie2b)
    const pwChange = await apiPost(
      '/api/auth/password',
      { currentClientKey: aliceKey1, newClientKey: aliceKey2 },
      { cookie: cookie1, ip: '198.51.100.24' }
    );
    const cookie3 = extractCookiePair(pwChange.headers['set-cookie'], 'ela_sid');
    assert(
      pwChange.status === 200 && pwChange.json?.ok === true && !!cookie3 && cookie3 !== cookie1,
      'POST /api/auth/password succeeds and mints fresh session cookie'
    );

    const oldCookie1Pull = await apiPost('/api/sync/pull', {}, { cookie: cookie1 });
    const oldCookie2bPull = await apiPost('/api/sync/pull', {}, { cookie: cookie2b });
    const newCookie3Pull = await apiPost('/api/sync/pull', { sinceRev: 3 }, { cookie: cookie3 });
    assert(
      oldCookie1Pull.status === 401 &&
        oldCookie2bPull.status === 401 &&
        newCookie3Pull.status === 200 &&
        newCookie3Pull.json?.unchanged === true,
      'Password change immediately revokes old current session AND other device sessions while fresh session works'
    );

    /* ----------------------------------------------------------------------
     * 7. Recovery Code Rotation (/api/auth/recover)
     * ---------------------------------------------------------------------- */
    section('7. Recovery Code Rotation & Session Revocation');
    // Use a dedicated account Bob so Alice's AUTH_ID_LIMITER (5/60s) bucket stays clean
    const bobEmail = 'Bob.Recover@Example.com';
    const bobKey1 = deriveClientKeyBase64Url(bobEmail, 'BobInitialPass1!');
    const bobKey2 = deriveClientKeyBase64Url(bobEmail, 'BobRecoveredPass2#');

    const bobReg = await apiPost(
      '/api/auth/register',
      { email: bobEmail, clientKey: bobKey1, displayName: 'Bob' },
      { ip: '198.51.100.25' }
    );
    const bobId = bobReg.json?.user?.id;
    const bobRec1 = bobReg.json?.recoveryCode;
    const bobCookie1 = extractCookiePair(bobReg.headers['set-cookie'], 'ela_sid');
    assert(bobReg.status === 201 && !!bobRec1 && !!bobCookie1, 'Registered dedicated recovery test user Bob');

    const badRecRes = await apiPost(
      '/api/auth/recover',
      { email: bobEmail, recoveryCode: 'AAAAA-AAAAA-AAAAA-AAAAA', newClientKey: bobKey2 },
      { ip: '198.51.100.26' }
    );
    assert(
      badRecRes.status === 401 && badRecRes.json?.error === 'invalid_recovery_code',
      'Wrong recovery code rejected with 401'
    );

    // Test case-insensitivity / space handling on valid recovery code
    const recRes = await apiPost(
      '/api/auth/recover',
      {
        email: bobEmail,
        recoveryCode: bobRec1.toLowerCase().replace(/-/g, ' '),
        newClientKey: bobKey2,
      },
      { ip: '198.51.100.27' }
    );
    const bobRec2 = recRes.json?.recoveryCode;
    const bobCookie2 = extractCookiePair(recRes.headers['set-cookie'], 'ela_sid');
    assert(
      recRes.status === 200 &&
        recRes.json?.user?.id === bobId &&
        recRes.json?.rev === 0 &&
        !!bobRec2 &&
        bobRec2 !== bobRec1 &&
        !!bobCookie2,
      `POST /api/auth/recover succeeds, rotates recoveryCode (${bobRec2}) & mints fresh session`
    );

    // Old session bobCookie1 revoked
    const oldBobAfterRec = await apiPost('/api/sync/pull', {}, { cookie: bobCookie1 });
    assert(oldBobAfterRec.status === 401, 'Recovery immediately revokes prior sessions');

    // Old recovery code cannot be reused
    const reuseOldRec = await apiPost(
      '/api/auth/recover',
      { email: bobEmail, recoveryCode: bobRec1, newClientKey: bobKey1 },
      { ip: '198.51.100.28' }
    );
    assert(
      reuseOldRec.status === 401 && reuseOldRec.json?.error === 'invalid_recovery_code',
      'Previous recovery code is permanently invalidated after rotation'
    );

    // Login works with newly recovered password (bobKey2)
    const loginAfterRec = await apiPost(
      '/api/auth/login',
      { email: bobEmail, clientKey: bobKey2 },
      { ip: '198.51.100.29' }
    );
    assert(loginAfterRec.status === 200 && loginAfterRec.json?.user?.id === bobId, 'Login succeeds with recovered password');

    /* ----------------------------------------------------------------------
     * 8. Sliding Session Renewal (<15d) & Cron Expired Session Prune
     * ---------------------------------------------------------------------- */
    section('8. Sliding Session Renewal (<15d) & Daily Cron Prune');
    const token3 = cookie3.split('=')[1];
    const token3Hash = crypto.createHash('sha256').update(token3).digest('hex');
    const nearExpiry = Date.now() + 5 * 24 * 60 * 60 * 1000; // 5 days remaining (< 15d)
    queryLocalD1(
      persistDir,
      `UPDATE sessions SET expires_at = ${nearExpiry} WHERE token_hash = '${token3Hash}'`
    );
    const meRenew = await apiPost('/api/auth/me', {}, { cookie: cookie3 });
    const renewedHdr = findSetCookieHeader(meRenew.headers['set-cookie'], 'ela_sid');
    // Give ctx.waitUntil a brief moment to commit the D1 update
    await new Promise((r) => setTimeout(r, 250));
    const renewedRow = queryLocalD1(
      persistDir,
      `SELECT expires_at FROM sessions WHERE token_hash = '${token3Hash}'`
    )[0];
    assert(
      meRenew.status === 200 &&
        meRenew.json?.authenticated === true &&
        !!renewedHdr &&
        renewedRow &&
        Number(renewedRow.expires_at) > Date.now() + 25 * 24 * 60 * 60 * 1000,
      'Session with <15d remaining TTL triggers sliding renewal (Set-Cookie + D1 expires_at extended to 30d)'
    );

    // Insert an expired session and trigger Cron /cdn-cgi/local/scheduled
    const expiredHash = 'e'.repeat(64);
    const pastTs = Date.now() - 60_000;
    queryLocalD1(
      persistDir,
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES ('${expiredHash}', '${aliceId}', ${pastTs}, ${pastTs}, ${pastTs})`
    );
    const cronRes = await rawRequest(`${ORIGIN}/cdn-cgi/local/scheduled?cron=0+20+*+*+*`, { method: 'GET' });
    await new Promise((r) => setTimeout(r, 250));
    const expiredAfterCron = queryLocalD1(
      persistDir,
      `SELECT COUNT(*) AS cnt FROM sessions WHERE token_hash = '${expiredHash}'`
    )[0];
    const activeAfterCron = queryLocalD1(
      persistDir,
      `SELECT COUNT(*) AS cnt FROM sessions WHERE token_hash = '${token3Hash}'`
    )[0];
    assert(
      cronRes.status === 200 &&
        Number(expiredAfterCron?.cnt) === 0 &&
        Number(activeAfterCron?.cnt) === 1,
      `Daily Cron Trigger prunes expired sessions while keeping active sessions intact (cronStatus=${cronRes.status})`
    );

    /* ----------------------------------------------------------------------
     * 9. Account Delete Cascade (/api/account/delete)
     * ---------------------------------------------------------------------- */
    section('9. Account Delete Cascade');
    const delWrongPw = await apiPost(
      '/api/account/delete',
      { clientKey: aliceKey1 },
      { cookie: cookie3, ip: '198.51.100.30' }
    );
    assert(delWrongPw.status === 401, 'Account delete rejects wrong password with 401');

    const delOk = await apiPost(
      '/api/account/delete',
      { clientKey: aliceKey2 },
      { cookie: cookie3, ip: '198.51.100.31' }
    );
    const delClearHdr = findSetCookieHeader(delOk.headers['set-cookie'], 'ela_sid');
    assert(
      delOk.status === 200 && delOk.json?.ok === true && !!delClearHdr && delClearHdr.includes('Max-Age=0'),
      'POST /api/account/delete returns 200 ok:true and clears cookie'
    );

    const remUsers = queryLocalD1(persistDir, `SELECT COUNT(*) AS cnt FROM users WHERE id = '${aliceId}'`)[0];
    const remSessions = queryLocalD1(persistDir, `SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = '${aliceId}'`)[0];
    const remSnaps = queryLocalD1(persistDir, `SELECT COUNT(*) AS cnt FROM user_snapshots WHERE user_id = '${aliceId}'`)[0];
    assert(
      Number(remUsers?.cnt) === 0 && Number(remSessions?.cnt) === 0 && Number(remSnaps?.cnt) === 0,
      'Account delete cleanly removes all rows from users, sessions, and user_snapshots'
    );

    const meAfterDel = await apiPost('/api/auth/me', {}, { cookie: cookie3 });
    assert(meAfterDel.json?.authenticated === false, 'All sessions invalid immediately after account delete');

    /* ----------------------------------------------------------------------
     * 10. Workers Rate Limiters (429 BEFORE D1)
     * ---------------------------------------------------------------------- */
    section('10. Rate Limit Bindings (REGISTER_IP 3/60s, AUTH_ID 5/60s, AUTH_IP 10/60s)');
    // 10a. REGISTER_IP_LIMITER (3 / 60s)
    const regIp = '198.51.100.41';
    const regStatuses = [];
    for (let i = 1; i <= 4; i++) {
      const em = `rl-reg-${i}@example.com`;
      const r = await apiPost(
        '/api/auth/register',
        { email: em, clientKey: deriveClientKeyBase64Url(em, 'Password123!') },
        { ip: regIp }
      );
      regStatuses.push(r.status);
      if (i === 4) {
        assert(
          r.status === 429 &&
            r.json?.error === 'rate_limited' &&
            r.json?.retryAfterSec === 60 &&
            r.headers['retry-after'] === '60',
          `REGISTER_IP_LIMITER blocks 4th request with 429 rate_limited (statuses: ${regStatuses.join(',')})`
        );
        checkSecurityHeaders(r, 'REGISTER_IP_LIMITER 429');
      }
    }

    // 10b. AUTH_ID_LIMITER (5 / 60s) — vary IP so AUTH_IP does not trip first
    const targetEmail = 'victim-rl@example.com';
    const targetKey = deriveClientKeyBase64Url(targetEmail, 'WrongPass123!');
    const idStatuses = [];
    for (let i = 1; i <= 6; i++) {
      const r = await apiPost(
        '/api/auth/login',
        { email: targetEmail, clientKey: targetKey },
        { ip: `198.51.100.${50 + i}` }
      );
      idStatuses.push(r.status);
      if (i === 6) {
        assert(
          r.status === 429 && r.json?.error === 'rate_limited' && r.json?.retryAfterSec === 60,
          `AUTH_ID_LIMITER blocks 6th login for same email with 429 (statuses: ${idStatuses.join(',')})`
        );
      }
    }

    // 10c. AUTH_IP_LIMITER (10 / 60s) — vary email so AUTH_ID does not trip first
    const floodIp = '198.51.100.99';
    const ipStatuses = [];
    for (let i = 1; i <= 11; i++) {
      const em = `ip-flood-${i}@example.com`;
      const r = await apiPost(
        '/api/auth/login',
        { email: em, clientKey: deriveClientKeyBase64Url(em, 'WrongPass123!') },
        { ip: floodIp }
      );
      ipStatuses.push(r.status);
      if (i === 11) {
        assert(
          r.status === 429 && r.json?.error === 'rate_limited' && r.json?.retryAfterSec === 60,
          `AUTH_IP_LIMITER blocks 11th request from same IP with 429 (statuses: ${ipStatuses.join(',')})`
        );
      }
    }

    // Stop HTTP server cleanly before verifying HTTPS __Host-ela_sid cookie
    await killProcessTree(httpServer.child);
    httpServer = null;

    /* ----------------------------------------------------------------------
     * 11. Production HTTPS __Host-ela_sid Cookie Attributes Check
     * ---------------------------------------------------------------------- */
    section('11. Production HTTPS __Host-ela_sid + Secure Cookie Attributes');
    const httpsPort = await getFreePort();
    httpsServer = await startWranglerDev({
      port: httpsPort,
      persistDir,
      protocol: 'https',
      testScheduled: false,
    });
    const HTTPS_ORIGIN = httpsServer.baseUrl;
    const httpsEmail = 'https-cookie@example.com';
    const httpsReg = await rawRequest(`${HTTPS_ORIGIN}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: HTTPS_ORIGIN,
        'CF-Connecting-IP': '198.51.100.200',
      },
      body: {
        email: httpsEmail,
        clientKey: deriveClientKeyBase64Url(httpsEmail, 'HttpsSecurePass1!'),
        displayName: 'HTTPS User',
      },
    });
    const hostCookieHdr = findSetCookieHeader(httpsReg.headers['set-cookie'], '__Host-ela_sid');
    assert(
      httpsReg.status === 201 &&
        !!hostCookieHdr &&
        hostCookieHdr.includes('Path=/') &&
        hostCookieHdr.includes('HttpOnly') &&
        hostCookieHdr.includes('Secure') &&
        hostCookieHdr.includes('SameSite=Lax') &&
        !/\bDomain=/i.test(hostCookieHdr),
      'HTTPS register sets __Host-ela_sid with Path=/; HttpOnly; Secure; SameSite=Lax and NO Domain attribute'
    );

    const hostCookiePair = extractCookiePair(httpsReg.headers['set-cookie'], '__Host-ela_sid');
    const httpsMe = await rawRequest(`${HTTPS_ORIGIN}/api/auth/me`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: HTTPS_ORIGIN,
        Cookie: hostCookiePair,
      },
      body: {},
    });
    assert(
      httpsMe.status === 200 && httpsMe.json?.authenticated === true,
      'HTTPS /api/auth/me authenticates via __Host-ela_sid cookie'
    );

    // Ensure non-__Host dev cookie name is rejected over HTTPS
    const fakeDevCookie = hostCookiePair.replace('__Host-ela_sid=', 'ela_sid=');
    const httpsRejectDevCookie = await rawRequest(`${HTTPS_ORIGIN}/api/auth/me`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: HTTPS_ORIGIN,
        Cookie: fakeDevCookie,
      },
      body: {},
    });
    assert(
      httpsRejectDevCookie.status === 200 && httpsRejectDevCookie.json?.authenticated === false,
      'HTTPS strictly ignores plain ela_sid cookie (requires __Host-ela_sid)'
    );

    await killProcessTree(httpsServer.child);
    httpsServer = null;

    /* ----------------------------------------------------------------------
     * 12. Edge Weather Proxy (/api/weather)
     * ---------------------------------------------------------------------- */
    section('12. Edge Weather Proxy (/api/weather)');
    const stubRequests = [];
    let stubMode = 'rain';

    weatherStub = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      stubRequests.push({
        pathname: u.pathname,
        latitude: u.searchParams.get('latitude'),
        longitude: u.searchParams.get('longitude'),
        current: u.searchParams.get('current'),
      });

      if (stubMode === 'timeout') {
        const timer = setTimeout(() => {
          stubTimers.delete(timer);
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ current: { temperature_2m: 20, weather_code: 0, is_day: 1 } }));
          }
        }, 5000);
        stubTimers.add(timer);
        const cleanup = () => {
          clearTimeout(timer);
          stubTimers.delete(timer);
        };
        req.on('close', cleanup);
        res.on('close', cleanup);
        return;
      }

      if (stubMode === 'rate-limit-429') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: true, reason: 'Too many requests' }));
        return;
      }

      if (stubMode === 'non-json') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body>502 Upstream Gateway</body></html>');
        return;
      }

      if (stubMode === 'bad-json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{broken_json');
        return;
      }

      if (stubMode === 'out-of-range') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ current: { temperature_2m: 99.5, weather_code: 61, is_day: 1 } }));
        return;
      }

      const modePayloads = {
        rain: { temperature_2m: 24.6, weather_code: 61, is_day: 1 },
        clear: { temperature_2m: 31.2, weather_code: 0, is_day: 1 },
        partly_cloudy: { temperature_2m: 27.0, weather_code: 2, is_day: 1 },
        cloudy: { temperature_2m: 22.4, weather_code: 3, is_day: 1 },
        fog: { temperature_2m: 16.0, weather_code: 48, is_day: 0 },
        snow: { temperature_2m: -2.4, weather_code: 73, is_day: 0 },
        storm_night: { temperature_2m: 19.2, weather_code: 95, is_day: 0 },
      };
      const current = modePayloads[stubMode] || modePayloads.rain;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ current }));
    });

    await new Promise((resolve, reject) => {
      weatherStub.once('error', reject);
      weatherStub.listen(0, '127.0.0.1', () => resolve());
    });
    const stubPort = weatherStub.address().port;

    const weatherPort = await getFreePort();
    weatherServer = await startWranglerDev({
      port: weatherPort,
      persistDir,
      protocol: 'http',
      testScheduled: false,
      vars: {
        WEATHER_UPSTREAM: `http://127.0.0.1:${stubPort}/forecast`,
      },
    });
    const WEATHER_ORIGIN = weatherServer.baseUrl;

    async function weatherPost(opts = {}) {
      const headers = Object.assign(
        {
          'Content-Type': 'application/json',
          Origin: WEATHER_ORIGIN,
          'CF-Connecting-IP': opts.ip || '198.51.100.210',
        },
        opts.headers || {}
      );
      if (opts.omitOrigin) delete headers.Origin;
      return rawRequest(`${WEATHER_ORIGIN}/api/weather`, {
        method: 'POST',
        headers,
        body: opts.body !== undefined ? opts.body : {},
      });
    }

    // 12a. GET /api/weather -> 405 Allow: POST
    const weatherGet = await rawRequest(`${WEATHER_ORIGIN}/api/weather`, { method: 'GET' });
    assert(
      weatherGet.status === 405 &&
        weatherGet.headers.allow === 'POST' &&
        weatherGet.json?.error === 'method_not_allowed',
      'GET /api/weather returns 405 Allow: POST'
    );
    checkSecurityHeaders(weatherGet, 'GET /api/weather (405)');

    // 12b. Missing Origin -> 403 csrf_blocked
    const weatherNoOrigin = await weatherPost({ omitOrigin: true, ip: '198.51.100.211' });
    assert(
      weatherNoOrigin.status === 403 && weatherNoOrigin.json?.error === 'csrf_blocked',
      'POST /api/weather without Origin returns 403 csrf_blocked'
    );
    checkSecurityHeaders(weatherNoOrigin, 'POST /api/weather (CSRF missing origin)');

    const weatherBadOrigin = await weatherPost({
      ip: '198.51.100.211',
      headers: { Origin: 'https://evil.attacker.example' },
    });
    assert(
      weatherBadOrigin.status === 403 && weatherBadOrigin.json?.error === 'csrf_blocked',
      'POST /api/weather with cross-origin Origin returns 403 csrf_blocked'
    );

    // 12c. Missing / invalid cf geo -> 200 fallback nogeo, NO city, zero upstream call
    const weatherNoGeo = await weatherPost({
      ip: '198.51.100.212',
      headers: { 'X-Test-Geo': 'none' },
    });
    assert(
      weatherNoGeo.status === 200 &&
        weatherNoGeo.json?.ok === true &&
        weatherNoGeo.json?.condition === 'clear' &&
        weatherNoGeo.json?.tempC === null &&
        weatherNoGeo.json?.isDay === null &&
        typeof weatherNoGeo.json?.updatedAt === 'string' &&
        weatherNoGeo.json?.fallback === true &&
        weatherNoGeo.json?.reason === 'nogeo' &&
        !('city' in (weatherNoGeo.json || {})) &&
        weatherNoGeo.headers['cache-control'] === 'no-store' &&
        stubRequests.length === 0,
      'Missing cf geo returns 200 fallback nogeo, Cache-Control: no-store, NO city field, zero upstream fetch'
    );
    checkSecurityHeaders(weatherNoGeo, 'POST /api/weather (nogeo)');

    const weatherBadGeo = await weatherPost({
      ip: '198.51.100.213',
      headers: { 'X-Test-Geo': '91.5,10.0' },
    });
    assert(
      weatherBadGeo.status === 200 &&
        weatherBadGeo.json?.fallback === true &&
        weatherBadGeo.json?.reason === 'nogeo' &&
        stubRequests.length === 0,
      'Out-of-range coordinates return 200 fallback nogeo without upstream fetch'
    );

    // 12d. Valid local HTTP stub: WMO rain (61 -> 'rain'), rounded 0.1° coords, NO city
    stubMode = 'rain';
    const weatherRain = await weatherPost({
      ip: '198.51.100.214',
      headers: { 'X-Test-Geo': '10.8231,106.6789' },
    });
    const rainStubReq = stubRequests[stubRequests.length - 1];
    assert(
      weatherRain.status === 200 &&
        weatherRain.json?.ok === true &&
        weatherRain.json?.condition === 'rain' &&
        weatherRain.json?.tempC === 25 &&
        weatherRain.json?.isDay === true &&
        weatherRain.json?.fallback === false &&
        typeof weatherRain.json?.updatedAt === 'string' &&
        !('city' in (weatherRain.json || {})) &&
        rainStubReq?.pathname === '/forecast' &&
        rainStubReq?.latitude === '10.8' &&
        rainStubReq?.longitude === '106.7' &&
        rainStubReq?.current === 'temperature_2m,weather_code,is_day',
      'Valid stub maps WMO 61->rain, tempC=25, isDay=true, fallback=false, NO city, rounds coords to 0.1 deg (10.8, 106.7)'
    );
    checkSecurityHeaders(weatherRain, 'POST /api/weather (valid rain)');

    // Verify negative coord rounding (30.27130, -97.74260 -> 30.3, -97.7) + WMO storm night (95 -> 'storm')
    stubMode = 'storm_night';
    const weatherStorm = await weatherPost({
      ip: '198.51.100.215',
      headers: { 'X-Test-Geo': '30.27130,-97.74260' },
    });
    const stormStubReq = stubRequests[stubRequests.length - 1];
    assert(
      weatherStorm.status === 200 &&
        weatherStorm.json?.ok === true &&
        weatherStorm.json?.condition === 'storm' &&
        weatherStorm.json?.tempC === 19 &&
        weatherStorm.json?.isDay === false &&
        weatherStorm.json?.fallback === false &&
        !('city' in (weatherStorm.json || {})) &&
        stormStubReq?.latitude === '30.3' &&
        stormStubReq?.longitude === '-97.7',
      'Negative longitude rounds to 0.1 deg (30.3, -97.7) and maps WMO 95->storm, tempC=19, isDay=false'
    );

    // Also verify default request.cf path (no X-Test-Geo header) works cleanly in both online & offline dev
    const stubCountBeforeCf = stubRequests.length;
    const weatherCfDefault = await weatherPost({ ip: '198.51.100.221' });
    const cfRoundedRe = /^-?\d+(?:\.\d)?$/;
    const cfUsedStub = stubRequests.length > stubCountBeforeCf;
    const cfStubReq = cfUsedStub ? stubRequests[stubRequests.length - 1] : null;
    const cfDefaultOk =
      weatherCfDefault.status === 200 &&
      weatherCfDefault.json?.ok === true &&
      !('city' in (weatherCfDefault.json || {})) &&
      (weatherCfDefault.json?.fallback === false
        ? weatherCfDefault.json?.condition === 'storm' &&
          weatherCfDefault.json?.tempC === 19 &&
          weatherCfDefault.json?.isDay === false &&
          cfUsedStub &&
          cfRoundedRe.test(cfStubReq?.latitude || '') &&
          cfRoundedRe.test(cfStubReq?.longitude || '')
        : weatherCfDefault.json?.fallback === true &&
          weatherCfDefault.json?.reason === 'nogeo' &&
          weatherCfDefault.json?.tempC === null &&
          weatherCfDefault.json?.isDay === null &&
          !cfUsedStub);
    assert(
      cfDefaultOk,
      `Default request.cf path (no X-Test-Geo) cleanly returns ${weatherCfDefault.json?.fallback ? 'nogeo fallback' : '0.1-deg rounded upstream weather'} with NO city`
    );

    // Verify additional WMO groups (clear, partly_cloudy, cloudy, fog, snow)
    const wmoChecks = [
      ['clear', 'clear', 31, true],
      ['partly_cloudy', 'partly_cloudy', 27, true],
      ['cloudy', 'cloudy', 22, true],
      ['fog', 'fog', 16, false],
      ['snow', 'snow', -2, false],
    ];
    let wmoAllOk = true;
    for (let i = 0; i < wmoChecks.length; i++) {
      const [mode, expectedCond, expectedTemp, expectedDay] = wmoChecks[i];
      stubMode = mode;
      const r = await weatherPost({
        ip: `198.51.100.${216 + i}`,
        headers: { 'X-Test-Geo': '21.0285,105.8542' },
      });
      if (
        r.status !== 200 ||
        r.json?.condition !== expectedCond ||
        r.json?.tempC !== expectedTemp ||
        r.json?.isDay !== expectedDay ||
        r.json?.fallback !== false ||
        'city' in (r.json || {})
      ) {
        wmoAllOk = false;
      }
    }
    assert(wmoAllOk, 'WMO weather_code helper maps clear/partly_cloudy/cloudy/fog/snow accurately with rounded tempC');

    // 12e. Upstream 429, non-JSON, malformed JSON, out-of-range, timeout -> 200 fallback (NEVER 5xx!)
    stubMode = 'rate-limit-429';
    const weather429 = await weatherPost({
      ip: '198.51.100.222',
      headers: { 'X-Test-Geo': '10.8,106.7' },
    });
    assert(
      weather429.status === 200 &&
        weather429.json?.ok === true &&
        weather429.json?.condition === 'clear' &&
        weather429.json?.tempC === null &&
        weather429.json?.isDay === null &&
        weather429.json?.fallback === true &&
        weather429.json?.reason === 'upstream' &&
        !('city' in (weather429.json || {})),
      'Upstream 429 returns 200 fallback reason=upstream (never 5xx)'
    );
    checkSecurityHeaders(weather429, 'POST /api/weather (upstream 429 fallback)');

    stubMode = 'non-json';
    const weatherNonJson = await weatherPost({
      ip: '198.51.100.223',
      headers: { 'X-Test-Geo': '10.8,106.7' },
    });
    assert(
      weatherNonJson.status === 200 &&
        weatherNonJson.json?.ok === true &&
        weatherNonJson.json?.fallback === true &&
        weatherNonJson.json?.reason === 'upstream',
      'Upstream non-JSON content-type returns 200 fallback reason=upstream'
    );

    stubMode = 'bad-json';
    const weatherBadJson = await weatherPost({
      ip: '198.51.100.224',
      headers: { 'X-Test-Geo': '10.8,106.7' },
    });
    assert(
      weatherBadJson.status === 200 &&
        weatherBadJson.json?.ok === true &&
        weatherBadJson.json?.fallback === true &&
        weatherBadJson.json?.reason === 'upstream',
      'Upstream malformed JSON body returns 200 fallback reason=upstream'
    );

    stubMode = 'out-of-range';
    const weatherBadRange = await weatherPost({
      ip: '198.51.100.225',
      headers: { 'X-Test-Geo': '10.8,106.7' },
    });
    assert(
      weatherBadRange.status === 200 &&
        weatherBadRange.json?.ok === true &&
        weatherBadRange.json?.fallback === true &&
        weatherBadRange.json?.reason === 'upstream',
      'Upstream out-of-range temperature_2m returns 200 fallback reason=upstream'
    );

    stubMode = 'timeout';
    const weatherTimeout = await weatherPost({
      ip: '198.51.100.226',
      headers: { 'X-Test-Geo': '10.8,106.7' },
    });
    assert(
      weatherTimeout.status === 200 &&
        weatherTimeout.json?.ok === true &&
        weatherTimeout.json?.condition === 'clear' &&
        weatherTimeout.json?.tempC === null &&
        weatherTimeout.json?.isDay === null &&
        weatherTimeout.json?.fallback === true &&
        weatherTimeout.json?.reason === 'timeout' &&
        !('city' in (weatherTimeout.json || {})),
      'Upstream timeout (>3500ms) aborts cleanly and returns 200 fallback reason=timeout (never 5xx)'
    );
    checkSecurityHeaders(weatherTimeout, 'POST /api/weather (timeout fallback)');

    // 12f. WEATHER_IP_LIMITER burst > 6 requests -> 429 rate_limited BEFORE upstream fetch
    stubMode = 'rain';
    const weatherBurstIp = '198.51.100.240';
    const stubCountBeforeBurst = stubRequests.length;
    const weatherBurstStatuses = [];
    for (let i = 1; i <= 7; i++) {
      const r = await weatherPost({
        ip: weatherBurstIp,
        headers: { 'X-Test-Geo': '10.8,106.7' },
      });
      weatherBurstStatuses.push(r.status);
      if (i === 7) {
        assert(
          r.status === 429 &&
            r.json?.error === 'rate_limited' &&
            r.json?.retryAfterSec === 60 &&
            r.headers['retry-after'] === '60' &&
            stubRequests.length - stubCountBeforeBurst === 6,
          `WEATHER_IP_LIMITER blocks 7th request with 429 rate_limited before upstream fetch (statuses: ${weatherBurstStatuses.join(',')})`
        );
        checkSecurityHeaders(r, 'WEATHER_IP_LIMITER 429');
      }
    }

    // 12g. Structured logs audit: ZERO PII / IP / geo / city / upstream URL
    const weatherLogLines = weatherServer
      .getLogs()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('{') && line.includes('"event":"weather"'));
    const allowedLogKeys = new Set(['level', 'ts', 'event', 'status', 'fallback', 'reason', 'durationMs']);
    const logsPiiClean =
      weatherLogLines.length > 0 &&
      weatherLogLines.every((line) => {
        if (
          line.includes('198.51.100') ||
          line.includes('10.8') ||
          line.includes('106.7') ||
          line.includes('30.27') ||
          line.includes('127.0.0.1') ||
          line.includes('city')
        ) {
          return false;
        }
        try {
          const parsed = JSON.parse(line);
          return Object.keys(parsed).every((k) => allowedLogKeys.has(k));
        } catch {
          return false;
        }
      });
    assert(
      logsPiiClean,
      `Weather logs emit only {event,status,fallback,reason,durationMs} with ZERO PII/IP/geo/URL (${weatherLogLines.length} lines checked)`
    );
  } finally {
    for (const t of stubTimers) clearTimeout(t);
    stubTimers.clear();
    if (httpServer) await killProcessTree(httpServer.child);
    if (httpsServer) await killProcessTree(httpsServer.child);
    if (weatherServer) await killProcessTree(weatherServer.child);
    if (weatherStub) {
      await new Promise((resolve) => weatherStub.close(() => resolve()));
    }
    // Clean up isolated temp D1 directory
    try {
      fs.rmSync(persistDir, { recursive: true, force: true });
    } catch {
      // ignore transient Windows file lock if any
    }
  }

  console.log(`\n========================================`);
  console.log(`Worker + D1 Integration Tests: ${passed} passed, ${failed} failed`);
  console.log(`========================================`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\n[FATAL]', err);
  process.exit(1);
});
