#!/usr/bin/env node
/**
 * Approved Real Photo Downloader & AI Queue Builder (v4.1)
 *
 * - Reads `data/vision-verdicts.json` mapping `{ [vid]: "A"|"B"|"C"|"D"|"AI" }`
 *   (or `{ verdicts: { [vid]: ... } }`).
 * - Reads candidate metadata from `data/real-photo-candidates.json` and the merged
 *   3-tier visual plan (`data/visual-plan-part-1..3.json`).
 * - Downloads each Vision-approved photo (A/B/C/D), auto-orients, strips ALL EXIF/metadata,
 *   encodes exact `480x320` WebP to `media/vocab/<vid>.webp`.
 * - Writes `data/real-photo-manifest.json` (approved real photos metadata) AND
 *   `data/ai-photo-queue.json` (ALL initial `tier: "ai_photo"` words PLUS every
 *   Vision-rejected `"AI"` word and any photo word lacking a valid download).
 *
 * Usage:
 *   node scripts/download-approved-photos.js
 *   node scripts/download-approved-photos.js --resume --concurrency=4
 *   node scripts/download-approved-photos.js --verdicts=data/vision-verdicts.json --dry-run
 */
'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const MEDIA_DIR = path.join(ROOT, 'media', 'vocab');
const SHARDS_PATH = path.join(DATA_DIR, 'ai-vocab-shards.json');
const CANDIDATES_PATH = path.join(DATA_DIR, 'real-photo-candidates.json');
const DEFAULT_VERDICTS_PATH = path.join(DATA_DIR, 'vision-verdicts.json');
const REAL_MANIFEST_PATH = path.join(DATA_DIR, 'real-photo-manifest.json');
const AI_QUEUE_PATH = path.join(DATA_DIR, 'ai-photo-queue.json');
const PLAN_PARTS = [
  path.join(DATA_DIR, 'visual-plan-part-1.json'),
  path.join(DATA_DIR, 'visual-plan-part-2.json'),
  path.join(DATA_DIR, 'visual-plan-part-3.json')
];

const USER_AGENT = 'EnglishLearningApp/4.1 (educational offline PWA; contact: vocab-downloader@local)';
const TARGET_W = 480;
const TARGET_H = 320;
const MAX_TARGET_BYTES = 24000;
const MIN_VALID_BYTES = 1000;
const VALID_SLOTS = new Set(['A', 'B', 'C', 'D']);

function parseArgs(argv) {
  const opts = {
    resume: false,
    dryRun: false,
    concurrency: 4,
    limit: Infinity,
    verdictsPath: DEFAULT_VERDICTS_PATH,
    candidatesPath: CANDIDATES_PATH
  };
  for (const arg of argv) {
    if (arg === '--resume') opts.resume = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg.startsWith('--concurrency=')) {
      const c = Number(arg.slice(14));
      if (Number.isFinite(c) && c >= 1) opts.concurrency = Math.min(8, Math.max(1, Math.floor(c)));
    } else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice(8));
      if (Number.isFinite(n) && n > 0) opts.limit = Math.floor(n);
    } else if (arg.startsWith('--verdicts=')) {
      opts.verdictsPath = path.resolve(ROOT, arg.slice(11));
    } else if (arg.startsWith('--candidates=')) {
      opts.candidatesPath = path.resolve(ROOT, arg.slice(13));
    }
  }
  return opts;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJsonAtomic(filePath, obj) {
  ensureDir(path.dirname(filePath));
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchWithRetry(url, maxAttempts = 3, timeoutMs = 18000) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'image/webp,image/jpeg,image/png,*/*;q=0.8'
        },
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (res.status === 429 || res.status === 502 || res.status === 503) {
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        const waitMs = retryAfter > 0
          ? Math.min(retryAfter * 1000, 12000)
          : Math.min(1200 * Math.pow(2, attempt - 1), 10000);
        if (attempt < maxAttempts) {
          await sleep(waitMs);
          continue;
        }
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < maxAttempts) await sleep(700 * attempt);
    }
  }
  throw lastErr || new Error('Download failed');
}

function isValidWebpBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= MIN_VALID_BYTES &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  );
}

async function isValidTargetWebpFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const buf = fs.readFileSync(filePath);
    if (!isValidWebpBuffer(buf)) return false;
    const meta = await sharp(buf).metadata();
    return meta && meta.width === TARGET_W && meta.height === TARGET_H;
  } catch {
    return false;
  }
}

