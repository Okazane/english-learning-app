#!/usr/bin/env node
/**
 * Prepare 6 disjoint vocabulary shards for parallel AI Editorial Illustration generation.
 *
 * - Reads all 1,142 unique core vocabulary words from Odd Days (`day % 2 === 1`) in `data/curriculum.js`.
 * - Verifies deterministic `vid = 'v_' + sha256(en.trim().toLowerCase()).slice(0, 8)`.
 * - Splits cleanly into 6 disjoint shards (`shard-1`..`shard-6`, ~190 words each, aligned on day
 *   boundaries where possible so related lesson themes stay together).
 * - Pre-chunks each shard into grid batches (`--batch-size=9` default for 3x3, or `4` for 2x2).
 * - Emits `data/ai-vocab-shards.json`.
 *
 * Usage:
 *   node scripts/prepare-ai-shards.js [--shards=6] [--batch-size=9]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const CURRICULUM_PATH = path.join(ROOT, 'data', 'curriculum.js');
const OUT_PATH = path.join(ROOT, 'data', 'ai-vocab-shards.json');

function parseArgs(argv) {
  const opts = { shards: 6, batchSize: 9 };
  for (const arg of argv) {
    if (arg.startsWith('--shards=')) {
      const n = Number(arg.slice(9));
      if (Number.isInteger(n) && n >= 1 && n <= 12) opts.shards = n;
    } else if (arg.startsWith('--batch-size=')) {
      const b = Number(arg.slice(13));
      if (Number.isInteger(b) && b >= 1 && b <= 16) opts.batchSize = b;
    }
  }
  return opts;
}

function computeVid(en) {
  return 'v_' + crypto.createHash('sha256').update(String(en || '').trim().toLowerCase()).digest('hex').slice(0, 8);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const curriculum = require(CURRICULUM_PATH);

  const seen = new Set();
  const byDay = [];
  for (const d of curriculum.days || []) {
    if (d.day % 2 !== 1 || !Array.isArray(d.vocab)) continue;
    const dayWords = [];
    for (const v of d.vocab) {
      const key = String(v.en || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const vid = computeVid(v.en);
      if (v.vid && v.vid !== vid) {
        throw new Error(`VID mismatch for "${v.en}": curriculum=${v.vid} vs computed=${vid}`);
      }
      dayWords.push({
        vid,
        en: String(v.en).trim(),
        pos: String(v.pos || '').trim(),
        vi: String(v.vi || '').trim(),
        example: String(v.example || '').trim(),
        day: d.day,
        cefr: d.cefr,
        stage: d.stage,
        dayTopic: d.titleEn || d.title || ''
      });
    }
    if (dayWords.length) {
      byDay.push({ day: d.day, stage: d.stage, cefr: d.cefr, words: dayWords });
    }
  }

  const allWords = byDay.flatMap(g => g.words);
  const totalWords = allWords.length;

  // Partition days greedily into `opts.shards` balanced contiguous day ranges
  const shardGroups = [];
  let cursor = 0;
  let remainingWords = totalWords;
  for (let s = 0; s < opts.shards; s++) {
    const remainingShards = opts.shards - s;
    const target = remainingWords / remainingShards;
    const bucket = [];
    let count = 0;

    if (s === opts.shards - 1) {
      while (cursor < byDay.length) {
        bucket.push(byDay[cursor]);
        count += byDay[cursor].words.length;
        cursor++;
      }
    } else {
      while (cursor < byDay.length) {
        const nextLen = byDay[cursor].words.length;
        const leaveDays = byDay.length - cursor - 1;
        if (leaveDays < remainingShards - 1) break;
        if (count > 0 && Math.abs(count + nextLen - target) > Math.abs(count - target)) {
          break;
        }
        bucket.push(byDay[cursor]);
        count += nextLen;
        cursor++;
      }
    }
    remainingWords -= count;
    shardGroups.push(bucket);
  }

  const shards = shardGroups.map((groups, idx) => {
    const words = groups.flatMap(g => g.words);
    const stages = [...new Set(words.map(w => w.stage))].sort((a, b) => a - b);
    const cefrs = [...new Set(words.map(w => w.cefr))];
    const batches = [];
    for (let i = 0; i < words.length; i += opts.batchSize) {
      const slice = words.slice(i, i + opts.batchSize);
      batches.push({
        batchIndex: batches.length + 1,
        count: slice.length,
        vids: slice.map(w => w.vid),
        words: slice
      });
    }
    return {
      id: `shard-${idx + 1}`,
      index: idx + 1,
      wordCount: words.length,
      dayRange: [words[0].day, words[words.length - 1].day],
      stages,
      cefrs,
      batchCount: batches.length,
      manifestOut: `data/ai-manifest-shard-${idx + 1}.json`,
      words,
      batches
    };
  });

  // Assert exact disjoint coverage of all 1,142 core words
  const checkVids = new Set();
  for (const sh of shards) {
    for (const w of sh.words) {
      if (checkVids.has(w.vid)) throw new Error(`Duplicate vid across shards: ${w.vid}`);
      checkVids.add(w.vid);
    }
  }
  if (checkVids.size !== totalWords) {
    throw new Error(`Shard coverage mismatch: ${checkVids.size} vs ${totalWords}`);
  }

  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    totalWords,
    shardCount: shards.length,
    batchSize: opts.batchSize,
    shards
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const tmp = OUT_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, OUT_PATH);

  console.log(`Generated ${OUT_PATH} (${totalWords} words across ${shards.length} disjoint shards, batchSize=${opts.batchSize}):`);
  for (const sh of shards) {
    console.log(
      `  ${sh.id}: ${sh.wordCount} words | Days ${sh.dayRange[0]}–${sh.dayRange[1]} | ` +
      `Stages ${sh.stages.join(',')} (${sh.cefrs.join('/')}) | ${sh.batchCount} batches -> ${sh.manifestOut}`
    );
  }
}

main();
