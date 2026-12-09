#!/usr/bin/env node
/**
 * 3-Tier Visual Intelligence Manifest Merger & Strict Validator (v4.1)
 *
 * Merges all 3 visual tiers into the production `data/vocab-images-manifest.json`:
 *   - Tier 1 (`real_photo`): `data/real-photo-manifest.json` (`kind: "photo"`, `tier: "real_photo"`)
 *   - Tier 2 (`ai_photo`):   `data/ai-tier2-manifest.json` + optional `data/ai-tier2-rejected-manifest.json`
 *                            (`kind: "photo"`, `tier: "ai_photo"`)
 *   - Tier 3 (`diagram`):    All `tier === "diagram"` items from `data/visual-plan-part-1..3.json`
 *                            (`kind: "diagram"`, `tier: "diagram"`, `file: null`, `source: "Built-in Visual Diagram"`)
 *
 * Strictly validates:
 *   - Exact 1,142 / 1,142 core VID coverage matching `data/ai-vocab-shards.json`.
 *   - Every `kind === "photo"` WebP exists in `media/vocab/<vid>.webp`, valid RIFF/WEBP header,
 *     exact `480x320` dimensions, and `> 500` bytes.
 *   - Every `kind === "diagram"` entry has a valid archetype in `VocabConcepts.DIAGRAM_ARCHETYPES`.
 *
 * Usage:
 *   node scripts/merge-3tier-manifest.js
 *   node scripts/merge-3tier-manifest.js --dry-run
 *   node scripts/merge-3tier-manifest.js --allow-partial --dry-run
 */
'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const MEDIA_DIR = path.join(ROOT, 'media', 'vocab');
const SHARDS_PATH = path.join(DATA_DIR, 'ai-vocab-shards.json');
const REAL_MANIFEST_PATH = path.join(DATA_DIR, 'real-photo-manifest.json');
const AI_TIER2_PATH = path.join(DATA_DIR, 'ai-tier2-manifest.json');
const AI_REJECTED_PATHS = [
  path.join(DATA_DIR, 'ai-tier2-rejected-manifest.json'),
  path.join(DATA_DIR, 'ai-tier2-rejected-manifest-1.json'),
  path.join(DATA_DIR, 'ai-tier2-rejected-manifest-2.json'),
  path.join(DATA_DIR, 'ai-tier2-rejected-manifest-3.json'),
  path.join(DATA_DIR, 'ai-manifest-shard-1.json')
];
const OUT_MANIFEST_PATH = path.join(DATA_DIR, 'vocab-images-manifest.json');
const PLAN_PARTS = [
  path.join(DATA_DIR, 'visual-plan-part-1.json'),
  path.join(DATA_DIR, 'visual-plan-part-2.json'),
  path.join(DATA_DIR, 'visual-plan-part-3.json')
];

const VocabConcepts = require(path.join(ROOT, 'assets', 'vocab-concepts.js'));
const VALID_ARCHETYPES = new Set(VocabConcepts.DIAGRAM_ARCHETYPES || []);

const TARGET_W = 480;
const TARGET_H = 320;
const MIN_PHOTO_BYTES = 501; // strictly > 500 bytes

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    allowPartial: false,
    fillPendingDiagram: false
  };
  for (const arg of argv) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--allow-partial') opts.allowPartial = true;
    else if (arg === '--fill-pending-diagram') opts.fillPendingDiagram = true;
  }
  return opts;
}

