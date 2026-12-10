/// <reference path="../worker-configuration.d.ts" />

/**
 * Cloudflare Worker backend for English Learning App v5.
 *
 * Security & Free-Tier Architecture (all 18 Opus amendments):
 * - All /api/* endpoints are strictly POST-only (closes legacy SW GET caching).
 * - Client-side PBKDF2-SHA256 (600k) + server-side HMAC-SHA256(AUTH_PEPPER, salt || clientKey)
 *   verified with crypto.subtle.timingSafeEqual (<1ms CPU).
 * - Zero-D1-write Cloudflare Rate Limiting bindings checked before any D1 read or crypto.
 * - Opaque gzip-compressed D1 BLOB snapshots (<= 256 KB, no server JSON.parse of payload).
 * - Strict CSRF check (Content-Type: application/json + Origin === requestOrigin || Sec-Fetch-Site === same-origin).
 * - __Host-ela_sid HttpOnly Secure SameSite=Lax cookie on HTTPS (ela_sid on local HTTP dev).
 * - Sliding session renewal only when remaining TTL < 15 days + daily Cron prune.
 */

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 2,592,000 s
const SESSION_RENEW_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000; // 15 days
const MAX_FUTURE_HLC_SKEW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_AUTH_BODY_BYTES = 8 * 1024; // 8 KB
const MAX_PUSH_BODY_BYTES = 380 * 1024; // 380 KB JSON wrapper
const MAX_GZIP_BLOB_BYTES = 256 * 1024; // 256 KB decoded gzip BLOB
const RATE_LIMIT_RETRY_SEC = 60;
const DEFAULT_WEATHER_UPSTREAM = 'https://api.open-meteo.com/v1/forecast';
const WEATHER_TIMEOUT_MS = 3500;
const LOCAL_STUB_UPSTREAM_RE = /^http:\/\/127\.0\.0\.1(?::\d+)?(\/|$)/;

declare global {
  interface Env {
    WEATHER_IP_LIMITER: RateLimit;
    WEATHER_UPSTREAM?: string;
  }
}

const COOKIE_NAME_PROD = '__Host-ela_sid';
const COOKIE_NAME_DEV = 'ela_sid';

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,189}\.[^\s@]{2,}$/;
const KDF_VERSION_RE = /^[a-z0-9._-]{1,24}$/i;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const HEX_32_RE = /^[0-9a-f]{32}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const BASE64_ANY_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true });

const API_ROUTES = new Set<string>([
  '/api/auth/register',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/auth/password',
  '/api/auth/recover',
  '/api/account/delete',
  '/api/sync/pull',
  '/api/sync/push',
  '/api/weather',
]);

interface UserDto {
  id: string;
  email: string;
  displayName: string;
  kdfVersion: string;
  createdAt: string;
}

interface SessionUserRow {
  token_hash: string;
  expires_at: number;
  id: string;
  email: string;
  display_name: string;
  kdf_version: string;
  created_at: string;
  rev: number | null;
  snapshot_updated_at: string | null;
}

interface LoginUserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  password_salt: string;
  kdf_version: string;
  recovery_hash: string;
  created_at: string;
  rev: number | null;
  snapshot_updated_at: string | null;
}

interface PasswordCheckRow {
  password_hash: string;
  password_salt: string;
}

interface SnapshotRow {
  rev: number;
  payload: unknown;
  payload_schema: number;
  payload_bytes: number;
  updated_at: string;
}

interface AuthenticatedContext {
  user: UserDto;
  rev: number;
  updatedAt: string;
  tokenHash: string;
  renewedCookieHeader: string | null;
}

type BodyReadResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string };

/* --------------------------------------------------------------------------
 * Structured PII-free logging
 * -------------------------------------------------------------------------- */

function logJson(level: 'info' | 'warn' | 'error', payload: Record<string, unknown>): void {
  const line = JSON.stringify({ level, ts: Date.now(), ...payload });
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

/* --------------------------------------------------------------------------
 * Security response helpers
 * -------------------------------------------------------------------------- */

function apiJson(
  body: Record<string, unknown>,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  const responseBody = { ...body, serverNow: Date.now() };
  return new Response(JSON.stringify(responseBody), { status, headers });
}

function withSetCookie(headers: Record<string, string>, setCookie: string | null): Record<string, string> {
  if (setCookie) {
    headers['Set-Cookie'] = setCookie;
  }
  return headers;
}

/* --------------------------------------------------------------------------
 * Cookie & Origin / CSRF helpers
 * -------------------------------------------------------------------------- */

function isLocalHttpDev(url: URL): boolean {
  return (
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]')
  );
}

function buildSessionCookie(url: URL, token: string): string {
  if (isLocalHttpDev(url)) {
    return `${COOKIE_NAME_DEV}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}`;
  }
  return `${COOKIE_NAME_PROD}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}`;
}

function buildClearCookie(url: URL): string {
  if (isLocalHttpDev(url)) {
    return `${COOKIE_NAME_DEV}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }
  return `${COOKIE_NAME_PROD}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function extractSessionToken(request: Request, url: URL): string | null {
  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) return null;
  const localDev = isLocalHttpDev(url);
  let prodVal: string | null = null;
  let devVal: string | null = null;

  const parts = cookieHeader.split(';');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name === COOKIE_NAME_PROD) {
      prodVal = val;
    } else if (localDev && name === COOKIE_NAME_DEV) {
      devVal = val;
    }
  }

  const candidate = localDev ? (prodVal ?? devVal) : prodVal;
  if (!candidate || !HEX_64_RE.test(candidate)) return null;
  return candidate;
}

