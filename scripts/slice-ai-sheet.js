#!/usr/bin/env node
/**
 * Slice a generated AI editorial illustration grid sheet (e.g. 3x3 or 2x2) into
 * crisp 480x320 WebP vocabulary illustrations (EXIF stripped).
 *
 * Features:
 * - Auto-detects solid outer borders and internal gutter lines (around the ivory
 *   sheet background) so slight generator grid drift never causes neighbor bleed.
 * - Applies configurable inner inset trim (`--inset=0.04` default) per tile.
 * - Outputs exact 480x320 WebP (`quality: 78`, effort 5, metadata stripped) to
 *   `media/vocab/<vid>.webp` (or custom `--out-dir`).
 * - Optional `--contact-sheet=<pngPath>` renders a QA montage of the sliced tiles.
 * - Optional `--manifest-shard=<jsonPath>` incrementally records sliced tiles.
 *
 * Usage:
 *   node scripts/slice-ai-sheet.js <inputImagePath> <cols> <rows> <vid1,vid2,...> [options]
 *
 * Options:
 *   --inset=0.04               Inner fractional trim per cell (0.00 - 0.20, default 0.04)
 *   --out-dir=media/vocab      Output directory for <vid>.webp files
 *   --quality=78               WebP quality (default 78, adaptive step-down if > 26 KB)
 *   --no-auto-gutter           Disable gutter auto-detection; use uniform cols x rows split
 *   --contact-sheet=<path>     Save a visual QA montage PNG of the sliced 480x320 tiles
 *   --manifest-shard=<path>    Incrementally update a shard manifest JSON with sliced entries
 */
'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT_DIR = path.join(ROOT, 'media', 'vocab');
const TARGET_W = 480;
const TARGET_H = 320;
const MAX_SOFT_BYTES = 26000;

function parseArgs(argv) {
  const positional = [];
  const opts = {
    inset: 0.02,
    outDir: DEFAULT_OUT_DIR,
    quality: 78,
    autoGutter: true,
    contactSheet: null,
    manifestShard: null
  };

  for (const arg of argv) {
    if (arg.startsWith('--inset=')) {
      const v = Number(arg.slice(8));
      if (Number.isFinite(v) && v >= 0 && v <= 0.25) opts.inset = v;
    } else if (arg.startsWith('--out-dir=')) {
      const p = arg.slice(10).trim();
      opts.outDir = path.isAbsolute(p) ? p : path.resolve(ROOT, p);
    } else if (arg.startsWith('--quality=')) {
      const q = Number(arg.slice(10));
      if (Number.isFinite(q) && q >= 30 && q <= 95) opts.quality = Math.round(q);
    } else if (arg === '--no-auto-gutter') {
      opts.autoGutter = false;
    } else if (arg.startsWith('--contact-sheet=')) {
      const p = arg.slice(16).trim();
      opts.contactSheet = path.isAbsolute(p) ? p : path.resolve(ROOT, p);
    } else if (arg.startsWith('--manifest-shard=')) {
      const p = arg.slice(17).trim();
      opts.manifestShard = path.isAbsolute(p) ? p : path.resolve(ROOT, p);
    } else if (!arg.startsWith('--')) {
      positional.push(arg);
    }
  }

  if (positional.length < 4) {
    throw new Error(
      'Usage: node scripts/slice-ai-sheet.js <inputImagePath> <cols> <rows> <vid1,vid2,...> [--inset=0.04]'
    );
  }

  const inputPath = path.isAbsolute(positional[0])
    ? positional[0]
    : path.resolve(process.cwd(), positional[0]);
  const cols = Number(positional[1]);
  const rows = Number(positional[2]);
  const vids = positional[3]
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (!Number.isInteger(cols) || cols < 1 || cols > 6) {
    throw new Error(`Invalid cols: ${positional[1]}`);
  }
  if (!Number.isInteger(rows) || rows < 1 || rows > 6) {
    throw new Error(`Invalid rows: ${positional[2]}`);
  }
  if (!vids.length || vids.length > cols * rows) {
    throw new Error(`Expected 1..${cols * rows} vids, got ${vids.length}`);
  }

  return { inputPath, cols, rows, vids, opts };
}

