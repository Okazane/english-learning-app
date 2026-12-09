#!/usr/bin/env node
/**
 * Real Photo Candidate Fetcher + Vision Judge Contact-Sheet Builder (v4.1)
 *
 * - Reads merged visual plan (`data/visual-plan-part-1.json` .. `data/visual-plan-part-3.json`)
 *   and filters all `tier === "photo"` words.
 * - Queries Openverse API (`q1` -> fallback `q2`) respecting 100 req/min rate limit,
 *   then falls back to Wikimedia Commons bitmap search when < 4 clean landscape candidates found.
 * - Strictly filters out low-res (`width < 480`), bad aspect ratios (`< 1.15` or `> 2.4`),
 *   non-permissive licenses, and junk (`svg`, `gif`, `map`, `flag`, `logo`, `diagram`, `icon`,
 *   `screenshot`, `chart`, `coat_of_arms`, `sign`, `poster`, etc.).
 * - Picks up to 4 diverse candidates (A, B, C, D) per word, caches `340x226` JPEG thumbnails,
 *   and builds labeled 4-col x 8-row Vision Judge Contact Sheets (`scratch/judge-sheets/judge-sheet-001.png`...).
 * - Persists metadata atomically to `data/real-photo-candidates.json`.
 *
 * Usage:
 *   node scripts/curate-real-photos.js
 *   node scripts/curate-real-photos.js --resume --concurrency=3
 *   node scripts/curate-real-photos.js --limit=8 --concurrency=3
 *   node scripts/curate-real-photos.js --sheets-only
 *   node scripts/curate-real-photos.js --test --limit=4
 */
'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SHARDS_PATH = path.join(DATA_DIR, 'ai-vocab-shards.json');
const PLAN_PARTS = [
  path.join(DATA_DIR, 'visual-plan-part-1.json'),
  path.join(DATA_DIR, 'visual-plan-part-2.json'),
  path.join(DATA_DIR, 'visual-plan-part-3.json')
];

const USER_AGENT = 'EnglishLearningApp/4.1 (educational offline PWA; contact: vocab-curator@local)';
const SLOTS = ['A', 'B', 'C', 'D'];
const THUMB_W = 340;
const THUMB_H = 226;
const ROWS_PER_SHEET = 8;