function checkCsrf(request: Request, url: URL): boolean {
  const ct = request.headers.get('Content-Type');
  if (!ct) return false;
  const mediaType = ct.split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') return false;

  const origin = request.headers.get('Origin');
  if (origin !== null) {
    return origin === url.origin;
  }

  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  return secFetchSite === 'same-origin';
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) {
    const first = xff.split(',')[0].trim();
    if (first) return first;
  }
  return 'unknown';
}

/* --------------------------------------------------------------------------
 * Streamed body reader with hard byte cap BEFORE JSON.parse
 * -------------------------------------------------------------------------- */

async function readJsonBodyWithCap(
  request: Request,
  maxBytes: number,
  allowEmpty = false
): Promise<BodyReadResult> {
  const clHeader = request.headers.get('Content-Length');
  if (clHeader !== null) {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: 'payload_too_large' };
    }
  }

  if (!request.body) {
    return allowEmpty ? { ok: true, data: {} } : { ok: false, status: 400, error: 'invalid_json' };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: 'payload_too_large' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'body_read_failed' };
  }

  if (totalBytes === 0) {
    return allowEmpty ? { ok: true, data: {} } : { ok: false, status: 400, error: 'invalid_json' };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }

  let text: string;
  try {
    text = TEXT_DECODER.decode(merged);
  } catch {
    return { ok: false, status: 400, error: 'invalid_utf8' };
  }

  const trimmed = text.trim();
  if (!trimmed) {
    return allowEmpty ? { ok: true, data: {} } : { ok: false, status: 400, error: 'invalid_json' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, status: 400, error: 'invalid_json' };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: 'invalid_json_object' };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}

/* --------------------------------------------------------------------------
 * Encoding & Cryptographic helpers (Web Crypto, <1ms CPU)
 * -------------------------------------------------------------------------- */

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.byteLength; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return buf;
}

async function sha256Bytes(data: Uint8Array | string): Promise<Uint8Array> {
  const input = typeof data === 'string' ? TEXT_ENCODER.encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', input);
  return new Uint8Array(digest);
}

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return bytesToHex(await sha256Bytes(data));
}

function decodeBase64Url32(input: unknown): Uint8Array | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 64 || !BASE64URL_RE.test(trimmed)) return null;
  const noPad = trimmed.replace(/=+$/, '');
  if (noPad.length % 4 === 1) return null;
  const standard = noPad.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
  try {
    const bin = atob(padded);
    if (bin.length !== 32) return null;
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

type PayloadDecodeResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; status: number; error: string };

function decodeGzipBase64Payload(input: unknown): PayloadDecodeResult {
  if (typeof input !== 'string') {
    return { ok: false, status: 400, error: 'invalid_payload' };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, status: 400, error: 'empty_payload' };
  }
  if (!BASE64_ANY_RE.test(trimmed)) {
    return { ok: false, status: 400, error: 'invalid_base64' };
  }
  const noPad = trimmed.replace(/=+$/, '');
  if (noPad.length % 4 === 1) {
    return { ok: false, status: 400, error: 'invalid_base64' };
  }
  const estimatedBytes = Math.floor((noPad.length * 3) / 4);
  if (estimatedBytes > MAX_GZIP_BLOB_BYTES) {
    return { ok: false, status: 413, error: 'payload_too_large' };
  }
  if (estimatedBytes === 0) {
    return { ok: false, status: 400, error: 'empty_payload' };
  }

  const standard = noPad.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
  let bin: string;
  try {
    bin = atob(padded);
  } catch {
    return { ok: false, status: 400, error: 'invalid_base64' };
  }

  if (bin.length === 0) {
    return { ok: false, status: 400, error: 'empty_payload' };
  }
  if (bin.length > MAX_GZIP_BLOB_BYTES) {
    return { ok: false, status: 413, error: 'payload_too_large' };
  }

  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }

  // Verify gzip magic bytes (0x1f 0x8b) without decompressing or JSON.parsing on server
  if (bytes.byteLength < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return { ok: false, status: 400, error: 'invalid_gzip_payload' };
  }

  return { ok: true, bytes };
}

function d1BlobToUint8Array(val: unknown): Uint8Array | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Uint8Array) return val;
  if (val instanceof ArrayBuffer) return new Uint8Array(val);
  if (ArrayBuffer.isView(val)) {
    return new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
  }
  if (Array.isArray(val)) {
    return new Uint8Array(val as number[]);
  }
  return null;
}

function uint8ToBase64(bytes: Uint8Array | null): string | null {
  if (!bytes || bytes.byteLength === 0) return null;
  const CHUNK = 8192;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    const end = Math.min(i + CHUNK, bytes.byteLength);
    let chunkStr = '';
    for (let j = i; j < end; j++) {
      chunkStr += String.fromCharCode(bytes[j]);
    }
    binary += chunkStr;
  }
  return btoa(binary);
}

function getPepper(env: Env): string | null {
  if (typeof env.AUTH_PEPPER !== 'string' || env.AUTH_PEPPER.length < 16) {
    return null;
  }
  return env.AUTH_PEPPER;
}

async function computePasswordMac(
  pepper: string,
  saltBytes: Uint8Array,
  clientKeyBytes: Uint8Array
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const message = new Uint8Array(saltBytes.byteLength + clientKeyBytes.byteLength);
  message.set(saltBytes, 0);
  message.set(clientKeyBytes, saltBytes.byteLength);
  const sig = await crypto.subtle.sign('HMAC', key, message);
  return new Uint8Array(sig);
}

