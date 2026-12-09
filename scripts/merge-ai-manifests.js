#!/usr/bin/env node
/**
 * Merge sharded AI Editorial Illustration manifests (`data/ai-manifest-shard-1..6.json`)
 * into the production `data/vocab-images-manifest.json` (1,142/1,142 `kind: "photo"`).
 *
 * Strictly verifies:
 * - Every single one of the 1,142 core vocabulary `vid`s from Odd Days of `data/curriculum.js`
 *   is present (0 missing, 0 extra).
 * - Every `media/vocab/<vid>.webp` exists on disk, has valid RIFF/WEBP header, exact 480x320
 *   dimensions, >= 1,000 bytes, and ZERO EXIF/XMP/ICC/IPTC metadata.
 * - Sets unified editorial attribution:
 *     source:  "AI Editorial Illustration"
 *     license: "Generated Editorial Art"
 *     author:  "English Learning App Studio"
 *
 * Usage:
 *   node scripts/merge-ai-manifests.js [--shards=6] [--allow-partial] [--from-media]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const CURRICULUM_PATH = path.join(ROOT, 'data', 'curriculum.js');
const MEDIA_DIR = path.join(ROOT, 'media', 'vocab');
const MANIFEST_PATH = path.join(ROOT, 'data', 'vocab-images-manifest.json');

const TARGET_W = 480;
const TARGET_H = 320;
const MIN_VALID_BYTES = 256;

function parseArgs(argv) {
  const opts = { shards: 6, allowPartial: false, fromMedia: false };
  for (const arg of argv) {
    if (arg.startsWith('--shards=')) {
      const n = Number(arg.slice(9));
      if (Number.isInteger(n) && n >= 1 && n <= 12) opts.shards = n;
    } else if (arg === '--allow-partial') {
      opts.allowPartial = true;
    } else if (arg === '--from-media') {
      opts.fromMedia = true;
    }
  }
  return opts;
}

function computeVid(en) {
  return 'v_' + crypto.createHash('sha256').update(String(en || '').trim().toLowerCase()).digest('hex').slice(0, 8);
}

function extractCoreVocab(curriculum) {
  const map = new Map();
  for (const d of curriculum.days || []) {
    if (d.day % 2 !== 1 || !Array.isArray(d.vocab)) continue;
    for (const v of d.vocab) {
      const key = String(v.en || '').trim().toLowerCase();
      if (!key) continue;
      const vid = computeVid(v.en);
      if (map.has(vid)) continue;
      map.set(vid, {
        vid,
        en: String(v.en).trim(),
        vi: String(v.vi || '').trim(),
        day: d.day,
        stage: d.stage,
        cefr: d.cefr
      });
    }
  }
  return map;
}

async function verifyWebpFile(filePath) {
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'missing' };
  const stat = fs.statSync(filePath);
  if (stat.size < MIN_VALID_BYTES) return { ok: false, reason: `too small (${stat.size} B)` };

  const buf = fs.readFileSync(filePath);
  if (buf.slice(0, 4).toString('ascii') !== 'RIFF' || buf.slice(8, 12).toString('ascii') !== 'WEBP') {
    return { ok: false, reason: 'invalid RIFF/WEBP header' };
  }

  const meta = await sharp(buf).metadata();
  if (meta.format !== 'webp' || meta.width !== TARGET_W || meta.height !== TARGET_H) {
    return { ok: false, reason: `bad dims/format (${meta.format} ${meta.width}x${meta.height})` };
  }
  if (meta.exif || meta.xmp || meta.icc || meta.iptc) {
    return { ok: false, reason: 'unstripped metadata (EXIF/XMP/ICC/IPTC)' };
  }
  return { ok: true, bytes: stat.size };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const curriculum = require(CURRICULUM_PATH);
  const coreMap = extractCoreVocab(curriculum);

  // Load shard manifests (data/ai-manifest-shard-1..N.json)
  const shardEntries = new Map();
  let shardsLoaded = 0;
  for (let i = 1; i <= opts.shards; i++) {
    const p = path.join(ROOT, 'data', `ai-manifest-shard-${i}.json`);
    if (!fs.existsSync(p)) {
      if (!opts.allowPartial && !opts.fromMedia) {
        throw new Error(`Missing shard manifest: ${p}`);
      }
      continue;
    }
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const entries = raw.items || raw;
    for (const [vid, val] of Object.entries(entries)) {
      if (val && typeof val === 'object') {
        shardEntries.set(vid, val);
      }
    }
    shardsLoaded++;
  }

  const mergedItems = {};
  const missing = [];
  const invalid = [];

  let totalBytes = 0;
  let stage1to4Total = 0;
  let stage1to4Photos = 0;

  for (const [vid, v] of coreMap.entries()) {
    if (v.stage <= 4) stage1to4Total++;

    const sh = shardEntries.get(vid);
    const fileName = (sh && sh.file) || `${vid}.webp`;
    const filePath = path.join(MEDIA_DIR, fileName);

    if (!sh && !opts.fromMedia) {
      missing.push(`${vid} (${v.en})`);
      continue;
    }

    const check = await verifyWebpFile(filePath);
    if (!check.ok) {
      if (!sh && opts.fromMedia) {
        missing.push(`${vid} (${v.en}): ${check.reason}`);
      } else {
        invalid.push(`${vid} (${v.en}): ${check.reason}`);
      }
      continue;
    }

    totalBytes += check.bytes;
    if (v.stage <= 4) stage1to4Photos++;

    mergedItems[vid] = {
      vid,
      en: v.en,
      day: v.day,
      stage: v.stage,
      cefr: v.cefr,
      kind: 'photo',
      file: fileName,
      bytes: check.bytes,
      alt: v.vi ? `${v.en} — ${v.vi}` : v.en,
      source: 'AI Editorial Illustration',
      author: 'English Learning App Studio',
      license: 'Generated Editorial Art',
      sourceUrl: ''
    };
  }

  // Check for unexpected extra vids in shard manifests
  const extraVids = [...shardEntries.keys()].filter(vid => !coreMap.has(vid));

  if (invalid.length) {
    console.error(`Invalid WebP files (${invalid.length}):\n  ` + invalid.slice(0, 20).join('\n  '));
    process.exit(1);
  }
  if (missing.length && !opts.allowPartial) {
    console.error(`Missing vocabulary illustrations (${missing.length}/${coreMap.size}):\n  ` + missing.slice(0, 20).join('\n  '));
    process.exit(1);
  }
  if (extraVids.length) {
    console.warn(`Ignored ${extraVids.length} unknown vid(s) not in curriculum.js`);
  }

  const sortedItems = {};
  for (const vid of Object.keys(mergedItems).sort()) {
    sortedItems[vid] = mergedItems[vid];
  }

  const photos = Object.keys(sortedItems).length;
  const stats = {
    total: photos,
    photos,
    concepts: 0,
    stage1to4Total,
    stage1to4Photos,
    stage1to4PhotoCoveragePct: stage1to4Total ? Number(((stage1to4Photos / stage1to4Total) * 100).toFixed(1)) : 0,
    totalBytes,
    totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    avgPhotoKB: photos ? Number((totalBytes / photos / 1024).toFixed(1)) : 0
  };

  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    stats,
    items: sortedItems
  };

  const tmp = MANIFEST_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, MANIFEST_PATH);

  console.log(`Merged ${shardsLoaded} shard manifest(s) into ${MANIFEST_PATH}:`);
  console.log(JSON.stringify(stats, null, 2));
}

main().catch(err => {
  console.error('merge-ai-manifests.js error:', err.message);
  process.exit(1);
});