// Strict junk filter in title / filename / URL
const JUNK_PATTERN = /(?:^|[\s/_\-.(\[])(svg|gif|map|maps|flag|flags|logo|logos|diagram|diagrams|icon|icons|screenshot|screen[\s_-]?shot|chart|charts|coat[_\s-]of[_\s-]arms|sign|signs|signage|poster|posters|emblem|favicon|pictogram|flowchart|book[\s_-]?cover|title[\s_-]?page|frontispiece|pdf|djvu|watermark|stamp|banner|brochure|flyer|meme|cartoon|caricature|gravestone|tombstone|mugshot|signature|autograph|receipt|invoice|sheet[\s_-]?music|herbarium|scan[\s_-]?of|commons-logo|wikimedia|wikipedia|engraving|etching|lithograph|woodcut|clipart|infographic|wordcloud|word[\s_-]?cloud)(?:$|[\s/_\-.),\]])/i;
const BAD_EXT_RE = /\.(svg|gif|pdf|djvu|tiff?|bmp|ico)(?:$|[?#])/i;

// ---------------------------------------------------------------------------
// 1. CLI Args
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {
    resume: false,
    limit: Infinity,
    concurrency: 3,
    sheetsOnly: false,
    test: false
  };
  for (const arg of argv) {
    if (arg === '--resume') {
      opts.resume = true;
    } else if (arg === '--sheets-only') {
      opts.sheetsOnly = true;
    } else if (arg === '--test') {
      opts.test = true;
    } else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice(8));
      if (Number.isFinite(n) && n > 0) opts.limit = Math.floor(n);
    } else if (arg.startsWith('--concurrency=')) {
      const c = Number(arg.slice(14));
      if (Number.isFinite(c) && c >= 1) opts.concurrency = Math.min(6, Math.max(1, Math.floor(c)));
    }
  }
  return opts;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJsonBomSafe(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function writeJsonAtomic(filePath, obj) {
  ensureDir(path.dirname(filePath));
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function escapeXml(str) {
  return String(str == null ? '' : str)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapLines(text, maxChars, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = lines[maxLines - 1].slice(0, Math.max(1, maxChars - 1)) + '…';
        return lines;
      }
      cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------
// 2. Load Visual Plan (or --test sample words if visual plans not yet written)
// ---------------------------------------------------------------------------
function loadVocabMetaByVid() {
  const map = new Map();
  if (!fs.existsSync(SHARDS_PATH)) return map;
  const raw = readJsonBomSafe(SHARDS_PATH);
  for (const shard of raw.shards || []) {
    for (const w of shard.words || []) {
      if (w && w.vid) map.set(w.vid, w);
    }
  }
  return map;
}

function buildTestSampleItems(limit) {
  const samples = [
    { vid: 'v_test_01', en: 'leisure activity', pos: 'n phr', vi: 'hoạt động rảnh rỗi', stage: 1, day: 1, tier: 'photo', q1: 'playing chess cafe', q2: 'people reading park' },
    { vid: 'v_test_02', en: 'harvest time', pos: 'n phr', vi: 'mùa thu hoạch', stage: 1, day: 1, tier: 'photo', q1: 'golden wheat harvest farm', q2: 'rice field farmers harvest' },
    { vid: 'v_test_03', en: 'lighthouse', pos: 'n', vi: 'ngọn hải đăng', stage: 2, day: 15, tier: 'photo', q1: 'coastal lighthouse ocean waves', q2: 'white lighthouse rocky coast' },
    { vid: 'v_test_04', en: 'observatory', pos: 'n', vi: 'đài thiên văn', stage: 5, day: 91, tier: 'photo', q1: 'astronomy observatory dome night', q2: 'mountain observatory telescope' },
    { vid: 'v_test_05', en: 'suspension bridge', pos: 'n', vi: 'cầu treo', stage: 5, day: 101, tier: 'photo', q1: 'suspension bridge river sunrise', q2: 'cable bridge cityscape' },
    { vid: 'v_test_06', en: 'botanical garden', pos: 'n', vi: 'vườn bách thảo', stage: 3, day: 31, tier: 'photo', q1: 'botanical garden glasshouse plants', q2: 'greenhouse tropical plants' },
    { vid: 'v_test_07', en: 'violin rehearsal', pos: 'n', vi: 'buổi tập đàn vĩ cầm', stage: 3, day: 41, tier: 'photo', q1: 'symphony orchestra violin rehearsal', q2: 'musician playing violin stage' },
    { vid: 'v_test_08', en: 'coral reef', pos: 'n', vi: 'rạn san hô', stage: 5, day: 131, tier: 'photo', q1: 'colorful coral reef tropical fish', q2: 'underwater coral reef ocean' }
  ];
  const metaMap = loadVocabMetaByVid();
  // Map real VIDs for the first two if present
  for (const s of samples) {
    for (const [vid, meta] of metaMap.entries()) {
      if (meta.en && meta.en.toLowerCase() === s.en.toLowerCase()) {
        s.vid = vid;
        s.day = meta.day;
        s.stage = meta.stage;
        s.vi = meta.vi || s.vi;
        s.pos = meta.pos || s.pos;
        break;
      }
    }
  }
  return samples.slice(0, Number.isFinite(limit) ? limit : 4);
}

function loadPhotoPlanItems(opts) {
  const existingParts = PLAN_PARTS.filter(p => fs.existsSync(p));
  if (opts.test && existingParts.length === 0) {
    console.log('[test mode] No data/visual-plan-part-*.json found yet; using built-in sample photo items.');
    return buildTestSampleItems(opts.limit);
  }
  if (opts.test && existingParts.length > 0) {
    console.log(`[test mode] Reading first ${Number.isFinite(opts.limit) ? opts.limit : 4} photo items from available visual plan part(s).`);
  }
  if (existingParts.length === 0) {
    throw new Error(
      'Missing visual plan files (data/visual-plan-part-1..3.json). Run tier-planner first, or pass --test for a dry-run test.'
    );
  }

  const metaByVid = loadVocabMetaByVid();
  const seen = new Set();
  const photoItems = [];

  for (const partPath of existingParts) {
    const raw = readJsonBomSafe(partPath);
    const list = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw) ? raw : []);
    for (const item of list) {
      if (!item || item.tier !== 'photo' || !item.vid || seen.has(item.vid)) continue;
      seen.add(item.vid);
      const fallbackMeta = metaByVid.get(item.vid) || {};
      const q1 = String(item.q1 || item.en || '').trim();
      const q2 = String(item.q2 || '').trim();
      photoItems.push({
        vid: item.vid,
        en: String(item.en || fallbackMeta.en || '').trim(),
        pos: String(item.pos || fallbackMeta.pos || '').trim(),
        vi: String(item.vi || fallbackMeta.vi || '').trim(),
        stage: Number(item.stage || fallbackMeta.stage || 1),
        day: Number(item.day || fallbackMeta.day || 1),
        cefr: String(item.cefr || fallbackMeta.cefr || '').trim(),
        q1,
        q2
      });
    }
  }

  return photoItems;
}

// ---------------------------------------------------------------------------
// 3. Polite Rate-Limited Fetch + Openverse 100 req/min Limiter
// ---------------------------------------------------------------------------
const sleep = ms => new Promise(r => setTimeout(r, ms));

class SlidingWindowRateLimiter {
  constructor(maxPerMinute, minSpacingMs) {
    this.maxPerMinute = maxPerMinute;
    this.minSpacingMs = minSpacingMs;
    this.timestamps = [];
    this.lastAt = 0;
    this.queue = Promise.resolve();
  }

  acquire() {
    const run = async () => {
      while (true) {
        const now = Date.now();
        this.timestamps = this.timestamps.filter(t => now - t < 60000);
        let waitMs = 0;
        if (this.timestamps.length >= this.maxPerMinute) {
          waitMs = Math.max(waitMs, 60050 - (now - this.timestamps[0]));
        }
        const sinceLast = now - this.lastAt;
        if (sinceLast < this.minSpacingMs) {
          waitMs = Math.max(waitMs, this.minSpacingMs - sinceLast);
        }
        if (waitMs <= 0) {
          const ts = Date.now();
          this.lastAt = ts;
          this.timestamps.push(ts);
          return;
        }
        await sleep(waitMs);
      }
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }
}

// Keep safely below Openverse's 100 req/min burst cap (80 req/min, >= 700ms spacing)
const openverseLimiter = new SlidingWindowRateLimiter(80, 700);
const wikimediaLimiter = new SlidingWindowRateLimiter(120, 220);
let openverseBlockedUntil = 0;

async function fetchWithRetry(url, headers = {}, maxAttempts = 3, timeoutMs = 15000) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, ...headers },
        signal: ctrl.signal
      });
      clearTimeout(timer);

      if (res.status === 429 || res.status === 503 || res.status === 502) {
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        if (res.status === 429 && retryAfter > 30) {
          return res; // Let caller handle long cooldown gracefully
        }
        const waitMs = retryAfter > 0
          ? Math.min(retryAfter * 1000, 15000)
          : Math.min(1200 * Math.pow(2, attempt - 1) + Math.random() * 350, 12000);
        if (attempt < maxAttempts) {
          await sleep(waitMs);
          continue;
        }
        return res;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < maxAttempts) {
        await sleep(650 * attempt + Math.random() * 250);
      }
    }
  }
  throw lastErr || new Error('Fetch failed');
}