async function verifyPasswordMac(
  pepper: string,
  storedSaltHex: string,
  storedHashHex: string,
  clientKeyBytes: Uint8Array
): Promise<boolean> {
  if (!HEX_32_RE.test(storedSaltHex) || !HEX_64_RE.test(storedHashHex)) {
    return false;
  }
  const saltBytes = hexToBytes(storedSaltHex);
  const expectedBytes = hexToBytes(storedHashHex);
  if (!saltBytes || !expectedBytes || expectedBytes.byteLength !== 32) {
    return false;
  }
  const computed = await computePasswordMac(pepper, saltBytes, clientKeyBytes);
  return constantTimeEqual32(computed, expectedBytes);
}

function constantTimeEqual32(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== 32 || b.byteLength !== 32) return false;
  return crypto.subtle.timingSafeEqual(a, b);
}

/**
 * Generates a Crockford Base32 recovery code formatted as 4x5 groups (XXXXX-XXXXX-XXXXX-XXXXX)
 * from 16 CSPRNG bytes (128-bit entropy pool, 20 x 5-bit uniform groups with zero modulo bias).
 */
function generateRecoveryCode(): { formatted: string; normalized: string } {
  const entropy = randomBytes(16);
  let chars = '';
  let bitBuffer = 0;
  let bitsInBuffer = 0;

  for (let i = 0; i < entropy.byteLength && chars.length < 20; i++) {
    bitBuffer = (bitBuffer << 8) | entropy[i];
    bitsInBuffer += 8;
    while (bitsInBuffer >= 5 && chars.length < 20) {
      bitsInBuffer -= 5;
      const idx = (bitBuffer >>> bitsInBuffer) & 31;
      chars += CROCKFORD_ALPHABET[idx];
    }
  }

  const formatted = `${chars.slice(0, 5)}-${chars.slice(5, 10)}-${chars.slice(10, 15)}-${chars.slice(15, 20)}`;
  return { formatted, normalized: chars };
}

function normalizeRecoveryCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (cleaned.length !== 20 || !/^[0-9A-HJKMNP-TV-Z]{20}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/* --------------------------------------------------------------------------
 * Input validation helpers
 * -------------------------------------------------------------------------- */

function parseEmail(input: unknown): { email: string; emailNorm: string } | null {
  if (typeof input !== 'string') return null;
  const email = input.trim();
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return { email, emailNorm: email.toLowerCase() };
}

function parseDisplayName(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60);
}

function parseKdfVersion(input: unknown): string | null {
  if (input === undefined || input === null || input === '') return 'ela-v1';
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!KDF_VERSION_RE.test(trimmed)) return null;
  return trimmed;
}

function toUserDto(row: {
  id: string;
  email: string;
  display_name: string;
  kdf_version: string;
  created_at: string;
}): UserDto {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    kdfVersion: row.kdf_version,
    createdAt: row.created_at,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg);
}

/* --------------------------------------------------------------------------
 * Session authentication & sliding renewal (< 15 days remaining TTL only)
 * -------------------------------------------------------------------------- */

async function authenticateSession(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<AuthenticatedContext | null> {
  const token = extractSessionToken(request, url);
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const now = Date.now();

  const row = await env.DB.prepare(
    `SELECT se.token_hash, se.expires_at,
            u.id, u.email, u.display_name, u.kdf_version, u.created_at,
            sn.rev, sn.updated_at AS snapshot_updated_at
     FROM sessions se
     JOIN users u ON u.id = se.user_id
     LEFT JOIN user_snapshots sn ON sn.user_id = u.id
     WHERE se.token_hash = ? AND se.expires_at > ?`
  )
    .bind(tokenHash, now)
    .first<SessionUserRow>();

  if (!row) return null;

  let renewedCookieHeader: string | null = null;
  const remainingMs = row.expires_at - now;
  if (remainingMs < SESSION_RENEW_THRESHOLD_MS) {
    const newExpiresAt = now + SESSION_TTL_MS;
    ctx.waitUntil(
      env.DB.prepare('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ?')
        .bind(newExpiresAt, now, tokenHash)
        .run()
        .catch((err) => {
          logJson('warn', {
            event: 'session_renew_failed',
            error: err instanceof Error ? err.message : 'unknown',
          });
        })
    );
    renewedCookieHeader = buildSessionCookie(url, token);
  }

  return {
    user: toUserDto(row),
    rev: row.rev ?? 0,
    updatedAt: row.snapshot_updated_at ?? row.created_at,
    tokenHash,
    renewedCookieHeader,
  };
}

/* --------------------------------------------------------------------------
 * Endpoint Handlers
 * -------------------------------------------------------------------------- */

async function handleRegister(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const ip = getClientIp(request);
  const ipLimit = await env.REGISTER_IP_LIMITER.limit({ key: ip });
  if (!ipLimit.success) {
    logJson('warn', { event: 'rate_limited', route: '/api/auth/register', limiter: 'register_ip' });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const pepper = getPepper(env);
  if (!pepper) {
    logJson('error', { event: 'config_error', route: '/api/auth/register', detail: 'missing_auth_pepper' });
    return apiJson({ error: 'server_misconfigured' }, 500);
  }

  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, false);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const parsedEmail = parseEmail(bodyRes.data.email);
  if (!parsedEmail) {
    return apiJson({ error: 'invalid_email' }, 400);
  }

  const clientKeyBytes = decodeBase64Url32(bodyRes.data.clientKey);
  if (!clientKeyBytes) {
    return apiJson({ error: 'invalid_client_key' }, 400);
  }

  const kdfVersion = parseKdfVersion(bodyRes.data.kdfVersion);
  if (!kdfVersion) {
    return apiJson({ error: 'invalid_kdf_version' }, 400);
  }

  const displayName = parseDisplayName(bodyRes.data.displayName);

  const userId = crypto.randomUUID();
  const saltBytes = randomBytes(16);
  const saltHex = bytesToHex(saltBytes);
  const passwordMac = await computePasswordMac(pepper, saltBytes, clientKeyBytes);
  const passwordHashHex = bytesToHex(passwordMac);

  const recovery = generateRecoveryCode();
  const recoveryHashHex = await sha256Hex(recovery.normalized);

  const sessionToken = bytesToHex(randomBytes(32));
  const sessionTokenHash = await sha256Hex(sessionToken);

  const oldToken = extractSessionToken(request, url);
  const oldTokenHash = oldToken ? await sha256Hex(oldToken) : null;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = nowMs + SESSION_TTL_MS;

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO users (id, email, email_norm, display_name, password_hash, password_salt, kdf_version, recovery_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      userId,
      parsedEmail.email,
      parsedEmail.emailNorm,
      displayName,
      passwordHashHex,
      saltHex,
      kdfVersion,
      recoveryHashHex,
      nowIso,
      nowIso
    ),
    env.DB.prepare(
      `INSERT INTO user_snapshots (user_id, rev, payload, payload_schema, payload_bytes, client_build, updated_at)
       VALUES (?, 0, NULL, 3, 0, '', ?)`
    ).bind(userId, nowIso),
    env.DB.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(sessionTokenHash, userId, expiresAt, nowMs, nowMs),
  ];

  if (oldTokenHash) {
    stmts.push(env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(oldTokenHash));
  }

  try {
    await env.DB.batch(stmts);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return apiJson({ error: 'email_exists' }, 409);
    }
    throw err;
  }

  const emailHashPrefix = (await sha256Hex(parsedEmail.emailNorm)).slice(0, 12);
  logJson('info', { event: 'auth_register', status: 201, emailHashPrefix });

  const user: UserDto = {
    id: userId,
    email: parsedEmail.email,
    displayName,
    kdfVersion,
    createdAt: nowIso,
  };

  return apiJson(
    { user, rev: 0, recoveryCode: recovery.formatted },
    201,
    { 'Set-Cookie': buildSessionCookie(url, sessionToken) }
  );
}

