// Validation & Content Lint: node scripts/validate-curriculum.js
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const c = require('../data/curriculum.js');
const { hintLeaksAnswer } = require('./generate-practice-days.js');
const {
  textMatchesVocab,
  getQuestionSearchText,
  COLLISION_OUTLIER_WORDS
} = require('./v9-curriculum-patches.js');
const EngDB = require('../assets/db.js');

let errors = 0;
const err = m => {
  errors++;
  if (errors <= 80) console.log('ERROR:', m);
};

function stripHtml(str) {
  return String(str == null ? '' : str)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function norm(str) {
  return stripHtml(str).replace(/\s+/g, ' ').trim().toLowerCase();
}

function computeVid(en) {
  return 'v_' + crypto.createHash('sha256')
    .update(String(en).trim().toLowerCase())
    .digest('hex')
    .slice(0, 8);
}

// 1. Top-level metadata assertions
if (!c || !Array.isArray(c.days) || c.days.length !== 180) {
  err(`Expected 180 days, got ${c && c.days ? c.days.length : 0}`);
}
if (!Array.isArray(c.stages) || c.stages.length !== 6) {
  err(`Expected 6 stages, got ${c && c.stages ? c.stages.length : 0}`);
}
if (!c.meta || c.meta.version !== '4.0.0' || c.meta.contentVersion !== '4.0.0') {
  err(`Expected meta.version and meta.contentVersion === "4.0.0", got version=${c.meta && c.meta.version}, contentVersion=${c.meta && c.meta.contentVersion}`);
}
if (c.meta.totalVocab !== 1142) {
  err(`Expected meta.totalVocab === 1142, got ${c.meta.totalVocab}`);
}
if (c.meta.syncUrl !== '') {
  err(`syncUrl not empty: ${JSON.stringify(c.meta.syncUrl)}`);
}

// 2. Global hygiene lint: 0 "Lớp 8" / "Grade 8" / "Grade 7" / "Grade 3", 0 ASCII "->", 0 inline style=
const fullJson = JSON.stringify(c);
if (/lớp 8|lop 8|grade 8|grade 7|grade 3/i.test(fullJson)) {
  err('Found forbidden legacy string "Lớp 8", "Grade 8", "Grade 7", or "Grade 3" in curriculum data');
}
if (fullJson.includes('->')) {
  err('Found forbidden ASCII "->" in curriculum data (must use Unicode "→")');
}
if (/\sstyle\s*=/i.test(fullJson)) {
  err('Found forbidden inline style= attribute in curriculum HTML (breaks strict CSP style-src self)');
}

const seenVocabEn = {};
const seenVids = new Set();
const allQids = new Set();
const oddDayByNum = {};
const oddPromptsByDay = {};
const oddBuildAnsByDay = {};
const oddTransAnsByDay = {};

let nv = 0;
let nq = 0;
let nPractice = 0;
let nExam = 0;
let nMcTotal = 0;
let nMcWithExpl = 0;
let nBuildTotal = 0;
let nBuildWithExpl = 0;
let minEvenQ = Infinity;
let maxEvenQ = 0;

// 3. Per-day structural & content lint
c.days.forEach((d, idx) => {
  const expectedDay = idx + 1;
  if (d.day !== expectedDay) err(`Day order mismatch at idx ${idx}: got ${d.day}`);
  if (d.id !== `day-${expectedDay}`) err(`Day ID mismatch on D${d.day}: ${d.id}`);

  const isEven = d.day % 2 === 0;
  if (isEven) {
    if (!d.isPractice) err(`Even Day ${d.day} should have isPractice: true`);
    if (d.reviewOfDay !== d.day - 1) err(`Even Day ${d.day} reviewOfDay=${d.reviewOfDay}, expected ${d.day - 1}`);
    if (!Array.isArray(d.vocab) || d.vocab.length !== 0) {
      err(`Even Day ${d.day} must have vocab: [], got length ${d.vocab ? d.vocab.length : 'none'}`);
    }
    if (!Array.isArray(d.reviewVocabIds) || d.reviewVocabIds.length < 10) {
      err(`Even Day ${d.day} reviewVocabIds too short: ${d.reviewVocabIds ? d.reviewVocabIds.length : 0}`);
    } else {
      const pairedOdd = oddDayByNum[d.reviewOfDay];
      const oddVidSet = new Set((pairedOdd && pairedOdd.vocab || []).map(v => v.vid));
      d.reviewVocabIds.forEach(vid => {
        if (!oddVidSet.has(vid)) {
          err(`Even Day ${d.day} reviewVocabIds contains unknown vid ${vid} not in Day ${d.reviewOfDay}`);
        }
      });
    }
  } else {
    if (d.isPractice) err(`Odd Day ${d.day} should have isPractice: false`);
    oddDayByNum[d.day] = d;
    if (!Array.isArray(d.vocab) || d.vocab.length < 10) {
      err(`Odd Day ${d.day} has too few core vocab: ${d.vocab ? d.vocab.length : 0}`);
    }
    d.vocab.forEach(v => {
      nv++;
      if (!v.vid || !v.en || !v.pos || !v.ipa || !v.vi || !v.example) {
        err(`D${d.day} vocab incomplete: ${JSON.stringify(v)}`);
      }
      const expectedVid = computeVid(v.en);
      if (v.vid !== expectedVid) {
        err(`D${d.day} vocab "${v.en}" vid mismatch: got ${v.vid}, expected ${expectedVid}`);
      }
      if (seenVids.has(v.vid)) err(`D${d.day} duplicate vid ${v.vid} ("${v.en}")`);
      seenVids.add(v.vid);

      const k = v.en.trim().toLowerCase();
      (seenVocabEn[k] = seenVocabEn[k] || []).push(d.day);
    });
  }

  if (d.isPractice) nPractice++;
  if (d.isExam) {
    nExam++;
    if (d.dialogue !== null) err(`Exam Day ${d.day} should have dialogue: null`);
  } else if (!d.dialogue || !Array.isArray(d.dialogue.lines) || d.dialogue.lines.length < 4) {
    err(`Non-exam Day ${d.day} missing dialogue lines`);
  }

  const e = d.exercises;
  const intraDayPrompts = new Set();
  const checkQid = (q, label) => {
    if (!q.qid || !/^q_[0-9a-f]{8}(_\d+)?$/.test(q.qid)) {
      err(`D${d.day} ${label} invalid qid: ${q.qid}`);
    } else if (allQids.has(q.qid)) {
      err(`D${d.day} ${label} duplicate qid: ${q.qid}`);
    } else {
      allQids.add(q.qid);
    }
  };

  if (!isEven) {
    oddPromptsByDay[d.day] = new Set();
    oddBuildAnsByDay[d.day] = new Set();
    oddTransAnsByDay[d.day] = new Set();
  }

  const dayQStart = nq;

  // MC checks
  e.multipleChoice.forEach((q, i) => {
    nq++;
    nMcTotal++;
    checkQid(q, `MC${i}`);
    if (!Array.isArray(q.options) || q.options.length < 2) err(`D${d.day} MC${i} missing options`);
    if (!q.options.includes(q.answer)) err(`D${d.day} MC${i} answer "${q.answer}" not in options`);
    if (new Set(q.options.map(o => o.trim().toLowerCase())).size !== q.options.length) {
      err(`D${d.day} MC${i} duplicate options: ${JSON.stringify(q.options)}`);
    }
    if (q.options.some(o => /\(form \d+\)|^Option \d+$/i.test(o))) {
      err(`D${d.day} MC${i} synthetic fallback option: ${JSON.stringify(q.options)}`);
    }
    if (q.explanation && q.explanation.trim()) nMcWithExpl++;
    else err(`D${d.day} MC${i} missing explanation`);

    const pKey = norm(q.q);
    if (intraDayPrompts.has(pKey)) err(`D${d.day} MC${i} intra-day duplicate prompt`);
    intraDayPrompts.add(pKey);

    if (!isEven) {
      oddPromptsByDay[d.day].add(pKey);
    } else {
      if (oddPromptsByDay[d.reviewOfDay].has(pKey)) {
        err(`D${d.day} MC${i} duplicates Odd Day ${d.reviewOfDay} prompt: "${q.q}"`);
      }
      // Paradigm lint: if an Even Day MC prompt still has a single-verb parenthetical hint like "(verb)",
      // make sure no option introduces an unrelated verb stem
      const vm = /___\s*\(([a-z]+)\)/i.exec(q.q);
      if (vm) {
        const stem = vm[1].toLowerCase().slice(0, 3);
        const badOpt = q.options.find(o => !o.toLowerCase().includes(stem));
        if (badOpt) {
          err(`D${d.day} MC${i} distractor "${badOpt}" mismatches verb hint (${vm[1]})`);
        }
      }
    }
  });

  // fillBlank & review checks
  [
    ...e.fillBlank.map((q, i) => ['fillBlank', i, q]),
    ...e.review.map((q, i) => ['review', i, q])
  ].forEach(([t, i, q]) => {
    nq++;
    checkQid(q, `${t}${i}`);
    const b = (q.sentence.match(/___/g) || []).length;
    if (b < 1) err(`D${d.day} ${t}${i} no blank`);
    if (!q.answer || !q.hint) err(`D${d.day} ${t}${i} missing answer/hint`);
    if (b > 1) {
      if (b !== 2) err(`D${d.day} ${t}${i} ${b} blanks`);
      if (!q.alternatives || !q.alternatives.length) err(`D${d.day} ${t}${i} multi-blank w/o alternatives`);
    }

    const pKey = norm(q.sentence);
    if (intraDayPrompts.has(pKey)) err(`D${d.day} ${t}${i} intra-day duplicate prompt`);
    intraDayPrompts.add(pKey);

    if (!isEven) {
      oddPromptsByDay[d.day].add(pKey);
    } else {
      if (oddPromptsByDay[d.reviewOfDay].has(pKey)) {
        err(`D${d.day} ${t}${i} duplicates Odd Day ${d.reviewOfDay}: "${q.sentence}"`);
      }
      if (hintLeaksAnswer(q.hint, q.answer)) {
        err(`D${d.day} ${t}${i} hint leaks answer "${q.answer}": "${q.hint}"`);
      }
    }
  });

  // sentenceBuild checks
  e.sentenceBuild.forEach((q, i) => {
    nq++;
    nBuildTotal++;
    checkQid(q, `build${i}`);
    if (q.words.slice().sort().join('|') !== q.answer.split(/\s+/).filter(Boolean).sort().join('|')) {
      err(`D${d.day} build${i} token mismatch`);
    }
    if (q.explanation && q.explanation.trim()) nBuildWithExpl++;
    else err(`D${d.day} build${i} missing explanation`);

    const aKey = norm(q.answer);
    if (intraDayPrompts.has(aKey)) err(`D${d.day} build${i} intra-day duplicate`);
    intraDayPrompts.add(aKey);

    if (!isEven) {
      oddPromptsByDay[d.day].add(aKey);
      oddBuildAnsByDay[d.day].add(aKey);
    } else {
      if (oddBuildAnsByDay[d.reviewOfDay].has(aKey) || oddPromptsByDay[d.reviewOfDay].has(aKey)) {
        err(`D${d.day} build${i} duplicates Odd Day ${d.reviewOfDay}: "${q.answer}"`);
      }
      if (!q.vi || !q.vi.trim()) err(`D${d.day} build${i} missing vi`);
    }
  });

  // transformation checks
  e.transformation.forEach((q, i) => {
    nq++;
    checkQid(q, `trans${i}`);
    if (!q.hint || !q.answer || !q.sentence) err(`D${d.day} trans${i} missing fields`);
    if (norm(q.sentence) === norm(q.answer)) err(`D${d.day} trans${i} sentence equals answer`);

    const pKey = norm(q.sentence);
    const aKey = norm(q.answer);
    if (intraDayPrompts.has(pKey)) err(`D${d.day} trans${i} intra-day duplicate prompt`);
    intraDayPrompts.add(pKey);

    if (!isEven) {
      oddPromptsByDay[d.day].add(pKey);
      oddTransAnsByDay[d.day].add(aKey);
    } else {
      if (oddPromptsByDay[d.reviewOfDay].has(pKey) || oddTransAnsByDay[d.reviewOfDay].has(aKey)) {
        err(`D${d.day} trans${i} duplicates Odd Day ${d.reviewOfDay}: "${q.sentence}" -> "${q.answer}"`);
      }
    }
  });

  const dayQCount = nq - dayQStart;
  if (isEven) {
    minEvenQ = Math.min(minEvenQ, dayQCount);
    maxEvenQ = Math.max(maxEvenQ, dayQCount);
    if (dayQCount < 16 || dayQCount > 20) {
      err(`Even Day ${d.day} has ${dayQCount} exercises (expected 16–20): mc=${e.multipleChoice.length}, fill=${e.fillBlank.length}, build=${e.sentenceBuild.length}, trans=${e.transformation.length}, rev=${e.review.length}`);
    }
  }
});

if (nPractice !== 90) err(`Expected 90 practice days, got ${nPractice}`);
if (nExam !== 18) err(`Expected 18 milestone exam days, got ${nExam}`);
if (nv !== 1142) err(`Expected 1142 core vocab items, got ${nv}`);
if (Object.keys(seenVocabEn).length !== 1142) err(`Expected 1142 unique core vocab strings, got ${Object.keys(seenVocabEn).length}`);
Object.keys(seenVocabEn).filter(k => seenVocabEn[k].length > 1).forEach(k => err(`duplicate vocab "${k}" on days ${seenVocabEn[k]}`));

// 4. Verify data/legacy-id-map.json
const legacyMapPath = path.join(__dirname, '..', 'data', 'legacy-id-map.json');
let legacyMapCount = 0;
if (!fs.existsSync(legacyMapPath)) {
  err('Missing data/legacy-id-map.json');
} else {
  const lmap = JSON.parse(fs.readFileSync(legacyMapPath, 'utf8'));
  const entries = Object.entries(lmap);
  legacyMapCount = entries.length;
  if (legacyMapCount < 3240) {
    err(`Expected >= 3240 legacy ID mappings (all surviving Odd Day questions), got ${legacyMapCount}`);
  }
  for (const [lid, qid] of entries) {
    if (!/^d\d+-(mc|fill|build|trans|review)-\d+$/.test(lid)) {
      err(`Invalid legacyId key in legacy-id-map.json: ${lid}`);
    }
    if (!allQids.has(qid)) {
      err(`legacy-id-map.json maps ${lid} -> ${qid}, which does not exist in curriculum.js`);
    }
  }
}

// 5. QID-superset regression check against data/qid-freeze-map.json
const qidFreezePath = path.join(__dirname, '..', 'data', 'qid-freeze-map.json');
let frozenQidCount = 0;
if (!fs.existsSync(qidFreezePath)) {
  err('Missing data/qid-freeze-map.json');
} else {
  const freezeMap = JSON.parse(fs.readFileSync(qidFreezePath, 'utf8'));
  const freezeEntries = Object.entries(freezeMap || {});
  frozenQidCount = freezeEntries.length;
  if (frozenQidCount !== 5038 || allQids.size !== 5038) {
    err(`Expected exact 5038 frozen QIDs in data/qid-freeze-map.json and curriculum.js, got freeze=${frozenQidCount}, curriculum=${allQids.size}`);
  }
  const seenFrozenQids = new Set();
  for (const [slotKey, frozenQid] of freezeEntries) {
    if (!/^\d+:(mc|fill|build|trans|review):\d+$/.test(slotKey)) {
      err(`Invalid slot key in qid-freeze-map.json: ${slotKey}`);
    }
    if (!/^q_[0-9a-f]{8}(_\d+)?$/.test(String(frozenQid))) {
      err(`Invalid frozen qid in qid-freeze-map.json for ${slotKey}: ${frozenQid}`);
    }
    if (seenFrozenQids.has(frozenQid)) {
      err(`Duplicate frozen qid in qid-freeze-map.json: ${frozenQid}`);
    }
    seenFrozenQids.add(frozenQid);
    if (!allQids.has(frozenQid)) {
      err(`QID regression: frozen qid ${frozenQid} (${slotKey}) is missing from data/curriculum.js`);
    }
  }
}

// 6. v9 Gate: Verify data/qid-revisions.json validity & d.qidRev / c.qidRevisions parity
const qidRevPath = path.join(__dirname, '..', 'data', 'qid-revisions.json');
let qidRevCount = 0;
const qidToDayMap = new Map();
const PART_MAP = [
  ['multipleChoice', 'mc'],
  ['fillBlank', 'fill'],
  ['sentenceBuild', 'build'],
  ['transformation', 'trans'],
  ['review', 'review']
];
c.days.forEach(d => {
  for (const [field, part] of PART_MAP) {
    (d.exercises[field] || []).forEach(q => {
      qidToDayMap.set(q.qid, { day: d.day, part, q });
    });
  }
});

if (!fs.existsSync(qidRevPath)) {
  err('Missing data/qid-revisions.json');
} else {
  const revObj = JSON.parse(fs.readFileSync(qidRevPath, 'utf8'));
  const entries = Object.entries(revObj || {});
  qidRevCount = entries.length;
  if (qidRevCount < 7) {
    err(`Expected >= 7 registered QID revisions in data/qid-revisions.json, got ${qidRevCount}`);
  }
  for (const [qid, rec] of entries) {
    if (!rec || typeof rec !== 'object') {
      err(`Invalid revision record for ${qid} in data/qid-revisions.json`);
      continue;
    }
    if (rec.qid !== qid || !Number.isInteger(rec.rev) || rec.rev < 2 || !rec.reason || typeof rec.reason !== 'string') {
      err(`Malformed revision fields on ${qid}: ${JSON.stringify(rec)}`);
    }
    const located = qidToDayMap.get(qid);
    if (!located) {
      err(`qid-revisions.json references non-existent qid ${qid}`);
    } else {
      if (rec.day !== located.day) {
        err(`qid-revisions.json day mismatch for ${qid}: got ${rec.day}, actual ${located.day}`);
      }
      const dayObj = c.days[located.day - 1];
      if (!dayObj.qidRev || dayObj.qidRev[qid] !== rec.rev) {
        err(`Day ${located.day} missing d.qidRev[${qid}] === ${rec.rev}`);
      }
    }
  }
}

// 7. v9 Gates: titleShort <= 48, Set A/B tiers, practiceCoreQids (>= 80% core vocab coverage),
//    {en,vi} TTS hygiene, 100% build.vi, grammar word budgets, 0 stale 90-day refs, 0 ___ hints, 0 Even-Fill option leaks, 0 em-dashes/emojis
function wordCount(str) {
  const t = stripHtml(str);
  return t ? t.split(/\s+/).filter(Boolean).length : 0;
}

function findFirstParenAfterBlank(sentence) {
  const blankIdx = String(sentence || '').indexOf('___');
  if (blankIdx === -1) return null;
  let start = -1;
  for (let i = blankIdx + 3; i < sentence.length; i++) {
    if (/\s/.test(sentence[i])) continue;
    if (sentence[i] === '(') start = i;
    break;
  }
  if (start === -1) return null;
  let depth = 0;
  for (let i = start; i < sentence.length; i++) {
    if (sentence[i] === '(') depth++;
    else if (sentence[i] === ')') {
      depth--;
      if (depth === 0) return sentence.slice(start + 1, i);
    }
  }
  return null;
}

if (/\u2014/.test(fullJson)) {
  err('Found forbidden em-dash (U+2014) in curriculum.js');
}
if (/\s\u2013\s/.test(fullJson)) {
  err('Found forbidden spaced en-dash (U+2013 with spaces) in curriculum.js');
}
if (/\p{Extended_Pictographic}/u.test(fullJson)) {
  err('Found forbidden decorative emoji / Extended_Pictographic character in curriculum.js');
}
if (/lộ trình 90 ngày|cán đích ngày 90|completing day 90|tổng đúc kết lộ trình 90|ninety-day curriculum|30-day grammar master sheet/i.test(fullJson)) {
  err('Found stale 90-day / 30-day graduation or master-sheet string in curriculum.js');
}

const d99Title = (c.days[98] && c.days[98].title) || '';
const d119Title = (c.days[118] && c.days[118].title) || '';
if (/tổng kết chặng 5/i.test(d99Title) || !/tổng kết chặng 5/i.test(d119Title)) {
  err(`Day 99 vs Day 119 Stage-5 finale title collision not resolved: D99="${d99Title}", D119="${d119Title}"`);
}

let minOddCoreCov = 100;
const oddCoreCovList = [];

c.days.forEach(d => {
  // 7a. titleShort <= 48
  if (!d.titleShort || typeof d.titleShort !== 'string' || d.titleShort.trim().length === 0 || d.titleShort.length > 48) {
    err(`D${d.day} invalid titleShort (len=${d.titleShort ? d.titleShort.length : 0}): "${d.titleShort}"`);
  }

  // 7b. Grammar examples {en, vi} & zero Vietnamese chars in ex.en + grammar word count + sanitizer check
  const g = d.grammar || {};
  if (!Array.isArray(g.examples) || g.examples.length < 2) {
    err(`D${d.day} grammar.examples must have >= 2 bilingual items`);
  } else {
    g.examples.forEach((ex, i) => {
      if (!ex || typeof ex !== 'object' || typeof ex.en !== 'string' || typeof ex.vi !== 'string' || !ex.en.trim() || !ex.vi.trim()) {
        err(`D${d.day} grammar.examples[${i}] must be non-empty { en, vi } object`);
      } else if (/[À-ỹ]/.test(stripHtml(ex.en))) {
        err(`D${d.day} grammar.examples[${i}].en leaks Vietnamese characters to English TTS: "${ex.en}"`);
      }
    });
  }

  const gWc = wordCount(g.explanation || '');
  if (d.isPractice && gWc > 90) {
    err(`Even Day ${d.day} grammar.explanation exceeds 90-word cheat-sheet cap (${gWc}w)`);
  }
  if (!d.isPractice && gWc > 140) {
    err(`Odd Day ${d.day} grammar.explanation exceeds 140-word formula cap (${gWc}w)`);
  }
  if (d.day === 83 && !(g.explanation || '').includes('<s>which emit</s>')) {
    err('Day 83 grammar.explanation must preserve <s>which emit</s> strikethrough contrast');
  }
  if (EngDB && typeof EngDB.sanitizeCurriculumHtml === 'function') {
    const san = EngDB.sanitizeCurriculumHtml(g.explanation || '').replace(/&gt;/g, '>').replace(/&lt;/g, '<');
    if (san !== (g.explanation || '')) {
      err(`D${d.day} grammar.explanation is modified by EngDB.sanitizeCurriculumHtml`);
    }
  }

  // 7c. 100% sentenceBuild q.vi across all 180 days (including S1-S4 Odd days)
  d.exercises.sentenceBuild.forEach((q, i) => {
    if (!q.vi || !q.vi.trim()) {
      err(`D${d.day} sentenceBuild[${i}] (${q.qid}) missing Vietnamese prompt q.vi`);
    }
  });

  // 7d. Hints hygiene: 0 censored ___, 0 generic Odd fill/review hints, 0 Even-Fill 3-option leaks
  [...d.exercises.fillBlank, ...d.exercises.review, ...d.exercises.transformation].forEach(q => {
    if (q.hint && q.hint.includes('___')) {
      err(`D${d.day} (${q.qid}) hint contains censored ___: "${q.hint}"`);
    }
  });

  if (d.isPractice) {
    d.exercises.fillBlank.forEach((q, i) => {
      const inner = findFirstParenAfterBlank(q.sentence);
      if (inner && inner.includes(' / ')) {
        const parts = inner.split('/').map(s => s.trim()).filter(Boolean);
        if (!(parts.length === 2 && /^not$/i.test(parts[0]))) {
          err(`Even Day ${d.day} fillBlank[${i}] (${q.qid}) still leaks slash choices in parens: "${q.sentence}"`);
        }
      }
    });
  } else {
    [...d.exercises.fillBlank, ...d.exercises.review].forEach((q, i) => {
      if (/^Chia hoặc chọn dạng đúng|^Điền từ\/cụm từ phù hợp/i.test(q.hint || '')) {
        err(`Odd Day ${d.day} (${q.qid}) still has generic placeholder hint: "${q.hint}"`);
      }
    });
  }

  // 7e. Stale Stage 5-6 Day/Ngày citation gate (Opus P0-8)
  if (d.day >= 61) {
    const textsToCheck = [
      d.dailyGoal,
      g.point,
      g.explanation,
      g.memoryTip,
      ...d.exercises.multipleChoice.map(q => q.explanation),
      ...d.exercises.fillBlank.map(q => q.hint),
      ...d.exercises.transformation.map(q => q.hint),
      ...d.exercises.review.map(q => q.hint)
    ].filter(Boolean);

    for (const txt of textsToCheck) {
      if (/\bDay\s+(?:3[1-9]|[4-8]\d|90)\b/.test(txt)) {
        err(`D${d.day} retains stale pre-expansion English "Day 31..90" citation: "${txt.slice(0, 90)}"`);
      }
      const reVi = /\bNgày\s+(\d{1,3})\b(?!\s*(?:tháng|[–-]\s*\d))/g;
      let m;
      while ((m = reVi.exec(txt)) !== null) {
        const cited = Number(m[1]);
        if (cited > d.day || cited < 1) {
          err(`D${d.day} cites future or out-of-range "Ngày ${m[1]}": "${txt.slice(0, 90)}"`);
        }
      }
    }
  }

  // 7f. Set A ('core') / Set B ('extended') vocab tiers & practiceCoreQids / examCoreQids
  if (!d.isPractice) {
    const coreVocab = d.vocab.filter(v => v.tier === 'core');
    const extVocab = d.vocab.filter(v => v.tier === 'extended');
    if (coreVocab.length + extVocab.length !== d.vocab.length) {
      err(`D${d.day} vocab missing tier='core'|'extended' tags`);
    }
    if (coreVocab.length < 7 || coreVocab.length > 8) {
      err(`D${d.day} Set A core vocab count=${coreVocab.length}, expected 7..8`);
    }
    d.vocab.forEach(v => {
      if (COLLISION_OUTLIER_WORDS.has(v.en.trim().toLowerCase()) && v.tier !== 'extended') {
        err(`D${d.day} C1/C2 outlier "${v.en}" must be demoted to tier='extended'`);
      }
    });

    const dayQById = new Map();
    for (const [field, part] of PART_MAP) {
      (d.exercises[field] || []).forEach(q => dayQById.set(q.qid, { part, q }));
    }

    if (d.isExam) {
      const expectedExamCore = dayQById.size > 34 ? 32 : 34;
      if (!Array.isArray(d.practiceCoreQids) || d.practiceCoreQids.length !== expectedExamCore) {
        err(`Exam Day ${d.day} practiceCoreQids length=${d.practiceCoreQids ? d.practiceCoreQids.length : 0}, expected ${expectedExamCore}`);
      }
      if (!Array.isArray(d.examCoreQids) || d.examCoreQids.length !== expectedExamCore) {
        err(`Exam Day ${d.day} examCoreQids length=${d.examCoreQids ? d.examCoreQids.length : 0}, expected ${expectedExamCore}`);
      }
    } else {
      if (!Array.isArray(d.practiceCoreQids) || d.practiceCoreQids.length !== 14) {
        err(`Odd Lesson Day ${d.day} practiceCoreQids length=${d.practiceCoreQids ? d.practiceCoreQids.length : 0}, expected 14`);
      } else {
        const partCounts = { mc: 0, fill: 0, build: 0, trans: 0, review: 0 };
        const coveredCore = new Set();
        for (const qid of d.practiceCoreQids) {
          const hit = dayQById.get(qid);
          if (!hit) {
            err(`D${d.day} practiceCoreQids contains unknown qid ${qid}`);
            continue;
          }
          partCounts[hit.part]++;
          const qt = getQuestionSearchText(hit.part, hit.q);
          coreVocab.forEach(cv => { if (textMatchesVocab(qt, cv)) coveredCore.add(cv.vid); });
        }
        if (partCounts.mc !== 4 || partCounts.fill !== 3 || partCounts.build !== 3 || partCounts.trans !== 2 || partCounts.review !== 2) {
          err(`D${d.day} practiceCoreQids quota mismatch: ${JSON.stringify(partCounts)}`);
        }
        const covPct = Math.round((coveredCore.size / coreVocab.length) * 1000) / 10;
        oddCoreCovList.push(covPct);
        if (covPct < minOddCoreCov) minOddCoreCov = covPct;
        if (covPct < 80) {
          err(`D${d.day} practiceCoreQids Set-A core vocab coverage=${covPct}% (< 80% gate)`);
        }
      }
    }
  }
});

oddCoreCovList.sort((a, b) => a - b);
const medianCoreCov = oddCoreCovList.length ? oddCoreCovList[Math.floor(oddCoreCovList.length / 2)] : 0;

console.log(
  `days=${c.days.length} (lessons=${c.days.length - nPractice - nExam}, exams=${nExam}, practice=${nPractice}) ` +
  `stages=${c.stages.length} coreVocab=${nv} uniqueVids=${seenVids.size} ` +
  `exercises=${nq} uniqueQids=${allQids.size} frozenQids=${frozenQidCount} qidRevisions=${qidRevCount} evenDayRange=${minEvenQ}-${maxEvenQ} ` +
  `oddCoreCovMin=${minOddCoreCov}% oddCoreCovMed=${medianCoreCov}% ` +
  `mcExpl=${nMcWithExpl}/${nMcTotal} buildExpl=${nBuildWithExpl}/${nBuildTotal} ` +
  `legacyMap=${legacyMapCount} contentVersion=${c.meta.contentVersion}`
);
console.log(
  errors
    ? `FAILED: ${errors} errors`
    : 'OK: 180 days, 6 stages, 1142 unique vids (Set A/B tiered), 5038/5038 frozen qids, qid-revisions verified, titleShort<=48, practiceCoreQids>=80% core vocab, 0 VI TTS leaks, 0 censored/leaked hints, 0 stale 90-day refs, 0 em-dashes/emojis'
);
process.exit(errors ? 1 : 0);