/**
 * Pick the candidate gutter RGB color that yields the strongest internal gutter
 * line scores (handles both framed sheets with outer margins and borderless
 * photorealistic contact sheets whose gutters are internal only).
 */
function sampleMedianPts(data, width, height, pts) {
  const rs = [], gs = [], bs = [];
  for (const [x, y] of pts) {
    const cx = Math.max(0, Math.min(width - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(height - 1, Math.round(y)));
    const idx = (cy * width + cx) * 3;
    rs.push(data[idx]);
    gs.push(data[idx + 1]);
    bs.push(data[idx + 2]);
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length / 2);
  return [rs[mid], gs[mid], bs[mid]];
}

function selectBestGutterDetection(data, width, height, cols, rows) {
  const borderPts = [
    [2, 2], [width - 3, 2], [2, height - 3], [width - 3, height - 3],
    [width / 2, 2], [width / 2, height - 3],
    [2, height / 2], [width - 3, height / 2]
  ];
  const crossPts = [];
  for (let k = 1; k < cols; k++) {
    for (let j = 1; j < rows; j++) {
      const cx = (width * k) / cols;
      const cy = (height * j) / rows;
      crossPts.push([cx, cy], [cx - 3, cy], [cx + 3, cy], [cx, cy - 3], [cx, cy + 3]);
    }
  }
  const candidates = [
    [246, 242, 233], // #F6F2E9 warm editorial ivory
    [255, 255, 255], // pure white contact sheet gutter
    sampleMedianPts(data, width, height, borderPts)
  ];
  if (crossPts.length) {
    candidates.push(sampleMedianPts(data, width, height, crossPts));
  }

  let best = null;
  for (const bgColor of candidates) {
    const { colScore, rowScore } = computeLineBgScores(data, width, height, bgColor);
    const xAxis = detectAxisPanels(colScore, width, cols);
    const yAxis = detectAxisPanels(rowScore, height, rows);
    const allBands = [...xAxis.gutterBands, ...yAxis.gutterBands];
    const minConf = allBands.length ? Math.min(...allBands.map(b => b.confidence)) : 1;
    const avgConf = allBands.length
      ? allBands.reduce((s, b) => s + b.confidence, 0) / allBands.length
      : 1;
    const rank = minConf * 2 + avgConf;
    if (!best || rank > best.rank) {
      best = { rank, bgColor, xAxis, yAxis };
    }
  }
  return best;
}

/**
 * Compute per-column and per-row "gutter likeness" scores:
 * fraction of pixels matching the border/gutter color within tolerance,
 * AND low color variance along the line.
 */
function computeLineBgScores(data, width, height, bgColor) {
  const [br, bg, bb] = bgColor;
  const colScore = new Float64Array(width);
  const rowScore = new Float64Array(height);
  const tol = 28; // L1 RGB tolerance for solid gutter pixels

  for (let y = 0; y < height; y++) {
    let rowMatches = 0;
    const rowOff = y * width * 3;
    for (let x = 0; x < width; x++) {
      const i = rowOff + x * 3;
      const diff = Math.abs(data[i] - br) + Math.abs(data[i + 1] - bg) + Math.abs(data[i + 2] - bb);
      if (diff <= tol) {
        rowMatches++;
        colScore[x]++;
      }
    }
    rowScore[y] = rowMatches / width;
  }
  for (let x = 0; x < width; x++) {
    colScore[x] = colScore[x] / height;
  }
  return { colScore, rowScore };
}

/**
 * Detect outer uniform margin and internal gutter spans for an axis of length `len`
 * divided into `count` cells. Returns array of `{ start, end }` panel intervals.
 */
function detectAxisPanels(lineScores, len, count) {
  // 1. Detect outer margin (up to 6% on each side) where line is >= 92% background
  const maxOuter = Math.floor(len * 0.06);
  let leftEdge = 0;
  while (leftEdge < maxOuter && lineScores[leftEdge] >= 0.92) leftEdge++;
  let rightEdge = len - 1;
  while (rightEdge > len - 1 - maxOuter && lineScores[rightEdge] >= 0.92) rightEdge--;

  const usable = rightEdge - leftEdge + 1;
  if (usable < len * 0.8) {
    leftEdge = 0;
    rightEdge = len - 1;
  }

  // 2. For each internal boundary k = 1..count-1, search ±7% around ideal position
  const innerSpan = rightEdge - leftEdge + 1;
  const gutterBands = [];
  for (let k = 1; k < count; k++) {
    const ideal = Math.round(leftEdge + (innerSpan * k) / count);
    const searchRad = Math.max(6, Math.round(innerSpan * 0.07));
    const lo = Math.max(leftEdge + 10, ideal - searchRad);
    const hi = Math.min(rightEdge - 10, ideal + searchRad);

    // Find best gutter line (highest bg-match score, tie-breaking closer to ideal)
    let bestPos = ideal;
    let bestScore = -1;
    for (let pos = lo; pos <= hi; pos++) {
      const distPenalty = (Math.abs(pos - ideal) / searchRad) * 0.04;
      const sc = lineScores[pos] - distPenalty;
      if (sc > bestScore) {
        bestScore = sc;
        bestPos = pos;
      }
    }

    // If a strong solid gutter was found (>= 75% background along line), expand band
    if (lineScores[bestPos] >= 0.75) {
      let gStart = bestPos;
      let gEnd = bestPos;
      const maxHalf = Math.round(innerSpan * 0.035);
      while (gStart > lo && bestPos - gStart < maxHalf && lineScores[gStart - 1] >= 0.72) gStart--;
      while (gEnd < hi && gEnd - bestPos < maxHalf && lineScores[gEnd + 1] >= 0.72) gEnd++;
      gutterBands.push({ start: gStart, end: gEnd, detected: true, confidence: Number(lineScores[bestPos].toFixed(3)) });
    } else {
      gutterBands.push({ start: ideal, end: ideal, detected: false, confidence: Number(lineScores[bestPos].toFixed(3)) });
    }
  }

  // 3. Build panel intervals between outer edges and gutter bands
  const panels = [];
  for (let i = 0; i < count; i++) {
    const pStart = i === 0 ? leftEdge : gutterBands[i - 1].end + 1;
    const pEnd = i === count - 1 ? rightEdge : gutterBands[i].start - 1;
    panels.push({ start: pStart, end: Math.max(pStart + 20, pEnd) });
  }

  return { leftEdge, rightEdge, gutterBands, panels };
}

function uniformAxisPanels(len, count) {
  const panels = [];
  for (let i = 0; i < count; i++) {
    const start = Math.round((len * i) / count);
    const end = Math.round((len * (i + 1)) / count) - 1;
    panels.push({ start, end });
  }
  return { leftEdge: 0, rightEdge: len - 1, gutterBands: [], panels };
}

function isValidWebpBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 128 &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  );
}