// ---------------------------------------------------------------------------
// 4. License Normalization, Cleaning & Candidate Filtering / Scoring
// ---------------------------------------------------------------------------
function normalizeLicense(raw, version) {
  if (!raw) return null;
  const s = String(raw).replace(/<[^>]*>/g, '').trim();
  const up = s.toUpperCase();
  if (/(NC|ND|NON-COMMERCIAL|NO DERIV|FAIR USE|COPYRIGHTED|ALL RIGHTS RESERVED|RESTRICTED|PROPRIETARY)/.test(up)) {
    return null;
  }
  if (/^(CC0|CC-ZERO)$/.test(up) || up.startsWith('CC0')) return 'CC0 1.0';
  if (/^(PDM|PUBLIC DOMAIN|PD\b|PD-)/.test(up)) return 'Public Domain';
  const verSuffix = version ? ' ' + String(version).trim() : '';
  const ccBySa = up.match(/CC[\s-]BY[\s-]SA[\s-]?(\d\.\d)?/);
  if (ccBySa) return 'CC BY-SA' + (ccBySa[1] ? ' ' + ccBySa[1] : verSuffix);
  const ccBy = up.match(/CC[\s-]BY[\s-]?(\d\.\d)?/);
  if (ccBy) return 'CC BY' + (ccBy[1] ? ' ' + ccBy[1] : verSuffix);
  if (up === 'BY-SA') return 'CC BY-SA' + verSuffix;
  if (up === 'BY') return 'CC BY' + verSuffix;
  return null;
}