async function encodeExactWebp(rawBuf, destPath) {
  const meta = await sharp(rawBuf).metadata();
  if (!meta || !meta.width || !meta.height) return 0;
  if (meta.width < 240 || meta.height < 160) return 0;

  // Omit .withMetadata() so sharp strictly strips ALL EXIF/IPTC/XMP metadata
  const makePipe = () =>
    sharp(rawBuf)
      .rotate()
      .resize(TARGET_W, TARGET_H, { fit: 'cover', position: 'attention' });

  let outBuf = await makePipe().webp({ quality: 78, effort: 5 }).toBuffer();
  if (outBuf.length > MAX_TARGET_BYTES) {
    outBuf = await makePipe().webp({ quality: 64, effort: 5, smartSubsample: true }).toBuffer();
    if (outBuf.length > 32000) {
      outBuf = await makePipe().webp({ quality: 54, effort: 5, smartSubsample: true }).toBuffer();
    }
  }
  if (!isValidWebpBuffer(outBuf)) return 0;

  const outMeta = await sharp(outBuf).metadata();
  if (!outMeta || outMeta.width !== TARGET_W || outMeta.height !== TARGET_H) return 0;

  ensureDir(path.dirname(destPath));
  const tmp = destPath + '.tmp';
  fs.writeFileSync(tmp, outBuf);
  fs.renameSync(tmp, destPath);
  return outBuf.length;
}

async function downloadApprovedCandidate(cand, destPath) {
  const urls = [cand.downloadUrl, cand.fallbackUrl, cand.thumbUrl].filter(Boolean);
  const tried = new Set();
  for (const dlUrl of urls) {
    if (tried.has(dlUrl)) continue;
    tried.add(dlUrl);
    try {
      const res = await fetchWithRetry(dlUrl, 3, 18000);
      if (!res || !res.ok) continue;
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (ctype && !ctype.startsWith('image/') && !ctype.includes('octet-stream')) continue;
      const rawBuf = Buffer.from(await res.arrayBuffer());
      if (rawBuf.length < 2000 || rawBuf.length > 25_000_000) continue;
      const bytes = await encodeExactWebp(rawBuf, destPath);
      if (bytes > 0) return bytes;
    } catch {
      // Try next URL
    }
  }
  return 0;
}

function loadVocabShardsMap() {
  const map = new Map();
  if (!fs.existsSync(SHARDS_PATH)) return map;
  const raw = readJsonBomSafe(SHARDS_PATH);
  for (const s of raw.shards || []) {
    for (const w of s.words || []) {
      if (w && w.vid) map.set(w.vid, w);
    }
  }
  return map;
}

function loadFallbackAiPromptsMap() {
  const map = new Map();
  for (let s = 1; s <= 6; s++) {
    const p = path.join(DATA_DIR, `ai-photo-prompts-shard-${s}.json`);
    if (!fs.existsSync(p)) continue;
    try {
      const raw = readJsonBomSafe(p);
      for (const b of raw.batches || []) {
        for (const panel of b.panels || []) {
          if (panel && panel.vid && panel.scene) {
            map.set(panel.vid, panel.scene);
          }
        }
      }
    } catch {}
  }
  return map;
}

function loadMergedVisualPlan() {
  const items = [];
  const byVid = new Map();
  for (const p of PLAN_PARTS) {
    if (!fs.existsSync(p)) continue;
    const raw = readJsonBomSafe(p);
    const list = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw) ? raw : []);
    for (const item of list) {
      if (item && item.vid && !byVid.has(item.vid)) {
        byVid.set(item.vid, item);
        items.push(item);
      }
    }
  }
  return { items, byVid };
}