async function handleLogin(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const ip = getClientIp(request);
  const ipLimit = await env.AUTH_IP_LIMITER.limit({ key: ip });
  if (!ipLimit.success) {
    logJson('warn', { event: 'rate_limited', route: '/api/auth/login', limiter: 'auth_ip' });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const pepper = getPepper(env);
  if (!pepper) {
    logJson('error', { event: 'config_error', route: '/api/auth/login', detail: 'missing_auth_pepper' });
    return apiJson({ error: 'server_misconfigured' }, 500);
  }

  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, false);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const parsedEmail = parseEmail(bodyRes.data.email);
  if (!parsedEmail) {
    return apiJson({ error: 'invalid_email' }, 400);
  }

  const clientKeyBytes = decodeBase64Url32(bodyRes.data.clientKey);
  if (!clientKeyBytes) {
    return apiJson({ error: 'invalid_client_key' }, 400);
  }

  const emailHash = await sha256Hex(parsedEmail.emailNorm);
  const idLimit = await env.AUTH_ID_LIMITER.limit({ key: emailHash });
  if (!idLimit.success) {
    logJson('warn', {
      event: 'rate_limited',
      route: '/api/auth/login',
      limiter: 'auth_id',
      emailHashPrefix: emailHash.slice(0, 12),
    });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.password_hash, u.password_salt, u.kdf_version, u.recovery_hash, u.created_at,
            sn.rev, sn.updated_at AS snapshot_updated_at
     FROM users u
     LEFT JOIN user_snapshots sn ON sn.user_id = u.id
     WHERE u.email_norm = ?`
  )
    .bind(parsedEmail.emailNorm)
    .first<LoginUserRow>();

  if (!row) {
    // Perform uniform-time dummy HMAC (~0.1ms) without touching D1 again
    await computePasswordMac(pepper, new Uint8Array(16), clientKeyBytes);
    return apiJson({ error: 'invalid_credentials' }, 401);
  }

  const valid = await verifyPasswordMac(pepper, row.password_salt, row.password_hash, clientKeyBytes);
  if (!valid) {
    logJson('warn', {
      event: 'auth_login_failed',
      status: 401,
      emailHashPrefix: emailHash.slice(0, 12),
    });
    return apiJson({ error: 'invalid_credentials' }, 401);
  }

  const sessionToken = bytesToHex(randomBytes(32));
  const sessionTokenHash = await sha256Hex(sessionToken);
  const oldToken = extractSessionToken(request, url);
  const oldTokenHash = oldToken ? await sha256Hex(oldToken) : null;

  const nowMs = Date.now();
  const expiresAt = nowMs + SESSION_TTL_MS;

  const stmts: D1PreparedStatement[] = [];
  if (oldTokenHash) {
    stmts.push(env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(oldTokenHash));
  }
  stmts.push(
    env.DB.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(sessionTokenHash, row.id, expiresAt, nowMs, nowMs)
  );
  await env.DB.batch(stmts);

  logJson('info', {
    event: 'auth_login',
    status: 200,
    emailHashPrefix: emailHash.slice(0, 12),
  });

  return apiJson(
    {
      user: toUserDto(row),
      rev: row.rev ?? 0,
      updatedAt: row.snapshot_updated_at ?? row.created_at,
    },
    200,
    { 'Set-Cookie': buildSessionCookie(url, sessionToken) }
  );
}

async function handleLogout(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, true);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const token = extractSessionToken(request, url);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }

  return apiJson({ ok: true }, 200, { 'Set-Cookie': buildClearCookie(url) });
}

async function handleMe(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, true);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const presentedToken = extractSessionToken(request, url);
  const auth = await authenticateSession(request, url, env, ctx);
  if (!auth) {
    const headers: Record<string, string> = {};
    if (presentedToken) {
      headers['Set-Cookie'] = buildClearCookie(url);
    }
    return apiJson({ authenticated: false }, 200, headers);
  }

  return apiJson(
    {
      authenticated: true,
      user: auth.user,
      rev: auth.rev,
      updatedAt: auth.updatedAt,
    },
    200,
    withSetCookie({}, auth.renewedCookieHeader)
  );
}

async function handlePasswordChange(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const ip = getClientIp(request);
  const ipLimit = await env.AUTH_IP_LIMITER.limit({ key: ip });
  if (!ipLimit.success) {
    logJson('warn', { event: 'rate_limited', route: '/api/auth/password', limiter: 'auth_ip' });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const pepper = getPepper(env);
  if (!pepper) {
    logJson('error', { event: 'config_error', route: '/api/auth/password', detail: 'missing_auth_pepper' });
    return apiJson({ error: 'server_misconfigured' }, 500);
  }

  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, false);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const currentKeyBytes = decodeBase64Url32(bodyRes.data.currentClientKey);
  const newKeyBytes = decodeBase64Url32(bodyRes.data.newClientKey);
  if (!currentKeyBytes || !newKeyBytes) {
    return apiJson({ error: 'invalid_client_key' }, 400);
  }

  const auth = await authenticateSession(request, url, env, ctx);
  if (!auth) {
    return apiJson({ error: 'unauthenticated' }, 401);
  }

  const userRow = await env.DB.prepare(
    'SELECT password_hash, password_salt FROM users WHERE id = ?'
  )
    .bind(auth.user.id)
    .first<PasswordCheckRow>();

  if (!userRow) {
    return apiJson({ error: 'unauthenticated' }, 401);
  }

  const valid = await verifyPasswordMac(
    pepper,
    userRow.password_salt,
    userRow.password_hash,
    currentKeyBytes
  );
  if (!valid) {
    return apiJson({ error: 'invalid_credentials' }, 401);
  }

  const newSaltBytes = randomBytes(16);
  const newSaltHex = bytesToHex(newSaltBytes);
  const newMac = await computePasswordMac(pepper, newSaltBytes, newKeyBytes);
  const newHashHex = bytesToHex(newMac);

  const newSessionToken = bytesToHex(randomBytes(32));
  const newSessionTokenHash = await sha256Hex(newSessionToken);

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = nowMs + SESSION_TTL_MS;

  await env.DB.batch([
    env.DB.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?'
    ).bind(newHashHex, newSaltHex, nowIso, auth.user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(auth.user.id),
    env.DB.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(newSessionTokenHash, auth.user.id, expiresAt, nowMs, nowMs),
  ]);

  logJson('info', { event: 'auth_password_changed', status: 200 });

  return apiJson({ ok: true }, 200, {
    'Set-Cookie': buildSessionCookie(url, newSessionToken),
  });
}

async function handleRecover(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const ip = getClientIp(request);
  const ipLimit = await env.AUTH_IP_LIMITER.limit({ key: ip });
  if (!ipLimit.success) {
    logJson('warn', { event: 'rate_limited', route: '/api/auth/recover', limiter: 'auth_ip' });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const pepper = getPepper(env);
  if (!pepper) {
    logJson('error', { event: 'config_error', route: '/api/auth/recover', detail: 'missing_auth_pepper' });
    return apiJson({ error: 'server_misconfigured' }, 500);
  }

  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, false);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const parsedEmail = parseEmail(bodyRes.data.email);
  if (!parsedEmail) {
    return apiJson({ error: 'invalid_email' }, 400);
  }

  const normalizedCode = normalizeRecoveryCode(bodyRes.data.recoveryCode);
  if (!normalizedCode) {
    return apiJson({ error: 'invalid_recovery_code' }, 400);
  }

  const newKeyBytes = decodeBase64Url32(bodyRes.data.newClientKey);
  if (!newKeyBytes) {
    return apiJson({ error: 'invalid_client_key' }, 400);
  }

  const emailHash = await sha256Hex(parsedEmail.emailNorm);
  const idLimit = await env.AUTH_ID_LIMITER.limit({ key: emailHash });
  if (!idLimit.success) {
    logJson('warn', {
      event: 'rate_limited',
      route: '/api/auth/recover',
      limiter: 'auth_id',
      emailHashPrefix: emailHash.slice(0, 12),
    });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.password_hash, u.password_salt, u.kdf_version, u.recovery_hash, u.created_at,
            sn.rev, sn.updated_at AS snapshot_updated_at
     FROM users u
     LEFT JOIN user_snapshots sn ON sn.user_id = u.id
     WHERE u.email_norm = ?`
  )
    .bind(parsedEmail.emailNorm)
    .first<LoginUserRow>();

  if (!row || !HEX_64_RE.test(row.recovery_hash)) {
    return apiJson({ error: 'invalid_recovery_code' }, 401);
  }

  const providedHashBytes = await sha256Bytes(normalizedCode);
  const expectedHashBytes = hexToBytes(row.recovery_hash);
  if (!expectedHashBytes || !constantTimeEqual32(providedHashBytes, expectedHashBytes)) {
    logJson('warn', {
      event: 'auth_recover_failed',
      status: 401,
      emailHashPrefix: emailHash.slice(0, 12),
    });
    return apiJson({ error: 'invalid_recovery_code' }, 401);
  }

  const newSaltBytes = randomBytes(16);
  const newSaltHex = bytesToHex(newSaltBytes);
  const newMac = await computePasswordMac(pepper, newSaltBytes, newKeyBytes);
  const newHashHex = bytesToHex(newMac);

  const nextRecovery = generateRecoveryCode();
  const nextRecoveryHashHex = await sha256Hex(nextRecovery.normalized);

  const newSessionToken = bytesToHex(randomBytes(32));
  const newSessionTokenHash = await sha256Hex(newSessionToken);
  const oldToken = extractSessionToken(request, url);
  const oldTokenHash = oldToken ? await sha256Hex(oldToken) : null;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = nowMs + SESSION_TTL_MS;

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ?, recovery_hash = ?, updated_at = ? WHERE id = ?'
    ).bind(newHashHex, newSaltHex, nextRecoveryHashHex, nowIso, row.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.id),
  ];

  if (oldTokenHash) {
    stmts.push(env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(oldTokenHash));
  }

  stmts.push(
    env.DB.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(newSessionTokenHash, row.id, expiresAt, nowMs, nowMs)
  );

  await env.DB.batch(stmts);

  logJson('info', {
    event: 'auth_recover_success',
    status: 200,
    emailHashPrefix: emailHash.slice(0, 12),
  });

  return apiJson(
    {
      user: toUserDto(row),
      rev: row.rev ?? 0,
      recoveryCode: nextRecovery.formatted,
    },
    200,
    { 'Set-Cookie': buildSessionCookie(url, newSessionToken) }
  );
}