function readJsonBomSafe(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function loadCoreVocabFromShards() {
  if (!fs.existsSync(SHARDS_PATH)) {
    throw new Error(`Missing core shards file: ${path.relative(ROOT, SHARDS_PATH)}`);
  }
  const raw = readJsonBomSafe(SHARDS_PATH);
  const map = new Map();
  for (const shard of raw.shards || []) {
    for (const w of shard.words || []) {
      if (!w || !w.vid || map.has(w.vid)) continue;
      map.set(w.vid, {
        vid: w.vid,
        en: String(w.en || '').trim(),
        pos: String(w.pos || '').trim(),
        vi: String(w.vi || '').trim(),
        example: String(w.example || '').trim(),
        day: Number(w.day || 1),
        cefr: String(w.cefr || '').trim(),
        stage: Number(w.stage || 1)
      });
    }
  }
  return map;
}

function loadManifestItemsMap(filePath, requiredLabel) {
  if (!fs.existsSync(filePath)) {
    if (requiredLabel) {
      console.warn(`[merge-3tier-manifest] Optional/pending manifest not found: ${path.relative(ROOT, filePath)}`);
    }
    return new Map();
  }
  const raw = readJsonBomSafe(filePath);
  const src = (raw && raw.items && typeof raw.items === 'object') ? raw.items : raw;
  const map = new Map();
  if (Array.isArray(src)) {
    for (const entry of src) {
      if (entry && entry.vid) map.set(entry.vid, entry);
    }
  } else if (src && typeof src === 'object') {
    for (const [vid, entry] of Object.entries(src)) {
      if (entry && typeof entry === 'object') map.set(vid, { vid, ...entry });
    }
  }
  return map;
}

function loadDiagramPlanMap() {
  const map = new Map();
  for (const p of PLAN_PARTS) {
    if (!fs.existsSync(p)) continue;
    const raw = readJsonBomSafe(p);
    const list = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw) ? raw : []);
    for (const item of list) {
      if (item && item.tier === 'diagram' && item.vid) {
        map.set(item.vid, item);
      }
    }
  }
  return map;
}

async function verifyPhotoWebp(vid, fileName) {
  const relFile = fileName || `${vid}.webp`;
  const absPath = path.join(MEDIA_DIR, relFile);
  if (!fs.existsSync(absPath)) {
    return { ok: false, reason: `missing file media/vocab/${relFile}` };
  }
  const stat = fs.statSync(absPath);
  if (stat.size < MIN_PHOTO_BYTES) {
    return { ok: false, reason: `file too small (${stat.size} bytes <= 500)` };
  }
  const buf = fs.readFileSync(absPath);
  if (buf.slice(0, 4).toString('ascii') !== 'RIFF' || buf.slice(8, 12).toString('ascii') !== 'WEBP') {
    return { ok: false, reason: 'invalid RIFF/WEBP header' };
  }
  const meta = await sharp(buf).metadata();
  if (!meta || meta.format !== 'webp' || meta.width !== TARGET_W || meta.height !== TARGET_H) {
    return { ok: false, reason: `unexpected dimensions/format (${meta && meta.format} ${meta && meta.width}x${meta && meta.height})` };
  }
  return { ok: true, file: relFile, bytes: stat.size };
}

