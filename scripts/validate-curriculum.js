// Validation & Content Lint: node scripts/validate-curriculum.js
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const c = require('../data/curriculum.js');
const { hintLeaksAnswer } = require('./generate-practice-days.js');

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
  if (frozenQidCount < 5038) {
    err(`Expected >= 5038 frozen QIDs in data/qid-freeze-map.json, got ${frozenQidCount}`);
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

console.log(
  `days=${c.days.length} (lessons=${c.days.length - nPractice - nExam}, exams=${nExam}, practice=${nPractice}) ` +
  `stages=${c.stages.length} coreVocab=${nv} uniqueVids=${seenVids.size} ` +
  `exercises=${nq} uniqueQids=${allQids.size} frozenQids=${frozenQidCount} evenDayRange=${minEvenQ}-${maxEvenQ} ` +
  `mcExpl=${nMcWithExpl}/${nMcTotal} buildExpl=${nBuildWithExpl}/${nBuildTotal} ` +
  `legacyMap=${legacyMapCount} contentVersion=${c.meta.contentVersion}`
);
console.log(
  errors
    ? `FAILED: ${errors} errors`
    : 'OK: 180 days, 6 stages, 1142 unique core vocab (vid), 0 synthetic vocab, 0 duplicate Odd/Even exercises, 100% unique & frozen qid superset, 100% MC/build explanations, 0 "Lớp 8"/"Grade 7"/"Grade 3", 0 "->", 0 leaked hints'
);
process.exit(errors ? 1 : 0);