async function handleAccountDelete(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const ip = getClientIp(request);
  const ipLimit = await env.AUTH_IP_LIMITER.limit({ key: ip });
  if (!ipLimit.success) {
    logJson('warn', { event: 'rate_limited', route: '/api/account/delete', limiter: 'auth_ip' });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const pepper = getPepper(env);
  if (!pepper) {
    logJson('error', { event: 'config_error', route: '/api/account/delete', detail: 'missing_auth_pepper' });
    return apiJson({ error: 'server_misconfigured' }, 500);
  }

  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, false);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const clientKeyBytes = decodeBase64Url32(bodyRes.data.clientKey);
  if (!clientKeyBytes) {
    return apiJson({ error: 'invalid_client_key' }, 400);
  }

  const auth = await authenticateSession(request, url, env, ctx);
  if (!auth) {
    return apiJson({ error: 'unauthenticated' }, 401);
  }

  const userRow = await env.DB.prepare(
    'SELECT password_hash, password_salt FROM users WHERE id = ?'
  )
    .bind(auth.user.id)
    .first<PasswordCheckRow>();

  if (!userRow) {
    return apiJson({ error: 'unauthenticated' }, 401);
  }

  const valid = await verifyPasswordMac(
    pepper,
    userRow.password_salt,
    userRow.password_hash,
    clientKeyBytes
  );
  if (!valid) {
    return apiJson({ error: 'invalid_credentials' }, 401);
  }

  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(auth.user.id),
    env.DB.prepare('DELETE FROM user_snapshots WHERE user_id = ?').bind(auth.user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(auth.user.id),
  ]);

  logJson('info', { event: 'account_deleted', status: 200 });

  return apiJson({ ok: true }, 200, { 'Set-Cookie': buildClearCookie(url) });
}