function buildAltText(v, existingAlt) {
  if (existingAlt && typeof existingAlt === 'string' && existingAlt.trim()) {
    return existingAlt.replace(/\s*\u2014\s*/g, ': ').trim();
  }
  return v.vi ? `${v.en}: ${v.vi}` : v.en;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const coreMap = loadCoreVocabFromShards();
  const realMap = loadManifestItemsMap(REAL_MANIFEST_PATH, 'real-photo-manifest');
  const aiTier2Map = loadManifestItemsMap(AI_TIER2_PATH, 'ai-tier2-manifest');
  const aiRejectedMap = new Map();
  for (const rp of AI_REJECTED_PATHS) {
    const partMap = loadManifestItemsMap(rp, null);
    for (const [k, val] of partMap.entries()) {
      if (!aiRejectedMap.has(k)) aiRejectedMap.set(k, val);
    }
  }
  const diagramMap = loadDiagramPlanMap();

  console.log(
    `[merge-3tier-manifest] Inputs loaded | Core VIDs: ${coreMap.size} | Tier1 real: ${realMap.size} | Tier2 initial AI: ${aiTier2Map.size} | Tier2 rejected AI: ${aiRejectedMap.size} | Tier3 diagrams: ${diagramMap.size}`
  );

  const mergedItems = {};
  const missing = [];
  const invalid = [];

  let realPhotoCount = 0;
  let aiPhotoCount = 0;
  let diagramCount = 0;
  let totalBytes = 0;
  let stage1to4Total = 0;
  let stage1to4Photos = 0;

  for (const [vid, v] of coreMap.entries()) {
    if (v.stage <= 4) stage1to4Total++;

    // Tier 3: Built-in Visual Diagram
    if (diagramMap.has(vid)) {
      const d = diagramMap.get(vid);
      const archetype = String(d.archetype || '').trim();
      const leftLabel = String(d.leftLabel || '').trim();
      const rightLabel = String(d.rightLabel || '').trim();
      const visualHint = String(d.visualHint || '').trim();

      if (!VALID_ARCHETYPES.has(archetype)) {
        invalid.push(`${vid} (${v.en}): invalid diagram archetype "${archetype}"`);
        continue;
      }
      if (!leftLabel || !rightLabel) {
        invalid.push(`${vid} (${v.en}): diagram missing leftLabel/rightLabel`);
        continue;
      }

      mergedItems[vid] = {
        vid,
        en: v.en,
        day: v.day,
        stage: v.stage,
        cefr: v.cefr,
        kind: 'diagram',
        tier: 'diagram',
        file: null,
        source: 'Built-in Visual Diagram',
        diagram: {
          archetype,
          leftLabel,
          rightLabel,
          visualHint
        }
      };
      diagramCount++;
      continue;
    }

    // Tier 1: Approved Real Photo
    if (realMap.has(vid)) {
      const r = realMap.get(vid);
      const check = await verifyPhotoWebp(vid, r.file || `${vid}.webp`);
      if (!check.ok) {
        invalid.push(`${vid} (${v.en}) [real_photo]: ${check.reason}`);
        continue;
      }
      mergedItems[vid] = {
        vid,
        en: v.en,
        day: v.day,
        stage: v.stage,
        cefr: v.cefr,
        kind: 'photo',
        tier: 'real_photo',
        file: check.file,
        bytes: check.bytes,
        alt: buildAltText(v, r.alt),
        source: r.source || 'Openverse',
        author: r.author || '',
        license: r.license || '',
        sourceUrl: r.sourceUrl || ''
      };
      realPhotoCount++;
      totalBytes += check.bytes;
      if (v.stage <= 4) stage1to4Photos++;
      continue;
    }

    // Tier 2: Realistic AI Photography (rejected photo queue OR initial ai_photo tier)
    const aiEntry = aiRejectedMap.get(vid) || aiTier2Map.get(vid);
    if (aiEntry) {
      const check = await verifyPhotoWebp(vid, aiEntry.file || `${vid}.webp`);
      if (!check.ok) {
        invalid.push(`${vid} (${v.en}) [ai_photo]: ${check.reason}`);
        continue;
      }
      mergedItems[vid] = {
        vid,
        en: v.en,
        day: v.day,
        stage: v.stage,
        cefr: v.cefr,
        kind: 'photo',
        tier: 'ai_photo',
        file: check.file,
        bytes: check.bytes,
        alt: buildAltText(v, aiEntry.alt),
        source: aiEntry.source || 'AI Editorial Photography',
        author: aiEntry.author || 'English Learning App Studio',
        license: aiEntry.license || 'Generated Editorial Photo',
        sourceUrl: aiEntry.sourceUrl || ''
      };
      aiPhotoCount++;
      totalBytes += check.bytes;
      if (v.stage <= 4) stage1to4Photos++;
      continue;
    }

    if (opts.fillPendingDiagram) {
      const spec = typeof VocabConcepts.resolveDiagramSpec === 'function'
        ? VocabConcepts.resolveDiagramSpec(v, null)
        : { archetype: 'focus-lens', leftLabel: v.en, rightLabel: v.pos || 'vocab', visualHint: v.vi || '' };
      mergedItems[vid] = {
        vid,
        en: v.en,
        day: v.day,
        stage: v.stage,
        cefr: v.cefr,
        kind: 'diagram',
        tier: 'diagram_pending_photo',
        file: null,
        source: 'Built-in Visual Diagram',
        diagram: {
          archetype: VALID_ARCHETYPES.has(spec.archetype) ? spec.archetype : 'focus-lens',
          leftLabel: String(spec.leftLabel || v.en).slice(0, 32),
          rightLabel: String(spec.rightLabel || v.pos || 'concept').slice(0, 32),
          visualHint: String(spec.visualHint || v.vi || '').slice(0, 80)
        }
      };
      diagramCount++;
      continue;
    }

    missing.push(`${vid} (${v.en}, Day ${v.day})`);
  }

  // Check for stray/unknown VIDs across input manifests
  const allInputVids = new Set([
    ...realMap.keys(),
    ...aiTier2Map.keys(),
    ...aiRejectedMap.keys(),
    ...diagramMap.keys()
  ]);
  const extraVids = [...allInputVids].filter(vid => !coreMap.has(vid));
  if (extraVids.length) {
    console.warn(`[merge-3tier-manifest] Ignored ${extraVids.length} non-core VID(s).`);
  }

  if (invalid.length > 0) {
    console.error(`[merge-3tier-manifest] Validation FAILED — ${invalid.length} invalid item(s):`);
    console.error('  ' + invalid.slice(0, 25).join('\n  '));
    process.exit(1);
  }

  if (missing.length > 0 && !opts.allowPartial) {
    console.error(`[merge-3tier-manifest] Validation FAILED — ${missing.length}/${coreMap.size} core VID(s) missing:`);
    console.error('  ' + missing.slice(0, 25).join('\n  '));
    process.exit(1);
  }

  const sortedItems = {};
  for (const vid of Object.keys(mergedItems).sort()) {
    sortedItems[vid] = mergedItems[vid];
  }

  const totalPhotos = realPhotoCount + aiPhotoCount;
  const totalCount = totalPhotos + diagramCount;
  const stats = {
    total: totalCount,
    photos: totalPhotos,
    real_photo: realPhotoCount,
    ai_photo: aiPhotoCount,
    diagram: diagramCount,
    concepts: 0,
    stage1to4Total,
    stage1to4Photos,
    stage1to4PhotoCoveragePct: stage1to4Total ? Number(((stage1to4Photos / stage1to4Total) * 100).toFixed(1)) : 0,
    totalBytes,
    totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    avgPhotoKB: totalPhotos ? Number((totalBytes / totalPhotos / 1024).toFixed(1)) : 0
  };

  if (!opts.dryRun) {
    writeJsonAtomic(OUT_MANIFEST_PATH, {
      version: 2,
      generatedAt: new Date().toISOString(),
      stats,
      items: sortedItems
    });
    console.log(`[merge-3tier-manifest] Wrote ${path.relative(ROOT, OUT_MANIFEST_PATH)} (${totalCount}/${coreMap.size} VIDs)`);
  } else {
    console.log(`[merge-3tier-manifest] DRY RUN validated (${totalCount}/${coreMap.size} VIDs, missing=${missing.length})`);
  }

  console.log('[merge-3tier-manifest] Breakdown:');
  console.log(`  real_photo : ${realPhotoCount}`);
  console.log(`  ai_photo   : ${aiPhotoCount}`);
  console.log(`  diagram    : ${diagramCount}`);
  console.log(`  total      : ${totalCount} / ${coreMap.size}`);
  console.log(`  photo size : ${totalBytes.toLocaleString('en-US')} bytes (${stats.totalMB} MB, avg ${stats.avgPhotoKB} KB/photo)`);
}

main().catch(err => {
  console.error('[merge-3tier-manifest] Fatal:', err && err.message ? err.message : err);
  process.exit(1);
});