function cleanAuthor(raw, fallback) {
  if (!raw) return fallback;
  let s = String(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  const half = Math.floor(s.length / 2);
  if (half > 3 && s.slice(0, half).trim().toLowerCase() === s.slice(half).trim().toLowerCase()) {
    s = s.slice(0, half).trim();
  }
  if (!s || /^unknown(\s+(author|photographer|artist))?$/i.test(s)) return fallback;
  return s.length > 60 ? s.slice(0, 57).trim() + '…' : s;
}

function isCleanPhotoCandidate(cand) {
  const w = Number(cand.width) || 0;
  const h = Number(cand.height) || 0;
  if (w < 480 || h < 200) return false;
  const ratio = w / h;
  if (ratio < 1.15 || ratio > 2.4) return false;

  const text = `${cand.title || ''} ${cand.filename || ''} ${cand.downloadUrl || ''}`;
  if (BAD_EXT_RE.test(cand.filename || '') || BAD_EXT_RE.test(cand.downloadUrl || '')) return false;
  if (JUNK_PATTERN.test(text)) return false;

  return true;
}

function scoreCandidate(cand, query) {
  if (!isCleanPhotoCandidate(cand)) return -1;
  const ratio = cand.width / cand.height;
  let score = 50;
  // Closest to 3:2 (1.5)
  score += Math.max(0, 28 - Math.abs(ratio - 1.5) * 30);
  if (cand.mime === 'image/jpeg') score += 18;
  else if (cand.mime === 'image/webp') score += 12;
  else if (cand.mime === 'image/png') score -= 10;

  if (cand.width >= 1200 && cand.height >= 750) score += 14;
  else if (cand.width >= 800) score += 8;

  if (cand.source === 'Openverse') score += 6;
  if (cand.license === 'CC0 1.0' || /4\.0|3\.0|2\.0/.test(cand.license || '')) score += 6;

  const lowerTitle = String(cand.title || '').toLowerCase();
  const qWords = String(query || '').toLowerCase().split(/\s+/).filter(w => w.length >= 4);
  for (const qw of qWords) {
    if (lowerTitle.includes(qw)) score += 5;
  }
  return score;
}

// ---------------------------------------------------------------------------
// 5. Openverse API (primary) + Wikimedia Commons Bitmap Search (fallback)
// ---------------------------------------------------------------------------
async function searchOpenverse(query) {
  if (!query || Date.now() < openverseBlockedUntil) return [];
  await openverseLimiter.acquire();

  const url =
    'https://api.openverse.org/v1/images/?q=' + encodeURIComponent(query) +
    '&page_size=12&aspect_ratio=wide&extension=jpg&license=cc0,pdm,by,by-sa&mature=false';

  const headers = { Accept: 'application/json' };
  if (process.env.OPENVERSE_ACCESS_TOKEN) {
    headers.Authorization = 'Bearer ' + process.env.OPENVERSE_ACCESS_TOKEN.trim();
  }

  let res;
  try {
    res = await fetchWithRetry(url, headers, 2, 14000);
  } catch {
    return [];
  }
  if (!res) return [];
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after')) || 90;
    const coolSec = Math.min(Math.max(retryAfter, 60), 300);
    openverseBlockedUntil = Date.now() + coolSec * 1000;
    console.warn(`[openverse] 429 rate-limited; cooling down ${coolSec}s and falling back to Wikimedia Commons.`);
    return [];
  }
  if (!res.ok) return [];

  let data;
  try {
    data = await res.json();
  } catch {
    return [];
  }

  const out = [];
  for (const r of data.results || []) {
    const lic = normalizeLicense(r.license, r.license_version);
    if (!lic) continue;
    if (r.category && r.category !== 'photograph' && r.category !== 'unknown') continue;
    const ext = String(r.filetype || 'jpg').toLowerCase();
    if (!['jpg', 'jpeg', 'webp', 'png'].includes(ext)) continue;

    const downloadUrl = r.url || r.thumbnail || '';
    const thumbUrl = r.thumbnail || r.url || '';
    if (!downloadUrl || !thumbUrl) continue;

    let host = 'openverse';
    try { host = new URL(downloadUrl).hostname; } catch {}

    const cand = {
      id: `ov:${r.id}`,
      source: 'Openverse',
      provider: String(r.provider || r.source || host),
      title: String(r.title || query).trim(),
      filename: String(r.url || ''),
      author: cleanAuthor(r.creator, 'Openverse contributor'),
      license: lic,
      sourceUrl: r.foreign_landing_url || r.detail_url || 'https://openverse.org/',
      downloadUrl,
      thumbUrl,
      fallbackUrl: r.thumbnail && r.thumbnail !== downloadUrl ? r.thumbnail : null,
      width: Number(r.width) || 0,
      height: Number(r.height) || 0,
      mime: ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg'),
      queryUsed: query
    };

    const score = scoreCandidate(cand, query);
    if (score > 0) out.push({ ...cand, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

async function searchWikimedia(query) {
  if (!query) return [];
  await wikimediaLimiter.acquire();

  const gsr = `${query} filetype:bitmap`;
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json' +
    '&generator=search&gsrnamespace=6&gsrlimit=16' +
    '&gsrsearch=' + encodeURIComponent(gsr) +
    '&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=640';

  let res;
  try {
    res = await fetchWithRetry(url, { Accept: 'application/json' }, 3, 15000);
  } catch {
    return [];
  }
  if (!res || !res.ok) return [];

  let data;
  try {
    data = await res.json();
  } catch {
    return [];
  }

  const pages = Object.values((data.query && data.query.pages) || {});
  const out = [];

  for (const page of pages) {
    const ii = page.imageinfo && page.imageinfo[0];
    if (!ii) continue;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(ii.mime)) continue;

    const ext = ii.extmetadata || {};
    const licRaw = (ext.LicenseShortName && ext.LicenseShortName.value) || (ext.License && ext.License.value) || '';
    const license = normalizeLicense(licRaw);
    if (!license) continue;

    const thumbUrl = ii.thumburl || ii.url || '';
    const downloadUrl = (ii.size || 0) <= 10_000_000 && ii.url ? ii.url : thumbUrl;
    if (!downloadUrl || !thumbUrl) continue;

    const cleanTitle = String(page.title || '').replace(/^File:/i, '');
    const objName = (ext.ObjectName && ext.ObjectName.value) ? String(ext.ObjectName.value).replace(/<[^>]*>/g, '') : '';

    const cand = {
      id: `wm:${page.pageid || cleanTitle}`,
      source: 'Wikimedia Commons',
      provider: 'wikimedia',
      title: (objName || cleanTitle).trim(),
      filename: cleanTitle,
      author: cleanAuthor(ext.Artist && ext.Artist.value, 'Wikimedia Commons contributor'),
      license,
      sourceUrl: ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title || '')}`,
      downloadUrl,
      thumbUrl,
      fallbackUrl: ii.thumburl && ii.thumburl !== downloadUrl ? ii.thumburl : null,
      width: Number(ii.width) || 0,
      height: Number(ii.height) || 0,
      mime: ii.mime,
      queryUsed: query
    };

    const score = scoreCandidate(cand, query);
    if (score > 0) out.push({ ...cand, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// 6. Diverse Top-4 Selection & Cached 340x226 Thumbnail Downloader
// ---------------------------------------------------------------------------
function deduplicateAndRank(pool) {
  const byId = new Map();
  const byUrl = new Set();
  for (const c of pool) {
    const urlKey = String(c.downloadUrl || c.thumbUrl || '').split('?')[0].toLowerCase();
    if (!c.id || byId.has(c.id) || (urlKey && byUrl.has(urlKey))) continue;
    byId.set(c.id, c);
    if (urlKey) byUrl.add(urlKey);
  }
  const ranked = [...byId.values()].sort((a, b) => b.score - a.score);

  // Order for diversity: distinct authors first, then remaining ranked items as backups
  const primary = [];
  const secondary = [];
  const seenAuthors = new Set();
  for (const c of ranked) {
    const authKey = `${c.source}:${String(c.author || '').toLowerCase()}`;
    if (!seenAuthors.has(authKey)) {
      seenAuthors.add(authKey);
      primary.push(c);
    } else {
      secondary.push(c);
    }
  }
  return primary.concat(secondary);
}

async function downloadThumbToCache(cand, destPath) {
  if (fs.existsSync(destPath)) {
    try {
      const meta = await sharp(destPath).metadata();
      if (meta && meta.width === THUMB_W && meta.height === THUMB_H) {
        return true;
      }
    } catch {
      // Re-download invalid cache file
    }
  }

  const urls = [cand.thumbUrl, cand.downloadUrl, cand.fallbackUrl].filter(Boolean);
  const tried = new Set();

  for (const dlUrl of urls) {
    if (tried.has(dlUrl)) continue;
    tried.add(dlUrl);
    try {
      const res = await fetchWithRetry(dlUrl, { Accept: 'image/jpeg,image/webp,image/png,*/*;q=0.8' }, 2, 16000);
      if (!res || !res.ok) continue;
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (ctype && !ctype.startsWith('image/') && !ctype.includes('octet-stream')) continue;

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1500 || buf.length > 20_000_000) continue;

      const meta = await sharp(buf).metadata();
      if (!meta || !meta.width || !meta.height || meta.width < 160 || meta.height < 110) continue;

      const thumbBuf = await sharp(buf)
        .rotate()
        .resize(THUMB_W, THUMB_H, { fit: 'cover', position: 'attention' })
        .jpeg({ quality: 82 })
        .toBuffer();

      ensureDir(path.dirname(destPath));
      const tmp = destPath + '.tmp';
      fs.writeFileSync(tmp, thumbBuf);
      fs.renameSync(tmp, destPath);
      return true;
    } catch {
      // Try next URL
    }
  }
  return false;
}

async function curateWordCandidates(item, thumbDir) {
  const pool = [];

  // 1. Openverse primary query q1
  if (item.q1) {
    const ov1 = await searchOpenverse(item.q1);
    pool.push(...ov1);
  }

  // 2. Openverse backup query q2 if < 4 clean candidates
  if (deduplicateAndRank(pool).length < 4 && item.q2 && item.q2.toLowerCase() !== item.q1.toLowerCase()) {
    const ov2 = await searchOpenverse(item.q2);
    pool.push(...ov2);
  }

  // 3. Wikimedia Commons bitmap fallback if still < 4 clean candidates
  if (deduplicateAndRank(pool).length < 4 && item.q1) {
    const wm1 = await searchWikimedia(item.q1);
    pool.push(...wm1);
  }
  if (deduplicateAndRank(pool).length < 4 && item.q2 && item.q2.toLowerCase() !== item.q1.toLowerCase()) {
    const wm2 = await searchWikimedia(item.q2);
    pool.push(...wm2);
  }

  const ordered = deduplicateAndRank(pool);
  const picked = {};
  let slotIdx = 0;

  for (const cand of ordered) {
    if (slotIdx >= SLOTS.length) break;
    const slot = SLOTS[slotIdx];
    const thumbFile = `${item.vid}-${slot}.jpg`;
    const thumbAbs = path.join(thumbDir, thumbFile);
    const ok = await downloadThumbToCache(cand, thumbAbs);
    if (!ok) continue;

    picked[slot] = {
      slot,
      id: cand.id,
      source: cand.source,
      provider: cand.provider,
      title: cand.title,
      author: cand.author,
      license: cand.license,
      sourceUrl: cand.sourceUrl,
      downloadUrl: cand.downloadUrl,
      thumbUrl: cand.thumbUrl,
      fallbackUrl: cand.fallbackUrl,
      thumbPath: path.relative(ROOT, thumbAbs).replace(/\\/g, '/'),
      width: cand.width,
      height: cand.height,
      queryUsed: cand.queryUsed
    };
    slotIdx++;
  }

  return {
    vid: item.vid,
    en: item.en,
    pos: item.pos,
    vi: item.vi,
    stage: item.stage,
    day: item.day,
    cefr: item.cefr || '',
    q1: item.q1,
    q2: item.q2,
    candidateCount: Object.keys(picked).length,
    candidates: picked,
    updatedAt: new Date().toISOString()
  };
}

// ---------------------------------------------------------------------------
// 7. 4-col x 8-row Labeled Vision Judge Contact-Sheet Builder
// ---------------------------------------------------------------------------
function buildSheetOverlaySvg(sheetNum, rows, totalItems, startIndex, width, height) {
  const headerH = 44;
  const padX = 16;
  const infoW = 260;
  const colGap = 12;
  const rowStride = 240;
  const startY = headerH + 10;
  const endIndex = startIndex + rows.length;

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);

  // Header bar
  parts.push(`<rect x="0" y="0" width="${width}" height="${headerH}" fill="#0F172A"/>`);
  parts.push(
    `<text x="${padX}" y="28" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700" fill="#F8FAFC">` +
    escapeXml(`JUDGE SHEET ${String(sheetNum).padStart(3, '0')}   |   Items ${startIndex + 1}-${endIndex} of ${totalItems}   |   Verdict: A / B / C / D / AI`) +
    `</text>`
  );

  for (let r = 0; r < rows.length; r++) {
    const rec = rows[r];
    const y = startY + r * rowStride;
    const globalIdx = startIndex + r + 1;

    // Left info strip card
    parts.push(`<rect x="${padX}" y="${y}" width="${infoW}" height="${THUMB_H}" rx="8" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5"/>`);
    parts.push(`<rect x="${padX}" y="${y}" width="${infoW}" height="32" rx="8" fill="#EFF6FF"/>`);
    parts.push(`<rect x="${padX}" y="${y + 24}" width="${infoW}" height="8" fill="#EFF6FF"/>`);
    parts.push(
      `<text x="${padX + 12}" y="${y + 21}" font-family="Consolas, Segoe UI, sans-serif" font-size="13.5" font-weight="700" fill="#1D4ED8">` +
      escapeXml(`#${globalIdx}  ${rec.vid}`) +
      `</text>`
    );
    parts.push(
      `<text x="${padX + infoW - 10}" y="${y + 21}" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="12" font-weight="600" fill="#475569">` +
      escapeXml(`D${rec.day} · S${rec.stage}`) +
      `</text>`
    );

    const headLines = wrapLines(rec.pos ? `${rec.en} (${rec.pos})` : rec.en, 23, 2);
    let textY = y + 58;
    for (const hl of headLines) {
      parts.push(
        `<text x="${padX + 12}" y="${textY}" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#0F172A">` +
        escapeXml(hl) +
        `</text>`
      );
      textY += 22;
    }

    const viLines = wrapLines(rec.vi || '', 28, 3);
    textY += 6;
    for (const vl of viLines) {
      parts.push(
        `<text x="${padX + 12}" y="${textY}" font-family="Segoe UI, Arial, sans-serif" font-size="13.5" font-weight="500" fill="#334155">` +
        escapeXml(vl) +
        `</text>`
      );
      textY += 18;
    }

    const qText = wrapLines(`q1: ${rec.q1 || ''}`, 33, 2);
    let qY = y + THUMB_H - 28;
    for (const ql of qText) {
      parts.push(
        `<text x="${padX + 12}" y="${qY}" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" fill="#64748B">` +
        escapeXml(ql) +
        `</text>`
      );
      qY += 14;
    }

    // Slot borders & A/B/C/D badges over photos (or missing placeholder)
    for (let c = 0; c < SLOTS.length; c++) {
      const slot = SLOTS[c];
      const x = padX + infoW + colGap + c * (THUMB_W + colGap);
      const hasCand = !!(rec.candidates && rec.candidates[slot]);

      if (!hasCand) {
        parts.push(`<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" rx="6" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="1.5" stroke-dasharray="6 4"/>`);
        parts.push(
          `<text x="${x + THUMB_W / 2}" y="${y + THUMB_H / 2 + 5}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="600" fill="#94A3B8">` +
          escapeXml(`Slot ${slot} - No Candidate`) +
          `</text>`
        );
      } else {
        parts.push(`<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" fill="none" stroke="#CBD5E1" stroke-width="1.5"/>`);
      }

      // Crisp high-contrast slot letter badge (A, B, C, D)
      parts.push(`<rect x="${x + 8}" y="${y + 8}" width="36" height="34" rx="6" fill="#0F172A" stroke="#FFFFFF" stroke-width="2"/>`);
      parts.push(
        `<text x="${x + 26}" y="${y + 32}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="700" fill="#FFFFFF">${slot}</text>`
      );
    }
  }

  parts.push('</svg>');
  return Buffer.from(parts.join(''), 'utf8');
}

async function buildContactSheets(orderedRecords, sheetsDir) {
  ensureDir(sheetsDir);
  const padX = 16;
  const infoW = 260;
  const colGap = 12;
  const headerH = 44;
  const rowStride = 240;
  const startY = headerH + 10;
  const sheetW = padX + infoW + colGap + SLOTS.length * (THUMB_W + colGap) + 4;

  const manifestSheets = [];

  for (let offset = 0; offset < orderedRecords.length; offset += ROWS_PER_SHEET) {
    const chunk = orderedRecords.slice(offset, offset + ROWS_PER_SHEET);
    const sheetNum = Math.floor(offset / ROWS_PER_SHEET) + 1;
    const sheetName = `judge-sheet-${String(sheetNum).padStart(3, '0')}.png`;
    const sheetPath = path.join(sheetsDir, sheetName);
    const sheetH = startY + chunk.length * rowStride + 6;

    const composites = [];

    // 1. Place photo thumbnails first
    for (let r = 0; r < chunk.length; r++) {
      const rec = chunk[r];
      const y = startY + r * rowStride;
      for (let c = 0; c < SLOTS.length; c++) {
        const slot = SLOTS[c];
        const cand = rec.candidates && rec.candidates[slot];
        if (!cand || !cand.thumbPath) continue;
        const absThumb = path.join(ROOT, cand.thumbPath);
        if (!fs.existsSync(absThumb)) continue;
        const x = padX + infoW + colGap + c * (THUMB_W + colGap);
        composites.push({ input: absThumb, left: x, top: y });
      }
    }

    // 2. Composite crisp SVG labels, info strip, and A/B/C/D badges on top
    const overlaySvg = buildSheetOverlaySvg(sheetNum, chunk, orderedRecords.length, offset, sheetW, sheetH);
    composites.push({ input: overlaySvg, left: 0, top: 0 });

    const tmpPath = sheetPath + '.tmp';
    await sharp({
      create: {
        width: sheetW,
        height: sheetH,
        channels: 4,
        background: { r: 250, g: 251, b: 252, alpha: 1 }
      }
    })
      .composite(composites)
      .png({ compressionLevel: 6 })
      .toFile(tmpPath);

    fs.renameSync(tmpPath, sheetPath);
    manifestSheets.push({
      sheet: sheetName,
      path: path.relative(ROOT, sheetPath).replace(/\\/g, '/'),
      count: chunk.length,
      vids: chunk.map(r => r.vid)
    });
  }

  return manifestSheets;
}

// ---------------------------------------------------------------------------
// 8. Main Pipeline Runner
// ---------------------------------------------------------------------------
function computeStats(itemsMap, totalPlan, sheets) {
  const vals = Object.values(itemsMap);
  let with4 = 0;
  let with1to3 = 0;
  let with0 = 0;
  for (const v of vals) {
    const n = Object.keys(v.candidates || {}).length;
    if (n >= 4) with4++;
    else if (n >= 1) with1to3++;
    else with0++;
  }
  return {
    totalPlanPhotoWords: totalPlan,
    processed: vals.length,
    with4,
    with1to3,
    with0,
    sheetsBuilt: sheets.length
  };
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const outCandidatesPath = opts.test
    ? path.join(ROOT, 'scratch', 'test-curate', 'real-photo-candidates.json')
    : path.join(DATA_DIR, 'real-photo-candidates.json');
  const thumbDir = opts.test
    ? path.join(ROOT, 'scratch', 'test-curate', 'candidate-thumbs')
    : path.join(ROOT, 'scratch', 'candidate-thumbs');
  const sheetsDir = opts.test
    ? path.join(ROOT, 'scratch', 'test-curate', 'judge-sheets')
    : path.join(ROOT, 'scratch', 'judge-sheets');

  ensureDir(thumbDir);
  ensureDir(sheetsDir);

  let existing = { version: 1, items: {}, sheets: [] };
  if (fs.existsSync(outCandidatesPath)) {
    try {
      existing = readJsonBomSafe(outCandidatesPath);
      if (!existing.items || typeof existing.items !== 'object') existing.items = {};
    } catch {
      existing = { version: 1, items: {}, sheets: [] };
    }
  }

  const allPhotoItems = loadPhotoPlanItems(opts);
  const targetItems = allPhotoItems.slice(0, opts.limit);

  if (!opts.sheetsOnly) {
    const queue = targetItems.filter(item => {
      if (!opts.resume) return true;
      const prev = existing.items[item.vid];
      return !(prev && prev.candidates && Object.keys(prev.candidates).length > 0);
    });

    console.log(
      `[curate-real-photos] Plan photo words: ${allPhotoItems.length} | Target: ${targetItems.length} | To fetch: ${queue.length} | Concurrency: ${opts.concurrency}${opts.test ? ' (TEST MODE)' : ''}`
    );

    let completed = 0;
    let cursor = 0;

    async function worker() {
      while (true) {
        const idx = cursor++;
        if (idx >= queue.length) return;
        const item = queue[idx];
        const rec = await curateWordCandidates(item, thumbDir);
        existing.items[item.vid] = rec;
        completed++;

        const sources = Object.values(rec.candidates).map(c => `${c.slot}:${c.source === 'Openverse' ? 'OV' : 'WM'}`).join(' ');
        console.log(`  [${completed}/${queue.length}] ${item.vid} "${item.en}" -> ${rec.candidateCount}/4 (${sources || 'none'})`);

        if (completed % 10 === 0) {
          writeJsonAtomic(outCandidatesPath, {
            version: 1,
            updatedAt: new Date().toISOString(),
            stats: computeStats(existing.items, allPhotoItems.length, existing.sheets || []),
            sheets: existing.sheets || [],
            items: existing.items
          });
        }
      }
    }

    const workers = [];
    for (let i = 0; i < Math.min(opts.concurrency, Math.max(1, queue.length)); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);
  }

  // Build ordered records for contact sheets
  const orderedForSheets = [];
  for (const item of targetItems) {
    if (existing.items[item.vid]) orderedForSheets.push(existing.items[item.vid]);
  }
  if (!orderedForSheets.length) {
    orderedForSheets.push(...Object.values(existing.items));
  }

  const sheets = await buildContactSheets(orderedForSheets, sheetsDir);
  const stats = computeStats(existing.items, allPhotoItems.length, sheets);

  writeJsonAtomic(outCandidatesPath, {
    version: 1,
    updatedAt: new Date().toISOString(),
    stats,
    sheets,
    items: existing.items
  });

  console.log(`[curate-real-photos] Done! Stats: ${JSON.stringify(stats)}`);
  console.log(`[curate-real-photos] Candidates JSON: ${path.relative(ROOT, outCandidatesPath)}`);
  console.log(`[curate-real-photos] Contact sheets (${sheets.length}): ${path.relative(ROOT, sheetsDir)}`);
}

run().catch(err => {
  console.error('[curate-real-photos] Fatal:', err);
  process.exit(1);
});
