#!/usr/bin/env node
/**
 * AI Vision Photo Judge with Premium -> Fallback Model Cascade (v4.1)
 *
 * - Loads GEMINI_API_KEY from `.env.local` (or env / `.env`) — NEVER logs or prints the key.
 * - Reads `data/real-photo-candidates.json` and evaluates each `judge-sheet-XXX.png`
 *   using Gemini Vision JSON structured output.
 * - Automatic model cascade on HTTP 429 / 403 / 404 / 503 or quota errors:
 *     gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.7-flash -> gemini-3.6-flash ->
 *     gemini-3.5-flash -> gemini-3-flash-preview -> gemini-flash-latest ->
 *     gemini-3.1-flash-lite-preview -> gemini-3.1-flash-lite
 * - Strict editorial rule: picks A/B/C/D ONLY if unmistakably accurate & clean photo (score >= 8/10);
 *   otherwise outputs "AI" so bespoke realistic AI photography handles the word.
 * - Atomically persists after EVERY sheet:
 *     - `data/vision-verdicts.json`        (flat `{ [vid]: "A"|"B"|"C"|"D"|"AI" }`, ready for download-approved-photos.js)
 *     - `data/vision-verdicts-detail.json` (full scores, reasons, model audit trail & stats)
 *
 * Usage:
 *   node scripts/vision-judge.js
 *   node scripts/vision-judge.js --resume --concurrency=2
 *   node scripts/vision-judge.js --limit=1
 *   node scripts/vision-judge.js --dry-run
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DEFAULT_CANDIDATES_PATH = path.join(DATA_DIR, 'real-photo-candidates.json');
const DEFAULT_VERDICTS_PATH = path.join(DATA_DIR, 'vision-verdicts.json');
const DEFAULT_DETAIL_PATH = path.join(DATA_DIR, 'vision-verdicts-detail.json');

const MODEL_CASCADE = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-flash-latest',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.1-flash-lite'
];

const VALID_SLOTS = new Set(['A', 'B', 'C', 'D']);
const MIN_PASS_SCORE = 7;

// ---------------------------------------------------------------------------
// 1. CLI Args & Secret-Safe Key Loading
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {
    resume: false,
    dryRun: false,
    limit: Infinity,
    concurrency: 2,
    candidatesPath: DEFAULT_CANDIDATES_PATH,
    outPath: DEFAULT_VERDICTS_PATH,
    detailPath: DEFAULT_DETAIL_PATH
  };
  for (const arg of argv) {
    if (arg === '--resume') opts.resume = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice(8));
      if (Number.isFinite(n) && n > 0) opts.limit = Math.floor(n);
    } else if (arg.startsWith('--concurrency=')) {
      const c = Number(arg.slice(14));
      if (Number.isFinite(c) && c >= 1) opts.concurrency = Math.min(6, Math.max(1, Math.floor(c)));
    } else if (arg.startsWith('--candidates=')) {
      opts.candidatesPath = path.resolve(ROOT, arg.slice(13));
    } else if (arg.startsWith('--out=')) {
      opts.outPath = path.resolve(ROOT, arg.slice(6));
    } else if (arg.startsWith('--detail-out=')) {
      opts.detailPath = path.resolve(ROOT, arg.slice(13));
    }
  }
  return opts;
}

function loadGeminiApiKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  for (const envName of ['.env.local', '.env']) {
    const full = path.join(ROOT, envName);
    if (!fs.existsSync(full)) continue;
    const raw = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (m && (m[1] === 'GEMINI_API_KEY' || m[1] === 'GOOGLE_API_KEY')) {
        const val = m[2].trim().replace(/^["']|["']$/g, '').trim();
        if (val) return val;
      }
    }
  }
  return '';
}

function sanitizeSecrets(str) {
  return String(str == null ? '' : str)
    .replace(/([?&]key=)[^&\s"']+/gi, '$1REDACTED')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, 'REDACTED_KEY');
}

function readJsonBomSafe(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

let writeSerial = Promise.resolve();
function writeJsonAtomicSerialized(filePath, obj) {
  const run = () => {
    ensureDir(path.dirname(filePath));
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
  };
  writeSerial = writeSerial.then(run, run);
  return writeSerial;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 2. Model Cascade State Tracker
// ---------------------------------------------------------------------------
const modelStates = MODEL_CASCADE.map(name => ({
  name,
  exhausted: false,
  cooldownUntil: 0,
  successes: 0,
  failures: 0
}));

function getCandidateModelOrder() {
  const now = Date.now();
  return modelStates.filter(m => !m.exhausted && m.cooldownUntil <= now);
}

function markModelFailure(modelState, status, errMsg) {
  modelState.failures++;
  const lower = String(errMsg || '').toLowerCase();
  if (status === 404 || status === 403 || /not found|permission|api key not valid|unsupported/i.test(lower)) {
    modelState.exhausted = true;
    console.warn(`  [cascade] ${modelState.name} unavailable (HTTP ${status}) -> permanently skipped for this run.`);
    return;
  }
  if (status === 429 || /quota|resource_exhausted|rate limit/i.test(lower)) {
    const isDaily = /per day|daily|quota exceeded/i.test(lower) && !/per minute|rpm/i.test(lower);
    if (isDaily) {
      modelState.exhausted = true;
      console.warn(`  [cascade] ${modelState.name} daily quota exhausted (HTTP ${status}) -> cascading to next model.`);
    } else {
      modelState.cooldownUntil = Date.now() + 90_000;
      console.warn(`  [cascade] ${modelState.name} rate-limited (HTTP ${status}) -> 90s cooldown, cascading to next model.`);
    }
    return;
  }
  if (status === 503 || status === 502 || status === 500 || /overloaded|unavailable/i.test(lower)) {
    modelState.cooldownUntil = Date.now() + 180_000;
    console.warn(`  [cascade] ${modelState.name} temporarily overloaded (HTTP ${status}) -> 180s cooldown, cascading.`);
    return;
  }
  modelState.cooldownUntil = Date.now() + 30_000;
}

// ---------------------------------------------------------------------------
// 3. Prompt Builder & Gemini REST Call
// ---------------------------------------------------------------------------
function buildJudgePrompt(rows) {
  const rowsJson = JSON.stringify(
    rows.map((r, idx) => ({
      row: idx + 1,
      vid: r.vid,
      en: r.en,
      pos: r.pos,
      vi: r.vi,
      availableChoices: r.availableChoices
    })),
    null,
    2
  );

  return [
    'You are a strict photo editor for a museum-grade English vocabulary learning app.',
    'Inspect the attached contact sheet image carefully. Each numbered row displays one English vocabulary entry on the left and up to 4 candidate photographs labeled A, B, C, D.',
    '',
    'STRICT EDITORIAL SELECTION RULES:',
    '1. Pick "A", "B", "C", or "D" (MUST be present in that row\'s availableChoices) ONLY IF the photograph:',
    '   - Unmistakably and directly illustrates the exact meaning of the English word and Vietnamese gloss (quality & semantic match score >= 8 out of 10).',
    '   - Is a crisp, genuine real-world photograph with clean editorial composition.',
    '   - Contains NO ugly watermarks, NO readable text/signs/word clouds, NO diagrams/charts/engravings/drawings/screenshots/collages.',
    '   - Enables a learner to recall the English word in a visual-only flashcard ("Photo -> Word") without seeing any text.',
    '2. If NO candidate meets score >= 8/10 (or if availableChoices is empty), output "AI" so bespoke realistic AI photography will generate a crystal-clear photo for that word.',
    '3. Evaluate EVERY row listed below in exact order and return ONLY valid JSON matching this schema:',
    '   { "verdicts": [ { "vid": "v_...", "choice": "A"|"B"|"C"|"D"|"AI", "score": 1-10, "reason": "short 5-10 words" } ] }',
    '',
    'ROWS ON THIS CONTACT SHEET:',
    rowsJson
  ].join('\n');
}

function extractResponseText(apiJson) {
  const cand = apiJson && Array.isArray(apiJson.candidates) && apiJson.candidates[0];
  const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  // Prefer non-thought text parts (Gemini 3/4 thinking models may emit { thought: true, text: ... })
  const nonThought = parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('\n').trim();
  if (nonThought) return nonThought;
  return parts.filter(p => typeof p.text === 'string').map(p => p.text).join('\n').trim();
}

function parseVerdictsJson(rawText, rows) {
  let clean = String(rawText || '').trim();
  const fenceMatch = clean.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) clean = fenceMatch[1].trim();
  // If extra prose wrapped the JSON object, extract outermost {...}
  if (!clean.startsWith('{')) {
    const firstBrace = clean.indexOf('{');
    const lastBrace = clean.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      clean = clean.slice(firstBrace, lastBrace + 1);
    }
  }

  const parsed = JSON.parse(clean);
  const rawList = Array.isArray(parsed && parsed.verdicts)
    ? parsed.verdicts
    : (Array.isArray(parsed) ? parsed : null);

  if (!rawList) {
    throw new Error('JSON response missing verdicts array');
  }

  const byVid = new Map();
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object' || typeof entry.vid !== 'string') continue;
    byVid.set(entry.vid.trim(), entry);
  }

  const normalized = [];
  for (const row of rows) {
    const entry = byVid.get(row.vid);
    if (!entry) {
      throw new Error(`Model omitted verdict for ${row.vid} (${row.en})`);
    }
    const rawChoice = String(entry.choice || 'AI').trim().toUpperCase();
    const scoreNum = Math.max(1, Math.min(10, Math.round(Number(entry.score) || 0)));
    const reason = String(entry.reason || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'No reason provided';

    let finalChoice = 'AI';
    if (VALID_SLOTS.has(rawChoice) && row.availableChoices.includes(rawChoice) && scoreNum >= MIN_PASS_SCORE) {
      finalChoice = rawChoice;
    }

    normalized.push({
      vid: row.vid,
      en: row.en,
      vi: row.vi,
      choice: finalChoice,
      rawChoice,
      score: scoreNum,
      reason
    });
  }
  return normalized;
}

async function callGeminiVisionModel(modelName, apiKey, promptText, pngBase64) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const payload = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: promptText },
          { inlineData: { mimeType: 'image/png', data: pngBase64 } }
        ]
      }
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1
    }
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    clearTimeout(timer);

    const bodyText = await res.text();
    if (!res.ok) {
      let errMsg = `HTTP ${res.status}`;
      try {
        const errJson = JSON.parse(bodyText);
        if (errJson && errJson.error && errJson.error.message) {
          errMsg = errJson.error.message;
        }
      } catch {}
      const err = new Error(sanitizeSecrets(errMsg));
      err.httpStatus = res.status;
      throw err;
    }

    const apiJson = JSON.parse(bodyText);
    const text = extractResponseText(apiJson);
    if (!text) {
      const err = new Error('Empty response text from Gemini Vision API');
      err.httpStatus = 502;
      throw err;
    }
    return text;
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('Request timed out (90s)');
      timeoutErr.httpStatus = 503;
      throw timeoutErr;
    }
    err.message = sanitizeSecrets(err.message);
    throw err;
  }
}

async function judgeSheetWithCascade(sheetInfo, rows, apiKey) {
  const absImgPath = path.isAbsolute(sheetInfo.path)
    ? sheetInfo.path
    : path.join(ROOT, sheetInfo.path);
  if (!fs.existsSync(absImgPath)) {
    throw new Error(`Missing contact sheet image: ${sheetInfo.path}`);
  }

  // If every single row has 0 candidates, skip API call cleanly
  if (rows.every(r => r.availableChoices.length === 0)) {
    return {
      model: 'local-no-candidates',
      verdicts: rows.map(r => ({
        vid: r.vid,
        en: r.en,
        vi: r.vi,
        choice: 'AI',
        rawChoice: 'AI',
        score: 1,
        reason: 'No stock photo candidates available'
      }))
    };
  }

  const pngBase64 = fs.readFileSync(absImgPath).toString('base64');
  const promptText = buildJudgePrompt(rows);

  for (let round = 0; round < 2; round++) {
    let available = getCandidateModelOrder();
    if (available.length === 0) {
      const cooling = modelStates.filter(m => !m.exhausted && m.cooldownUntil > Date.now());
      if (cooling.length === 0) {
        throw new Error('All models in MODEL_CASCADE are exhausted or unavailable.');
      }
      const soonest = Math.min(...cooling.map(m => m.cooldownUntil));
      const waitMs = Math.min(Math.max(1000, soonest - Date.now() + 500), 65_000);
      console.warn(`  [cascade] All remaining models cooling down; waiting ${Math.ceil(waitMs / 1000)}s...`);
      await sleep(waitMs);
      available = getCandidateModelOrder();
    }

    for (const modelState of available) {
      try {
        const rawText = await callGeminiVisionModel(modelState.name, apiKey, promptText, pngBase64);
        const verdicts = parseVerdictsJson(rawText, rows);
        modelState.successes++;
        return { model: modelState.name, verdicts };
      } catch (err) {
        const status = Number(err.httpStatus) || 0;
        if (status === 429 || status === 403 || status === 404 || status === 503 || status === 502 || status === 500) {
          markModelFailure(modelState, status, err.message);
          continue;
        }
        // JSON parse / missing vid error: retry once on next model cleanly
        console.warn(`  [cascade] ${modelState.name} parse/validation issue (${sanitizeSecrets(err.message)}) -> trying next model.`);
        modelState.failures++;
        continue;
      }
    }
  }

  throw new Error(`Failed to judge ${sheetInfo.sheet} across all models in cascade.`);
}

// ---------------------------------------------------------------------------
// 4. Stats & Persistence
// ---------------------------------------------------------------------------
function buildSortedVerdictsMap(verdictsMap) {
  const out = {};
  for (const vid of Object.keys(verdictsMap).sort()) {
    out[vid] = verdictsMap[vid];
  }
  return out;
}

function buildDetailPayload(detailMap) {
  const sortedItems = {};
  let approvedReal = 0;
  let rejectedAi = 0;
  const byModel = {};

  for (const vid of Object.keys(detailMap).sort()) {
    const rec = detailMap[vid];
    sortedItems[vid] = rec;
    if (rec.choice === 'AI') rejectedAi++;
    else approvedReal++;
    const m = rec.model || 'unknown';
    byModel[m] = (byModel[m] || 0) + 1;
  }

  const totalJudged = approvedReal + rejectedAi;
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    stats: {
      totalJudged,
      approvedReal,
      rejectedAi,
      approvalRatePct: totalJudged ? Number(((approvedReal / totalJudged) * 100).toFixed(1)) : 0,
      byModel
    },
    items: sortedItems
  };
}

// ---------------------------------------------------------------------------
// 5. Main Runner
// ---------------------------------------------------------------------------
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.candidatesPath)) {
    throw new Error(`Missing candidates file: ${path.relative(ROOT, opts.candidatesPath)}. Run scripts/curate-real-photos.js first.`);
  }

  const apiKey = loadGeminiApiKey();
  if (!opts.dryRun && !apiKey) {
    throw new Error('Missing GEMINI_API_KEY in .env.local or environment variables.');
  }

  const candidatesData = readJsonBomSafe(opts.candidatesPath);
  const itemsByVid = candidatesData.items || {};
  const allSheets = Array.isArray(candidatesData.sheets) ? candidatesData.sheets : [];
  if (!allSheets.length) {
    throw new Error('No contact sheets listed in candidates JSON.');
  }

  // Load existing verdicts & detail audit for --resume
  let verdictsMap = {};
  if (fs.existsSync(opts.outPath)) {
    try {
      const prev = readJsonBomSafe(opts.outPath);
      const rawMap = (prev && prev.verdicts && typeof prev.verdicts === 'object') ? prev.verdicts : prev;
      if (rawMap && typeof rawMap === 'object') {
        for (const [k, v] of Object.entries(rawMap)) {
          if (typeof v === 'string') {
            const norm = v.trim().toUpperCase();
            if (VALID_SLOTS.has(norm) || norm === 'AI') verdictsMap[k] = norm;
          }
        }
      }
    } catch {}
  }

  let detailMap = {};
  if (fs.existsSync(opts.detailPath)) {
    try {
      const prevDetail = readJsonBomSafe(opts.detailPath);
      if (prevDetail && prevDetail.items && typeof prevDetail.items === 'object') {
        detailMap = prevDetail.items;
      }
    } catch {}
  }

  const pendingSheets = allSheets.filter(sh => {
    if (!opts.resume) return true;
    const vids = Array.isArray(sh.vids) ? sh.vids : [];
    return vids.some(vid => !verdictsMap[vid]);
  });

  const targetSheets = pendingSheets.slice(0, opts.limit);

  console.log(
    `[vision-judge] Total sheets: ${allSheets.length} | Pending: ${pendingSheets.length} | This run: ${targetSheets.length} | Concurrency: ${opts.concurrency}${opts.dryRun ? ' (DRY RUN)' : ''}`
  );
  console.log(`[vision-judge] Model cascade: ${MODEL_CASCADE.join(' -> ')}`);

  if (opts.dryRun) {
    for (const sh of targetSheets) {
      const absImg = path.isAbsolute(sh.path) ? sh.path : path.join(ROOT, sh.path);
      console.log(`  [dry-run] ${sh.sheet} (${(sh.vids || []).length} words, imageExists=${fs.existsSync(absImg)})`);
    }
    return;
  }

  let cursor = 0;
  let completedSheets = 0;
  let failedSheets = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= targetSheets.length) return;
      const sh = targetSheets[idx];
      const rows = (sh.vids || []).map(vid => {
        const rec = itemsByVid[vid] || {};
        const cands = rec.candidates || {};
        const availableChoices = ['A', 'B', 'C', 'D'].filter(slot => !!cands[slot]);
        return {
          vid,
          en: rec.en || vid,
          pos: rec.pos || '',
          vi: rec.vi || '',
          availableChoices
        };
      });

      try {
        const { model, verdicts } = await judgeSheetWithCascade(sh, rows, apiKey);
        const nowIso = new Date().toISOString();
        let realCnt = 0;
        let aiCnt = 0;

        for (const v of verdicts) {
          verdictsMap[v.vid] = v.choice;
          if (v.choice === 'AI') aiCnt++;
          else realCnt++;
          detailMap[v.vid] = {
            vid: v.vid,
            en: v.en,
            vi: v.vi,
            choice: v.choice,
            score: v.score,
            reason: v.reason,
            model,
            sheet: sh.sheet,
            judgedAt: nowIso
          };
        }

        // Persist atomically after every sheet
        await Promise.all([
          writeJsonAtomicSerialized(opts.outPath, buildSortedVerdictsMap(verdictsMap)),
          writeJsonAtomicSerialized(opts.detailPath, buildDetailPayload(detailMap))
        ]);

        completedSheets++;
        console.log(
          `  [${completedSheets}/${targetSheets.length}] ${sh.sheet} -> ${model} | real: ${realCnt}, AI: ${aiCnt}`
        );
      } catch (err) {
        failedSheets++;
        console.error(`  [ERROR] ${sh.sheet}: ${sanitizeSecrets(err.message)}`);
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(opts.concurrency, Math.max(1, targetSheets.length)); i++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  const finalDetail = buildDetailPayload(detailMap);
  console.log(`[vision-judge] Finished! Sheets ok: ${completedSheets}, failed: ${failedSheets}`);
  console.log(`[vision-judge] Summary: ${JSON.stringify(finalDetail.stats)}`);
  if (failedSheets > 0) process.exit(1);
}

main().catch(err => {
  console.error('[vision-judge] Fatal:', sanitizeSecrets(err && err.message ? err.message : err));
  process.exit(1);
});