async function handleSyncPull(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const bodyRes = await readJsonBodyWithCap(request, MAX_AUTH_BODY_BYTES, true);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const auth = await authenticateSession(request, url, env, ctx);
  if (!auth) {
    return apiJson({ error: 'unauthenticated' }, 401);
  }

  const row = await env.DB.prepare(
    'SELECT rev, payload, payload_schema, payload_bytes, updated_at FROM user_snapshots WHERE user_id = ?'
  )
    .bind(auth.user.id)
    .first<SnapshotRow>();

  const rev = row ? row.rev : 0;
  const updatedAt = row ? row.updated_at : auth.updatedAt;
  const payloadSchema = row ? row.payload_schema : 3;

  const rawSinceRev = bodyRes.data.sinceRev;
  if (rawSinceRev !== undefined && rawSinceRev !== null) {
    const sinceRevNum = Number(rawSinceRev);
    if (Number.isInteger(sinceRevNum) && sinceRevNum >= 0 && sinceRevNum === rev) {
      return apiJson(
        { unchanged: true, rev, updatedAt },
        200,
        withSetCookie({}, auth.renewedCookieHeader)
      );
    }
  }

  const payloadBytes = row ? d1BlobToUint8Array(row.payload) : null;
  const payloadBase64 = uint8ToBase64(payloadBytes);

  return apiJson(
    {
      unchanged: false,
      rev,
      payloadBase64,
      payloadSchema,
      updatedAt,
    },
    200,
    withSetCookie({}, auth.renewedCookieHeader)
  );
}