async function encodeWebpTile(rawImgPath, extractBox, quality) {
  const makePipe = () =>
    sharp(rawImgPath)
      .rotate()
      .extract(extractBox)
      .resize(TARGET_W, TARGET_H, { fit: 'cover', position: 'centre' });

  let buf = await makePipe().webp({ quality, effort: 5, smartSubsample: true }).toBuffer();
  if (buf.length > MAX_SOFT_BYTES && quality > 64) {
    buf = await makePipe().webp({ quality: 64, effort: 5, smartSubsample: true }).toBuffer();
  }
  if (!isValidWebpBuffer(buf)) {
    throw new Error(`Invalid WebP output for box ${JSON.stringify(extractBox)}`);
  }
  return buf;
}

async function buildContactSheet(tileBuffers, cols, rows, destPngPath) {
  const gap = 12;
  const pad = 16;
  const thumbW = 320;
  const thumbH = 213;
  const sheetW = pad * 2 + cols * thumbW + (cols - 1) * gap;
  const sheetH = pad * 2 + rows * thumbH + (rows - 1) * gap;

  const composites = [];
  for (let i = 0; i < tileBuffers.length; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const resized = await sharp(tileBuffers[i]).resize(thumbW, thumbH).png().toBuffer();
    composites.push({
      input: resized,
      left: pad + c * (thumbW + gap),
      top: pad + r * (thumbH + gap)
    });
  }

  fs.mkdirSync(path.dirname(destPngPath), { recursive: true });
  await sharp({
    create: {
      width: sheetW,
      height: sheetH,
      channels: 4,
      background: { r: 246, g: 242, b: 233, alpha: 1 }
    }
  })
    .composite(composites)
    .png()
    .toFile(destPngPath);
}