function readJsonBomSafe(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function loadVerdicts(verdictsPath) {
  if (!fs.existsSync(verdictsPath)) {
    throw new Error(`Missing verdicts file: ${path.relative(ROOT, verdictsPath)}`);
  }
  const raw = readJsonBomSafe(verdictsPath);
  const mapObj = (raw && raw.verdicts && typeof raw.verdicts === 'object') ? raw.verdicts : raw;
  const verdicts = new Map();
  for (const [vid, val] of Object.entries(mapObj || {})) {
    if (typeof val !== 'string') continue;
    const norm = val.trim().toUpperCase();
    if (VALID_SLOTS.has(norm) || norm === 'AI') {
      verdicts.set(vid, norm);
    }
  }
  return verdicts;
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const verdicts = loadVerdicts(opts.verdictsPath);
  const shardMetaByVid = loadVocabShardsMap();
  const fallbackAiScene = loadFallbackAiPromptsMap();
  const { items: planItems, byVid: planByVid } = loadMergedVisualPlan();

  let candidatesData = { items: {} };
  if (fs.existsSync(opts.candidatesPath)) {
    candidatesData = readJsonBomSafe(opts.candidatesPath);
  }
  const candidatesByVid = candidatesData.items || {};

  let existingManifest = { items: {} };
  if (opts.resume && fs.existsSync(REAL_MANIFEST_PATH)) {
    try {
      existingManifest = readJsonBomSafe(REAL_MANIFEST_PATH);
    } catch {
      existingManifest = { items: {} };
    }
  }

  const realPhotoItems = { ...(existingManifest.items || {}) };
  const aiQueueByVid = new Map();

  // 1. Seed AI photo queue with all initial tier === "ai_photo" words from the visual plan
  for (const item of planItems) {
    if (item.tier !== 'ai_photo') continue;
    const sm = shardMetaByVid.get(item.vid) || {};
    aiQueueByVid.set(item.vid, {
      vid: item.vid,
      en: item.en || sm.en || '',
      pos: item.pos || sm.pos || '',
      vi: item.vi || sm.vi || '',
      day: Number(item.day || sm.day || 1),
      stage: Number(item.stage || sm.stage || 1),
      cefr: item.cefr || sm.cefr || '',
      reason: 'initial_ai_photo',
      scene: item.scene || fallbackAiScene.get(item.vid) || ''
    });
  }

  // 2. Partition verdicts into approved real photos vs Vision-rejected AI queue
  const approvedJobs = [];
  for (const [vid, verdict] of verdicts.entries()) {
    const planItem = planByVid.get(vid) || {};
    const candRec = candidatesByVid[vid] || {};
    const sm = shardMetaByVid.get(vid) || {};

    if (verdict === 'AI') {
      aiQueueByVid.set(vid, {
        vid,
        en: planItem.en || candRec.en || sm.en || '',
        pos: planItem.pos || candRec.pos || sm.pos || '',
        vi: planItem.vi || candRec.vi || sm.vi || '',
        day: Number(planItem.day || candRec.day || sm.day || 1),
        stage: Number(planItem.stage || candRec.stage || sm.stage || 1),
        cefr: planItem.cefr || candRec.cefr || sm.cefr || '',
        reason: 'vision_rejected',
        q1: planItem.q1 || candRec.q1 || '',
        q2: planItem.q2 || candRec.q2 || '',
        scene: planItem.scene || fallbackAiScene.get(vid) || ''
      });
      continue;
    }

    const cand = candRec.candidates && candRec.candidates[verdict];
    if (!cand) {
      aiQueueByVid.set(vid, {
        vid,
        en: planItem.en || candRec.en || sm.en || '',
        pos: planItem.pos || candRec.pos || sm.pos || '',
        vi: planItem.vi || candRec.vi || sm.vi || '',
        day: Number(planItem.day || candRec.day || sm.day || 1),
        stage: Number(planItem.stage || candRec.stage || sm.stage || 1),
        cefr: planItem.cefr || candRec.cefr || sm.cefr || '',
        reason: 'missing_candidate',
        scene: fallbackAiScene.get(vid) || ''
      });
      continue;
    }

    approvedJobs.push({
      vid,
      verdict,
      cand,
      meta: {
        en: planItem.en || candRec.en || sm.en || '',
        vi: planItem.vi || candRec.vi || sm.vi || '',
        pos: planItem.pos || candRec.pos || sm.pos || '',
        day: Number(planItem.day || candRec.day || sm.day || 1),
        stage: Number(planItem.stage || candRec.stage || sm.stage || 1),
        cefr: planItem.cefr || candRec.cefr || sm.cefr || ''
      }
    });
  }

  // Also queue any tier === "photo" word with 0 candidates and no verdict
  for (const item of planItems) {
    if (item.tier !== 'photo') continue;
    if (verdicts.has(item.vid)) continue;
    const candRec = candidatesByVid[item.vid];
    if (candRec && Object.keys(candRec.candidates || {}).length === 0) {
      const sm = shardMetaByVid.get(item.vid) || {};
      aiQueueByVid.set(item.vid, {
        vid: item.vid,
        en: item.en || sm.en || '',
        pos: item.pos || sm.pos || '',
        vi: item.vi || sm.vi || '',
        day: Number(item.day || sm.day || 1),
        stage: Number(item.stage || sm.stage || 1),
        cefr: item.cefr || sm.cefr || '',
        reason: 'no_candidates',
        q1: item.q1 || '',
        q2: item.q2 || '',
        scene: fallbackAiScene.get(item.vid) || ''
      });
    }
  }

  const jobsToRun = approvedJobs.slice(0, opts.limit);
  console.log(
    `[download-approved-photos] Approved photo jobs: ${jobsToRun.length} | Initial + rejected AI queue: ${aiQueueByVid.size}${opts.dryRun ? ' (DRY RUN)' : ''}`
  );

  let downloaded = 0;
  let skipped = 0;
  let failed = 0;

  if (!opts.dryRun) {
    ensureDir(MEDIA_DIR);
    let cursor = 0;

    async function worker() {
      while (true) {
        const idx = cursor++;
        if (idx >= jobsToRun.length) return;
        const job = jobsToRun[idx];
        const fileName = `${job.vid}.webp`;
        const destPath = path.join(MEDIA_DIR, fileName);

        if (
          opts.resume &&
          realPhotoItems[job.vid] &&
          realPhotoItems[job.vid].verdictSlot === job.verdict &&
          (await isValidTargetWebpFile(destPath))
        ) {
          skipped++;
          continue;
        }

        const bytes = await downloadApprovedCandidate(job.cand, destPath);
        if (bytes > 0) {
          downloaded++;
          const altText = job.meta.vi ? `${job.meta.en}: ${job.meta.vi}` : job.meta.en;
          realPhotoItems[job.vid] = {
            vid: job.vid,
            en: job.meta.en,
            day: job.meta.day,
            stage: job.meta.stage,
            cefr: job.meta.cefr,
            kind: 'photo',
            file: fileName,
            bytes,
            width: TARGET_W,
            height: TARGET_H,
            alt: altText,
            source: job.cand.source || 'Openverse',
            author: job.cand.author || '',
            license: job.cand.license || '',
            sourceUrl: job.cand.sourceUrl || '',
            verdictSlot: job.verdict
          };
          // If it was previously in AI queue, remove it now that real photo succeeded
          aiQueueByVid.delete(job.vid);
        } else {
          failed++;
          aiQueueByVid.set(job.vid, {
            vid: job.vid,
            en: job.meta.en,
            pos: job.meta.pos,
            vi: job.meta.vi,
            day: job.meta.day,
            stage: job.meta.stage,
            cefr: job.meta.cefr,
            reason: 'download_failed',
            scene: fallbackAiScene.get(job.vid) || ''
          });
        }
      }
    }

    const workers = [];
    for (let i = 0; i < Math.min(opts.concurrency, Math.max(1, jobsToRun.length)); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    // Save sorted real-photo-manifest.json
    const sortedReal = {};
    let totalBytes = 0;
    for (const vid of Object.keys(realPhotoItems).sort()) {
      sortedReal[vid] = realPhotoItems[vid];
      totalBytes += Number(realPhotoItems[vid].bytes) || 0;
    }
    const realCount = Object.keys(sortedReal).length;

    writeJsonAtomic(REAL_MANIFEST_PATH, {
      version: 1,
      generatedAt: new Date().toISOString(),
      stats: {
        totalRealPhotos: realCount,
        downloadedThisRun: downloaded,
        skippedResume: skipped,
        failedToAiQueue: failed,
        totalBytes,
        totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
        avgPhotoKB: realCount ? Number((totalBytes / realCount / 1024).toFixed(1)) : 0
      },
      items: sortedReal
    });
  }

  // Save sorted ai-photo-queue.json
  const queueList = [...aiQueueByVid.values()].sort((a, b) =>
    (a.stage - b.stage) || (a.day - b.day) || a.vid.localeCompare(b.vid)
  );
  const byReason = {};
  for (const q of queueList) {
    byReason[q.reason] = (byReason[q.reason] || 0) + 1;
  }

  if (!opts.dryRun) {
    writeJsonAtomic(AI_QUEUE_PATH, {
      version: 1,
      generatedAt: new Date().toISOString(),
      stats: {
        total: queueList.length,
        byReason
      },
      items: queueList
    });
  }

  console.log(
    `[download-approved-photos] Complete! Downloaded: ${downloaded}, Skipped: ${skipped}, Failed->AI: ${failed}, AI Queue total: ${queueList.length}${opts.dryRun ? ' (DRY RUN - no files written)' : ''}`
  );
}

run().catch(err => {
  console.error('[download-approved-photos] Fatal:', err);
  process.exit(1);
});