async function handleSyncPush(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const bodyRes = await readJsonBodyWithCap(request, MAX_PUSH_BODY_BYTES, false);
  if (!bodyRes.ok) {
    return apiJson({ error: bodyRes.error }, bodyRes.status);
  }

  const auth = await authenticateSession(request, url, env, ctx);
  if (!auth) {
    return apiJson({ error: 'unauthenticated' }, 401);
  }

  const rawBaseRev = bodyRes.data.baseRev;
  if (typeof rawBaseRev !== 'number' || !Number.isInteger(rawBaseRev) || rawBaseRev < 0) {
    return apiJson({ error: 'invalid_base_rev' }, 400);
  }
  const baseRev = rawBaseRev;

  const nowMs = Date.now();
  const rawMaxHlc = bodyRes.data.maxHlc;
  if (rawMaxHlc !== undefined && rawMaxHlc !== null) {
    const maxHlcNum = Number(rawMaxHlc);
    if (!Number.isFinite(maxHlcNum) || maxHlcNum < 0) {
      return apiJson({ error: 'invalid_hlc' }, 400);
    }
    if (maxHlcNum > nowMs + MAX_FUTURE_HLC_SKEW_MS) {
      logJson('warn', { event: 'sync_push_clock_skew', status: 422 });
      return apiJson(
        { error: 'clock_skew' },
        422,
        withSetCookie({}, auth.renewedCookieHeader)
      );
    }
  }

  const rawSchema = bodyRes.data.payloadSchema;
  let payloadSchema = 3;
  if (rawSchema !== undefined && rawSchema !== null) {
    if (typeof rawSchema !== 'number' || !Number.isInteger(rawSchema) || rawSchema < 1 || rawSchema > 100) {
      return apiJson({ error: 'invalid_payload_schema' }, 400);
    }
    payloadSchema = rawSchema;
  }

  const clientBuild =
    typeof bodyRes.data.clientBuild === 'string'
      ? bodyRes.data.clientBuild.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 64)
      : '';

  const decoded = decodeGzipBase64Payload(bodyRes.data.payloadBase64);
  if (!decoded.ok) {
    return apiJson(
      { error: decoded.error },
      decoded.status,
      withSetCookie({}, auth.renewedCookieHeader)
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  const updateResult = await env.DB.prepare(
    `UPDATE user_snapshots
     SET rev = rev + 1, payload = ?, payload_schema = ?, payload_bytes = ?, client_build = ?, updated_at = ?
     WHERE user_id = ? AND rev = ?`
  )
    .bind(
      decoded.bytes,
      payloadSchema,
      decoded.bytes.byteLength,
      clientBuild,
      nowIso,
      auth.user.id,
      baseRev
    )
    .run();

  const changes = updateResult.meta?.changes ?? 0;
  if (changes === 0) {
    const current = await env.DB.prepare(
      'SELECT rev, payload, payload_schema, payload_bytes, updated_at FROM user_snapshots WHERE user_id = ?'
    )
      .bind(auth.user.id)
      .first<SnapshotRow>();

    const curBytes = current ? d1BlobToUint8Array(current.payload) : null;
    logJson('info', { event: 'sync_push_conflict', status: 409, baseRev, serverRev: current?.rev ?? 0 });

    return apiJson(
      {
        error: 'conflict',
        rev: current?.rev ?? 0,
        payloadBase64: uint8ToBase64(curBytes),
        payloadSchema: current?.payload_schema ?? 3,
        updatedAt: current?.updated_at ?? nowIso,
      },
      409,
      withSetCookie({}, auth.renewedCookieHeader)
    );
  }

  return apiJson(
    {
      ok: true,
      rev: baseRev + 1,
      updatedAt: nowIso,
    },
    200,
    withSetCookie({}, auth.renewedCookieHeader)
  );
}

type WeatherCondition =
  | 'clear'
  | 'partly_cloudy'
  | 'cloudy'
  | 'fog'
  | 'rain'
  | 'snow'
  | 'storm';

type WeatherFallbackReason = 'nogeo' | 'timeout' | 'upstream';

function mapWmoWeatherCode(code: number): WeatherCondition {
  if (code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partly_cloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return 'snow';
  if (code >= 95 && code <= 99) return 'storm';
  return 'partly_cloudy';
}

function parseCoordinate(raw: unknown, min: number, max: number): number | null {
  let num: number;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    num = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

function roundCoordTenth(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

async function handleWeather(
  request: Request,
  _url: URL,
  env: Env
): Promise<Response> {
  const startedAt = Date.now();
  const ip = getClientIp(request);
  const ipLimit = await env.WEATHER_IP_LIMITER.limit({ key: ip });
  if (!ipLimit.success) {
    logJson('warn', {
      event: 'weather',
      status: 429,
      fallback: false,
      reason: 'rate_limited',
      durationMs: Date.now() - startedAt,
    });
    return apiJson({ error: 'rate_limited', retryAfterSec: RATE_LIMIT_RETRY_SEC }, 429, {
      'Retry-After': String(RATE_LIMIT_RETRY_SEC),
    });
  }

  const weatherFallback = (reason: WeatherFallbackReason): Response => {
    logJson('info', {
      event: 'weather',
      status: 200,
      fallback: true,
      reason,
      durationMs: Date.now() - startedAt,
    });
    return apiJson(
      {
        ok: true,
        condition: 'clear',
        tempC: null,
        isDay: null,
        updatedAt: new Date().toISOString(),
        fallback: true,
        reason,
      },
      200
    );
  };

  const configuredUpstream =
    typeof env.WEATHER_UPSTREAM === 'string' ? env.WEATHER_UPSTREAM.trim() : '';
  const isLocalTestStub = LOCAL_STUB_UPSTREAM_RE.test(configuredUpstream);
  const upstreamBase = configuredUpstream || DEFAULT_WEATHER_UPSTREAM;

  const cf = request.cf as { latitude?: unknown; longitude?: unknown } | undefined;
  let rawLat: unknown = cf?.latitude;
  let rawLon: unknown = cf?.longitude;

  // Test-only geo override strictly gated on local 127.0.0.1 stub upstream.
  // In production (WEATHER_UPSTREAM unset), ONLY request.cf.latitude/longitude are ever read.
  if (isLocalTestStub && request.headers.has('X-Test-Geo')) {
    const testGeo = (request.headers.get('X-Test-Geo') ?? '').trim();
    if (!testGeo || testGeo.toLowerCase() === 'none') {
      rawLat = undefined;
      rawLon = undefined;
    } else {
      const parts = testGeo.split(',');
      if (parts.length === 2) {
        rawLat = parts[0];
        rawLon = parts[1];
      } else {
        rawLat = undefined;
        rawLon = undefined;
      }
    }
  }

  const lat = parseCoordinate(rawLat, -90, 90);
  const lon = parseCoordinate(rawLon, -180, 180);
  if (lat === null || lon === null) {
    return weatherFallback('nogeo');
  }

  const rLat = roundCoordTenth(lat);
  const rLon = roundCoordTenth(lon);
  const upstreamUrl = `${upstreamBase}?latitude=${rLat}&longitude=${rLon}&current=temperature_2m,weather_code,is_day`;

  const signal = AbortSignal.timeout(WEATHER_TIMEOUT_MS);
  let parsed: unknown;
  try {
    const res = await fetch(upstreamUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });

    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return weatherFallback('upstream');
    }

    const ct = res.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('application/json')) {
      await res.body?.cancel().catch(() => undefined);
      return weatherFallback('upstream');
    }

    parsed = await res.json();
  } catch (err) {
    const isTimeout =
      signal.aborted ||
      (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'));
    return weatherFallback(isTimeout ? 'timeout' : 'upstream');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return weatherFallback('upstream');
  }
  const current = (parsed as Record<string, unknown>).current;
  if (typeof current !== 'object' || current === null || Array.isArray(current)) {
    return weatherFallback('upstream');
  }

  const curObj = current as Record<string, unknown>;
  const rawTemp = curObj.temperature_2m;
  const rawCode = curObj.weather_code;
  const rawIsDay = curObj.is_day;

  if (
    typeof rawTemp !== 'number' ||
    !Number.isFinite(rawTemp) ||
    rawTemp < -60 ||
    rawTemp > 60
  ) {
    return weatherFallback('upstream');
  }
  if (
    typeof rawCode !== 'number' ||
    !Number.isInteger(rawCode) ||
    rawCode < 0 ||
    rawCode > 99
  ) {
    return weatherFallback('upstream');
  }
  if (rawIsDay !== 0 && rawIsDay !== 1) {
    return weatherFallback('upstream');
  }

  const roundedTemp = Math.round(rawTemp);
  const tempC = Object.is(roundedTemp, -0) ? 0 : roundedTemp;
  const isDay = rawIsDay === 1;
  const condition = mapWmoWeatherCode(rawCode);
  const nowIso = new Date().toISOString();

  logJson('info', {
    event: 'weather',
    status: 200,
    fallback: false,
    reason: null,
    durationMs: Date.now() - startedAt,
  });

  return apiJson(
    {
      ok: true,
      condition,
      tempC,
      isDay,
      updatedAt: nowIso,
      fallback: false,
    },
    200
  );
}

/* --------------------------------------------------------------------------
 * Worker Entrypoint (fetch + scheduled cron)
 * -------------------------------------------------------------------------- */

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // Static assets fallback for all non-/api/* requests
    if (!pathname.startsWith('/api/') && pathname !== '/api') {
      return env.ASSETS.fetch(request);
    }

    const startedAt = Date.now();

    try {
      // Unknown /api/* routes always return JSON 404 (never 404.html)
      if (!API_ROUTES.has(pathname)) {
        return apiJson({ error: 'not_found' }, 404);
      }

      // All /api/* endpoints are strictly POST-only (closes legacy SW GET caching hole)
      if (request.method !== 'POST') {
        return apiJson({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }

      // Strict CSRF check on every /api/* route before any D1/crypto work
      if (!checkCsrf(request, url)) {
        logJson('warn', { event: 'csrf_blocked', route: pathname, status: 403 });
        return apiJson({ error: 'csrf_blocked' }, 403);
      }

      let response: Response;
      switch (pathname) {
        case '/api/auth/register':
          response = await handleRegister(request, url, env);
          break;
        case '/api/auth/login':
          response = await handleLogin(request, url, env);
          break;
        case '/api/auth/logout':
          response = await handleLogout(request, url, env);
          break;
        case '/api/auth/me':
          response = await handleMe(request, url, env, ctx);
          break;
        case '/api/auth/password':
          response = await handlePasswordChange(request, url, env, ctx);
          break;
        case '/api/auth/recover':
          response = await handleRecover(request, url, env);
          break;
        case '/api/account/delete':
          response = await handleAccountDelete(request, url, env, ctx);
          break;
        case '/api/sync/pull':
          response = await handleSyncPull(request, url, env, ctx);
          break;
        case '/api/sync/push':
          response = await handleSyncPush(request, url, env, ctx);
          break;
        case '/api/weather':
          response = await handleWeather(request, url, env);
          break;
        default:
          response = apiJson({ error: 'not_found' }, 404);
      }

      if (pathname !== '/api/weather') {
        logJson('info', {
          event: 'api_request',
          route: pathname,
          status: response.status,
          durationMs: Date.now() - startedAt,
        });
      }

      return response;
    } catch (err) {
      logJson('error', {
        event: 'unhandled_api_error',
        route: pathname,
        durationMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : 'unknown_error',
      });
      return apiJson({ error: 'internal_error' }, 500);
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        const startedAt = Date.now();
        try {
          const result = await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?')
            .bind(startedAt)
            .run();
          logJson('info', {
            event: 'cron_session_prune',
            cron: controller.cron,
            deleted: result.meta?.changes ?? 0,
            durationMs: Date.now() - startedAt,
          });
        } catch (err) {
          logJson('error', {
            event: 'cron_session_prune_failed',
            cron: controller.cron,
            durationMs: Date.now() - startedAt,
            error: err instanceof Error ? err.message : 'unknown_error',
          });
        }
      })()
    );
  },
} satisfies ExportedHandler<Env>;