function updateShardManifest(shardPath, slicedTiles) {
  let doc = { version: 1, updatedAt: '', items: {} };
  if (fs.existsSync(shardPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(shardPath, 'utf8'));
      if (prev && typeof prev === 'object' && prev.items) doc = prev;
    } catch { /* recreate cleanly */ }
  }
  for (const t of slicedTiles) {
    doc.items[t.vid] = {
      vid: t.vid,
      kind: 'photo',
      file: t.file,
      bytes: t.bytes,
      source: 'AI Editorial Photography',
      author: 'English Learning App Studio',
      license: 'Generated Editorial Photo',
      sourceUrl: ''
    };
  }
  doc.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(shardPath), { recursive: true });
  const tmp = shardPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, shardPath);
}

async function main() {
  const { inputPath, cols, rows, vids, opts } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input sheet not found: ${inputPath}`);
  }
  fs.mkdirSync(opts.outDir, { recursive: true });

  // Decode normalized RGB buffer (honoring EXIF orientation)
  const { data, info } = await sharp(inputPath)
    .rotate()
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;

  let xAxis, yAxis;
  if (opts.autoGutter) {
    const best = selectBestGutterDetection(data, width, height, cols, rows);
    xAxis = best.xAxis;
    yAxis = best.yAxis;
  } else {
    xAxis = uniformAxisPanels(width, cols);
    yAxis = uniformAxisPanels(height, rows);
  }

  const slicedTiles = [];
  const tileBuffers = [];

  for (let i = 0; i < vids.length; i++) {
    const vid = vids[i];
    const r = Math.floor(i / cols);
    const c = i % cols;
    const xp = xAxis.panels[c];
    const yp = yAxis.panels[r];

    const rawW = xp.end - xp.start + 1;
    const rawH = yp.end - yp.start + 1;
    const trimX = Math.round(rawW * opts.inset);
    const trimY = Math.round(rawH * opts.inset);

    const left = Math.max(0, Math.min(width - 20, xp.start + trimX));
    const top = Math.max(0, Math.min(height - 20, yp.start + trimY));
    const boxW = Math.max(20, Math.min(width - left, rawW - trimX * 2));
    const boxH = Math.max(20, Math.min(height - top, rawH - trimY * 2));

    const webpBuf = await encodeWebpTile(inputPath, { left, top, width: boxW, height: boxH }, opts.quality);
    const fileName = `${vid}.webp`;
    const outPath = path.join(opts.outDir, fileName);
    const tmpPath = outPath + '.tmp';
    fs.writeFileSync(tmpPath, webpBuf);
    fs.renameSync(tmpPath, outPath);

    tileBuffers.push(webpBuf);
    slicedTiles.push({
      vid,
      file: fileName,
      bytes: webpBuf.length,
      width: TARGET_W,
      height: TARGET_H,
      crop: { left, top, width: boxW, height: boxH }
    });
  }

  if (opts.contactSheet) {
    await buildContactSheet(tileBuffers, cols, rows, opts.contactSheet);
  }

  if (opts.manifestShard) {
    updateShardManifest(opts.manifestShard, slicedTiles);
  }

  console.log(
    JSON.stringify(
      {
        input: inputPath,
        sheetSize: { width, height },
        grid: `${cols}x${rows}`,
        inset: opts.inset,
        autoGutter: opts.autoGutter,
        detectedX: xAxis.gutterBands,
        detectedY: yAxis.gutterBands,
        outDir: opts.outDir,
        contactSheet: opts.contactSheet,
        tiles: slicedTiles
      },
      null,
      2
    )
  );
}

main().catch(err => {
  console.error('slice-ai-sheet.js error:', err.message);
  process.exit(1);
});
