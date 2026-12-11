const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const {
  applyV9CurriculumPatches,
  serializeCurriculumJs
} = require('./v9-curriculum-patches.js');

const extractedPath = path.join(__dirname, 'extracted-s1-s15.json');
if (!fs.existsSync(extractedPath)) {
  const fallbackOutFile = path.join(__dirname, '..', 'data', 'curriculum.js');
  if (!fs.existsSync(fallbackOutFile)) {
    throw new Error('Missing both scripts/extracted-s1-s15.json and data/curriculum.js; cannot build curriculum.');
  }
  delete require.cache[require.resolve(fallbackOutFile)];
  const existingCur = require(fallbackOutFile);
  applyV9CurriculumPatches(existingCur);
  const patchedJs = serializeCurriculumJs(existingCur);
  fs.writeFileSync(fallbackOutFile, patchedJs, 'utf8');
  console.log(`Re-applied v9 curriculum patches idempotently to ${fallbackOutFile} (extracted-s1-s15.json not present).`);
  process.exit(0);
}

const extractedS1toS15 = JSON.parse(
  fs.readFileSync(extractedPath, 'utf8')
);
const enrichments = require('./data-s1-s15-enrichments.js');
const days16to23 = require('./data-s16-s23.js');
const days24to30 = require('./data-s24-s30.js');
const days31to50 = require('./data-s31-s50.js');
const days51to70 = require('./data-s51-s70.js');
const days71to90 = require('./data-s71-s90.js');
const {
  createPracticeDay,
  resetPracticeGeneratorState
} = require('./generate-practice-days.js');
const { deduplicateBaseDaysVocab } = require('./practice-day-engine.js');
const {
  MC_EXPLANATIONS_BY_BASE_DAY,
  buildSentenceBuildExplanation
} = require('./mc-explanations-s1-s30.js');

const CONTENT_VERSION = '4.0.0';

function range(start, end) {
  const arr = [];
  for (let i = start; i <= end; i++) arr.push(i);
  return arr;
}

const STAGES = [
  {
    stage: 1,
    id: 1,
    number: 1,
    cefr: "A1",
    name: "Nền tảng A1 (Foundation)",
    nameEn: "A1 Foundation",
    dayRange: "Days 1–14",
    days: range(1, 14),
    description: "Làm chủ 6 thì cốt lõi trong tiếng Anh, động từ chỉ sở thích (V-ing / to V) và cấu trúc so sánh hơn, so sánh nhất kèm ngày bài tập thực hành xen kẽ."
  },
  {
    stage: 2,
    id: 2,
    number: 2,
    cefr: "A2",
    name: "Xây dựng câu A2 (Building Blocks)",
    nameEn: "A2 Building Blocks",
    dayRange: "Days 15–30",
    days: range(15, 30),
    description: "Sử dụng chuẩn xác mạo từ (a/an/the), từ để hỏi, câu hỏi đuôi, câu đơn/ghép/phức, động từ khuyết thiếu và câu điều kiện loại 1 & 2."
  },
  {
    stage: 3,
    id: 3,
    number: 3,
    cefr: "A2+",
    name: "Cầu nối trung cấp A2+ (Intermediate Bridge)",
    nameEn: "A2+ Intermediate Bridge",
    dayRange: "Days 31–46",
    days: range(31, 46),
    description: "Chuyển đổi linh hoạt thể bị động (Passive Voice), câu tường thuật (Reported Speech), thì tương lai tiếp diễn, suy đoán và cấu trúc Used to."
  },
  {
    stage: 4,
    id: 4,
    number: 4,
    cefr: "B1",
    name: "Làm chủ B1 (B1 Mastery)",
    nameEn: "B1 Mastery",
    dayRange: "Days 47–60",
    days: range(47, 60),
    description: "Vận dụng tự nhiên các cụm động từ (Phrasal Verbs), danh động từ nâng cao, lượng từ, giới từ, câu cảm thán và cấu trúc cầu khiến."
  },
  {
    stage: 5,
    id: 5,
    number: 5,
    cefr: "B1+",
    name: "Bứt phá Trung cấp B1+ (Upper-Intermediate)",
    nameEn: "B1+ Upper-Intermediate",
    dayRange: "Days 61–120",
    days: range(61, 120),
    description: "Chinh phục quá khứ hoàn thành, câu điều kiện loại 3 & hỗn hợp, mệnh đề quan hệ rút gọn, phân từ, câu chẻ, đảo ngữ và thức giả định."
  },
  {
    stage: 6,
    id: 6,
    number: 6,
    cefr: "B2",
    name: "Tinh thông Học thuật B2 (Academic Mastery)",
    nameEn: "B2 Academic Mastery",
    dayRange: "Days 121–180",
    days: range(121, 180),
    description: "Làm chủ ngữ pháp học thuật B2: danh từ hóa (Nominalization), ngôn ngữ rào đón (Hedging), liên từ học thuật, sự hòa hợp chủ-vị phức tạp và tổng hợp câu đa mệnh đề."
  }
];

function cleanExplanationHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/class="eng-formula-box"/g, 'class="eng-formula-box formula"')
    .replace(/<span\s+style="color:var\(--eng-primary\)"\s*>/gi, '<span class="eng-formula-highlight">')
    .replace(/\s+style="[^"]*"/gi, '')
    .replace(/[\u{1F4CC}\u{1F517}\u{1F4A1}\u{1F50A}\u{1F525}]/gu, '')
    .replace(/Mẹo thi Lớp 8\s*:/gi, 'Mẹo ghi nhớ nhanh:')
    .replace(/\bin Grade 7\b/gi, 'last year')
    .replace(/\bwe were in Grade 3\b/gi, 'we were children')
    .replace(/\b(Lớp 8|Grade 8|Grade 7|Grade 3)\b/gi, 'nền tảng')
    .replace(/➔/g, '→')
    .replace(/->/g, '→')
    .trim();
}

function cleanText(str) {
  if (str == null) return '';
  return String(str)
    .replace(/[\u{1F4CC}\u{1F517}\u{1F4A1}\u{1F50A}\u{1F525}]/gu, '')
    .replace(/Mẹo thi Lớp 8\s*:/gi, 'Mẹo ghi nhớ nhanh:')
    .replace(/\bin Grade 7\b/gi, 'last year')
    .replace(/\bwe were in Grade 3\b/gi, 'we were children')
    .replace(/\b(Lớp 8|Grade 8|Grade 7|Grade 3)\b/gi, 'nền tảng')
    .replace(/➔/g, '→')
    .replace(/->/g, '→')
    .trim();
}

function normForId(str) {
  return String(str == null ? '' : str)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/->|➔/g, '→')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normForLegacyMatch(str) {
  return normForId(str).replace(/·/g, '-');
}

function computeVid(en) {
  return 'v_' + crypto.createHash('sha256')
    .update(String(en).trim().toLowerCase())
    .digest('hex')
    .slice(0, 8);
}

function computeBaseQid(day, part, prompt, answer) {
  const payload = `${day}|${part}|${normForId(prompt)}|${normForId(answer)}`;
  return 'q_' + crypto.createHash('sha256')
    .update(payload)
    .digest('hex')
    .slice(0, 8);
}

const PART_SPECS = [
  ['multipleChoice', 'mc', q => q.q, q => q.answer],
  ['fillBlank', 'fill', q => q.sentence, q => q.answer],
  ['sentenceBuild', 'build', q => q.answer, q => q.answer],
  ['transformation', 'trans', q => q.sentence, q => q.answer],
  ['review', 'review', q => q.sentence, q => q.answer]
];

// Capture v3 positional IDs BEFORE overwriting data/curriculum.js
const outDir = path.join(__dirname, '..', 'data');
const outFile = path.join(outDir, 'curriculum.js');
const legacyMapFile = path.join(outDir, 'legacy-id-map.json');
const qidFreezeFile = path.join(outDir, 'qid-freeze-map.json');

let qidFreezeMap = {};
if (fs.existsSync(qidFreezeFile)) {
  try {
    qidFreezeMap = JSON.parse(fs.readFileSync(qidFreezeFile, 'utf8')) || {};
  } catch (err) {
    console.warn('Warning: could not read data/qid-freeze-map.json:', err.message);
    qidFreezeMap = {};
  }
}

function captureLegacyV3Snapshot() {
  if (!fs.existsSync(outFile)) return null;
  try {
    delete require.cache[require.resolve(outFile)];
    const prev = require(outFile);
    const prevVer = prev && prev.meta && (prev.meta.contentVersion || prev.meta.version);
    if (!prev || !Array.isArray(prev.days) || (prevVer && !String(prevVer).startsWith('3.'))) {
      return null;
    }
    const entries = [];
    for (const d of prev.days) {
      if (!d || !d.exercises) continue;
      for (const [field, part, getP, getA] of PART_SPECS) {
        const list = Array.isArray(d.exercises[field]) ? d.exercises[field] : [];
        list.forEach((q, idx) => {
          entries.push({
            legacyId: `d${d.day}-${part}-${idx}`,
            day: d.day,
            part,
            normPrompt: normForLegacyMatch(getP(q)),
            normAnswer: normForLegacyMatch(getA(q))
          });
        });
      }
    }
    return entries;
  } catch (err) {
    console.warn('Warning: could not read existing data/curriculum.js for legacy snapshot:', err.message);
    return null;
  }
}

const v3Snapshot = captureLegacyV3Snapshot();
let existingLegacyMap = null;
if (!v3Snapshot && fs.existsSync(legacyMapFile)) {
  try {
    existingLegacyMap = JSON.parse(fs.readFileSync(legacyMapFile, 'utf8'));
  } catch (err) {
    existingLegacyMap = null;
  }
}

function stageForBaseDay(baseDay) {
  if (baseDay <= 7) return { stage: 1, cefr: "A1", stageName: "A1 Foundation" };
  if (baseDay <= 15) return { stage: 2, cefr: "A2", stageName: "A2 Building Blocks" };
  if (baseDay <= 23) return { stage: 3, cefr: "A2+", stageName: "A2+ Intermediate Bridge" };
  if (baseDay <= 30) return { stage: 4, cefr: "B1", stageName: "B1 Mastery" };
  if (baseDay <= 60) return { stage: 5, cefr: "B1+", stageName: "B1+ Upper-Intermediate" };
  return { stage: 6, cefr: "B2", stageName: "B2 Academic Mastery" };
}

function stageForDay(day) {
  if (day <= 14) return { stage: 1, cefr: "A1", stageName: "A1 Foundation" };
  if (day <= 30) return { stage: 2, cefr: "A2", stageName: "A2 Building Blocks" };
  if (day <= 46) return { stage: 3, cefr: "A2+", stageName: "A2+ Intermediate Bridge" };
  if (day <= 60) return { stage: 4, cefr: "B1", stageName: "B1 Mastery" };
  if (day <= 120) return { stage: 5, cefr: "B1+", stageName: "B1+ Upper-Intermediate" };
  return { stage: 6, cefr: "B2", stageName: "B2 Academic Mastery" };
}

function defaultHintForFill(sentence, answer) {
  const m = /\(([^)]+)\)/.exec(sentence);
  if (m) return `Chia hoặc chọn dạng đúng dựa theo gợi ý (${m[1]})`;
  return `Điền từ/cụm từ phù hợp vào chỗ trống`;
}

function defaultHintForTrans(sentence) {
  const m = /\(([^)]+)\)\s*$/.exec(sentence);
  if (m) return `Viết lại câu sao cho nghĩa không đổi, sử dụng từ gợi ý "${m[1]}"`;
  return `Viết lại câu sao cho nghĩa không đổi`;
}

function enrichFillItem(q, day) {
  const item = {
    sentence: cleanText(q.sentence),
    answer: cleanText(q.answer),
    hint: cleanText(q.hint || defaultHintForFill(q.sentence, q.answer))
  };
  if (q.alternatives) item.alternatives = q.alternatives.map(cleanText);
  if (item.answer === 'x') {
    item.alternatives = Array.from(new Set([...(item.alternatives || []), 'no article', 'rỗng', 'none', 'Ø']));
  }
  if (item.answer === 'farther') {
    item.alternatives = Array.from(new Set([...(item.alternatives || []), 'further']));
  }
  if (item.sentence.includes("You ___ (should/mustn't) watch TV so close") && item.answer === "shouldn't") {
    item.sentence = "You ___ (shouldn't/have to) watch TV so close to the screen.";
    item.hint = "Lời khuyên không nên làm gì (shouldn't)";
  }
  if (item.answer === 'Are watching') {
    item.alternatives = ['Are they watching'];
  }
  if (item.answer === 'Were studying') {
    item.alternatives = ['Were you studying'];
  }
  if (item.answer === 'Did visit') {
    item.alternatives = ['Did you visit'];
  }
  if (item.answer === 'Will do') {
    item.alternatives = ['Will robots do'];
  }
  if (item.answer === 'Have tried') {
    item.alternatives = ['Have you ever tried', 'Have you tried'];
  }
  if (item.answer === 'Have eaten') {
    item.alternatives = ['Have you ever eaten', 'Have you eaten'];
  }
  if (item.answer === 'Are going') {
    item.alternatives = ['Are you going'];
  }
  if (item.answer === 'are looking') {
    item.alternatives = ['are you looking'];
  }
  if (item.answer === 'were doing') {
    item.alternatives = ['were you doing'];
  }
  if (item.answer === 'have finished' && item.sentence.includes('just')) {
    item.alternatives = ['have just finished'];
  }
  addMultiBlankSupport(item);
  return item;
}

function addMultiBlankSupport(item) {
  const parts = item.sentence.split('___');
  const blanks = parts.length - 1;
  if (blanks !== 2) return;
  const words = item.answer.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const mid = parts[1].trim().replace(/\s+/g, ' ');
    const first = words[0];
    const rest = words.slice(1).join(' ');
    const full = [first, mid, rest].filter(Boolean).join(' ');
    const alts = new Set(item.alternatives || []);
    if (full !== item.answer) alts.add(full);
    alts.delete(item.answer);
    item.alternatives = Array.from(alts);
  }
  const note = 'Có 2 chỗ trống: gõ cả hai từ cách nhau bằng dấu cách (hoặc cả cụm từ chỗ trống thứ nhất đến chỗ trống thứ hai)';
  if (!item.hint.includes('Có 2 chỗ trống')) item.hint = `${item.hint}. ${note}`;
}

function enrichTransItem(q, baseDay) {
  let sentence = cleanText(q.sentence);
  let answer = cleanText(q.answer);
  let hint = cleanText(q.hint || defaultHintForTrans(sentence));
  let alternatives = q.alternatives ? q.alternatives.map(cleanText) : [];

  if (baseDay === 8 && sentence === 'Water is essential for life. (x)') {
    sentence = 'The water is essential for all living things. (Water)';
    answer = 'Water is essential for all living things.';
    alternatives = ['Water is essential for life.'];
    hint = 'Bỏ mạo từ The trước danh từ không đếm được chỉ chung (Water)';
  }

  const out = { sentence, hint, answer };
  if (alternatives.length) out.alternatives = alternatives;
  return out;
}

function buildBaseDay1to15(baseDay) {
  const raw = extractedS1toS15['s' + baseDay];
  const st = stageForBaseDay(baseDay);
  const isExam = baseDay % 5 === 0;
  const meta = enrichments.metaByDay[baseDay];

  const baseVocab = (raw.vocab || []).filter(v => v.en !== 'Test' && v.en !== 'Review');
  const extraVocab = enrichments.extraVocabByDay[baseDay] || [];
  const seenVocab = new Set();
  const vocab = [];
  [...baseVocab, ...extraVocab].forEach(v => {
    const key = v.en.trim().toLowerCase();
    if (!seenVocab.has(key)) {
      seenVocab.add(key);
      vocab.push({
        en: cleanText(v.en),
        pos: cleanText(v.pos || 'n'),
        ipa: cleanText(v.ipa || ''),
        vi: cleanText(v.vi),
        example: cleanText(v.example)
      });
    }
  });

  const rawGrammar = raw.grammar || enrichments.examGrammarByDay[baseDay];
  const grammar = {
    point: cleanText(rawGrammar.point),
    explanation: cleanExplanationHtml(rawGrammar.explanation),
    examples: (rawGrammar.examples || []).map(e =>
      typeof e === 'string'
        ? cleanText(e)
        : { en: cleanText(e.en), vi: cleanText(e.vi) }
    ),
    commonMistake: {
      wrong: cleanText(rawGrammar.commonMistake.wrong),
      right: cleanText(rawGrammar.commonMistake.right),
      note: cleanText(rawGrammar.commonMistake.note)
    },
    memoryTip: cleanText(rawGrammar.memoryTip)
  };

  const dialogue = isExam
    ? null
    : {
        titleVi: cleanText(raw.dialogue.titleVi),
        lines: (raw.dialogue.lines || []).map(l => ({
          speaker: cleanText(l.speaker),
          en: cleanText(l.en),
          vi: cleanText(l.vi)
        }))
      };

  const rawEx = raw.exercises || {};
  const extraEx = enrichments.examExtraExercisesByDay[baseDay] || {};
  const curatedMcExpl = MC_EXPLANATIONS_BY_BASE_DAY[baseDay] || [];

  const multipleChoice = (rawEx.multipleChoice || []).map((q, qi) => {
    const expl = q.explanation ? cleanText(q.explanation) : (curatedMcExpl[qi] ? cleanText(curatedMcExpl[qi]) : '');
    const out = {
      q: cleanText(q.q),
      options: (q.options || []).map(cleanText),
      answer: cleanText(q.answer)
    };
    if (expl) out.explanation = expl;
    return out;
  });

  const fillBlank = (rawEx.fillBlank || []).map(q => enrichFillItem(q, baseDay));

  const sentenceBuild = (rawEx.sentenceBuild || []).map(q => {
    const out = {
      words: (q.words || []).map(cleanText),
      answer: cleanText(q.answer)
    };
    if (q.vi) out.vi = cleanText(q.vi);
    if (q.explanation) out.explanation = cleanText(q.explanation);
    return out;
  });

  const rawTrans = (rawEx.transformation && rawEx.transformation.length)
    ? rawEx.transformation
    : (extraEx.transformation || []);
  const transformation = rawTrans.map(q => enrichTransItem(q, baseDay));

  const rawRev = (rawEx.review && rawEx.review.length)
    ? rawEx.review
    : (extraEx.review || []);
  const review = rawRev.map(q => enrichFillItem(q, baseDay));

  return {
    day: baseDay,
    id: `day-${baseDay}`,
    cefr: st.cefr,
    stage: st.stage,
    stageName: st.stageName,
    isExam,
    isPractice: false,
    estimatedMinutes: isExam ? 30 : 20,
    title: cleanText(meta.title),
    titleEn: cleanText(meta.titleEn),
    dailyGoal: cleanText(meta.dailyGoal),
    vocab,
    grammar,
    dialogue,
    exercises: {
      multipleChoice,
      fillBlank,
      sentenceBuild,
      transformation,
      review
    }
  };
}

function normalizeBaseDay16to90(d) {
  const st = stageForBaseDay(d.day);
  const curatedMcExpl = MC_EXPLANATIONS_BY_BASE_DAY[d.day] || [];
  return {
    day: d.day,
    id: `day-${d.day}`,
    cefr: st.cefr,
    stage: st.stage,
    stageName: st.stageName,
    isExam: !!d.isExam,
    isPractice: false,
    estimatedMinutes: d.estimatedMinutes || (d.isExam ? 30 : 25),
    title: cleanText(d.title),
    titleEn: cleanText(d.titleEn),
    dailyGoal: cleanText(d.dailyGoal),
    vocab: d.vocab.map(v => ({
      en: cleanText(v.en),
      pos: cleanText(v.pos),
      ipa: cleanText(v.ipa),
      vi: cleanText(v.vi),
      example: cleanText(v.example)
    })),
    grammar: {
      point: cleanText(d.grammar.point),
      explanation: cleanExplanationHtml(d.grammar.explanation),
      examples: (d.grammar.examples || []).map(e =>
        typeof e === 'string'
          ? cleanText(e)
          : { en: cleanText(e.en), vi: cleanText(e.vi) }
      ),
      commonMistake: {
        wrong: cleanText(d.grammar.commonMistake.wrong),
        right: cleanText(d.grammar.commonMistake.right),
        note: cleanText(d.grammar.commonMistake.note)
      },
      memoryTip: cleanText(d.grammar.memoryTip)
    },
    dialogue: d.isExam || !d.dialogue
      ? null
      : {
          titleVi: cleanText(d.dialogue.titleVi),
          lines: d.dialogue.lines.map(l => ({
            speaker: cleanText(l.speaker),
            en: cleanText(l.en),
            vi: cleanText(l.vi)
          }))
        },
    exercises: {
      multipleChoice: d.exercises.multipleChoice.map((q, qi) => {
        const expl = q.explanation ? cleanText(q.explanation) : (curatedMcExpl[qi] ? cleanText(curatedMcExpl[qi]) : '');
        const out = {
          q: cleanText(q.q),
          options: q.options.map(cleanText),
          answer: cleanText(q.answer)
        };
        if (expl) out.explanation = expl;
        return out;
      }),
      fillBlank: d.exercises.fillBlank.map(q => enrichFillItem(q, d.day)),
      sentenceBuild: d.exercises.sentenceBuild.map(q => {
        const out = {
          words: q.words.map(cleanText),
          answer: cleanText(q.answer)
        };
        if (q.vi) out.vi = cleanText(q.vi);
        if (q.explanation) out.explanation = cleanText(q.explanation);
        return out;
      }),
      transformation: d.exercises.transformation.map(q => enrichTransItem(q, d.day)),
      review: d.exercises.review.map(q => enrichFillItem(q, d.day))
    }
  };
}

// 1. Assemble all 90 Base Days
const baseDays = [];
for (let i = 1; i <= 15; i++) {
  baseDays.push(buildBaseDay1to15(i));
}
days16to23.forEach(d => baseDays.push(normalizeBaseDay16to90(d)));
days24to30.forEach(d => baseDays.push(normalizeBaseDay16to90(d)));
days31to50.forEach(d => baseDays.push(normalizeBaseDay16to90(d)));
days51to70.forEach(d => baseDays.push(normalizeBaseDay16to90(d)));
days71to90.forEach(d => baseDays.push(normalizeBaseDay16to90(d)));

// Fix typo in Base Day 24 vocab example
baseDays.forEach(d => {
  d.vocab.forEach(v => {
    v.example = v.example.replace('took offtwenty', 'took off twenty');
  });
});

// Deduplicate vocabulary across the 90 Base Days using curated B1+/B2 academic replacements
deduplicateBaseDaysVocab(baseDays);

// Clean all core vocab fields and assign deterministic `vid` BEFORE building Practice Days
const seenVids = new Set();
baseDays.forEach(d => {
  d.vocab = d.vocab.map(v => {
    const en = cleanText(v.en);
    const vid = computeVid(en);
    if (seenVids.has(vid)) {
      throw new Error(`Duplicate vid ${vid} for core vocab "${en}" on baseDay ${d.day}`);
    }
    seenVids.add(vid);
    return {
      vid,
      en,
      pos: cleanText(v.pos),
      ipa: cleanText(v.ipa),
      vi: cleanText(v.vi),
      example: cleanText(v.example)
    };
  });
});

// 2. Interleave each Base Day k (Odd Day 2k - 1) with its paired Practice Day (Even Day 2k)
resetPracticeGeneratorState();
const days = [];
const prevBaseDaysPool = [];

baseDays.forEach((baseDay, idx) => {
  const k = idx + 1; // 1..90
  const oddDayNum = 2 * k - 1; // 1, 3, 5, ..., 179
  const evenDayNum = 2 * k;    // 2, 4, 6, ..., 180
  const st = stageForDay(oddDayNum);

  let title = baseDay.title;
  let titleEn = baseDay.titleEn;
  if (baseDay.isExam) {
    const m = Math.round(k / 5); // 1..18
    const blockStart = (m - 1) * 10 + 1;
    const blockEnd = m * 10 - 2;
    title = title
      .replace(/Lộ Trình 90 Ngày/g, 'Lộ Trình 180 Ngày')
      .replace(/\(Days 1–30\)/g, '(Days 1–60)')
      .replace(/\(Days 31–50\)/g, `(Ngày ${blockStart}–${blockEnd})`)
      .replace(/\(Days 1–90\)/g, '(Days 1–180)')
      .replace(/Ngày \d+–\d+/g, `Ngày ${blockStart}–${blockEnd}`);
    titleEn = titleEn
      .replace(/\(Days 1–90\)/g, '(Days 1–180)')
      .replace(/\(Days 31–50\)/g, `(Days ${blockStart}–${blockEnd})`)
      .replace(/\(Days \d+–\d+\)/g, `(Days ${blockStart}–${blockEnd})`);
  }

  const oddDayObj = {
    ...baseDay,
    day: oddDayNum,
    id: `day-${oddDayNum}`,
    cefr: st.cefr,
    stage: st.stage,
    stageName: st.stageName,
    title: cleanText(title),
    titleEn: cleanText(titleEn),
    isPractice: false
  };

  // Ensure every Odd Day sentenceBuild has a concise structure explanation
  oddDayObj.exercises.sentenceBuild = oddDayObj.exercises.sentenceBuild.map(q => ({
    ...q,
    explanation: cleanText(q.explanation || buildSentenceBuildExplanation(q.answer, oddDayObj))
  }));

  const evenDayObj = createPracticeDay(oddDayObj, evenDayNum, st, prevBaseDaysPool);

  days.push(oddDayObj);
  days.push(evenDayObj);
  prevBaseDaysPool.push(oddDayObj);
});

// 3. Assign deterministic unique `qid` across ALL exercises on ALL 180 days (honoring data/qid-freeze-map.json)
const usedQids = new Set();
const reservedFrozenQids = new Set(Object.values(qidFreezeMap));
const v4LookupBySignature = new Map();
const allV4Qids = new Set();

days.forEach(d => {
  for (const [field, part, getP, getA] of PART_SPECS) {
    const list = d.exercises[field];
    list.forEach((q, idx) => {
      const prompt = getP(q);
      const answer = getA(q);
      const freezeKey = `${d.day}:${part}:${idx}`;
      const frozenQid = typeof qidFreezeMap[freezeKey] === 'string' ? qidFreezeMap[freezeKey] : '';
      let qid;
      if (frozenQid && !usedQids.has(frozenQid)) {
        qid = frozenQid;
      } else {
        const baseQid = computeBaseQid(d.day, part, prompt, answer);
        qid = baseQid;
        let suffix = 2;
        while (usedQids.has(qid) || reservedFrozenQids.has(qid)) {
          qid = `${baseQid}_${suffix++}`;
        }
      }
      usedQids.add(qid);
      allV4Qids.add(qid);
      q.qid = qid;

      const sig = `${d.day}|${part}|${normForLegacyMatch(prompt)}|${normForLegacyMatch(answer)}`;
      if (!v4LookupBySignature.has(sig)) {
        v4LookupBySignature.set(sig, qid);
      }
    });
  }
});

// 4. Build legacy-id-map.json ({ legacyId: newQid }) for Mistake Bank migration
const legacyIdMap = {};
if (v3Snapshot && v3Snapshot.length) {
  for (const entry of v3Snapshot) {
    const sig = `${entry.day}|${entry.part}|${entry.normPrompt}|${entry.normAnswer}`;
    const matchedQid = v4LookupBySignature.get(sig);
    if (matchedQid) {
      legacyIdMap[entry.legacyId] = matchedQid;
    }
  }
} else {
  // Idempotent rebuild after data/curriculum.js is already v4.0.0:
  // preserve valid existing mappings and ensure all Odd Day positional IDs stay mapped
  if (existingLegacyMap && typeof existingLegacyMap === 'object') {
    for (const [lid, qid] of Object.entries(existingLegacyMap)) {
      if (allV4Qids.has(qid)) {
        legacyIdMap[lid] = qid;
      }
    }
  }
  days.forEach(d => {
    if (d.day % 2 !== 1) return;
    for (const [field, part] of PART_SPECS) {
      d.exercises[field].forEach((q, idx) => {
        legacyIdMap[`d${d.day}-${part}-${idx}`] = q.qid;
      });
    }
  });
}

// 5. Core Sanity Validation across all 180 days
let totalVocab = 0;
let totalQuestions = 0;
if (days.length !== 180) {
  throw new Error(`Expected 180 days, got ${days.length}`);
}

days.forEach((d, idx) => {
  const expectedDay = idx + 1;
  if (d.day !== expectedDay) throw new Error(`Day mismatch: expected ${expectedDay}, got ${d.day}`);
  if (d.id !== `day-${expectedDay}`) throw new Error(`ID mismatch on day ${d.day}`);

  if (d.isPractice) {
    if (!Array.isArray(d.vocab) || d.vocab.length !== 0) {
      throw new Error(`Practice Day ${d.day} must have vocab: [], got ${d.vocab ? d.vocab.length : 'none'}`);
    }
    if (!Array.isArray(d.reviewVocabIds) || d.reviewVocabIds.length < 10) {
      throw new Error(`Practice Day ${d.day} has too few reviewVocabIds: ${d.reviewVocabIds ? d.reviewVocabIds.length : 0}`);
    }
  } else {
    if (!Array.isArray(d.vocab) || d.vocab.length < 10) {
      throw new Error(`Day ${d.day} has too few vocab items: ${d.vocab ? d.vocab.length : 0}`);
    }
    totalVocab += d.vocab.length;
  }

  if (!d.grammar || !d.grammar.point || !d.grammar.explanation || !d.grammar.commonMistake || !d.grammar.memoryTip) {
    throw new Error(`Day ${d.day} missing grammar fields`);
  }
  if (d.isExam && d.dialogue !== null) {
    throw new Error(`Exam Day ${d.day} should have dialogue: null`);
  }
  if (!d.isExam && (!d.dialogue || !d.dialogue.lines || d.dialogue.lines.length < 4)) {
    throw new Error(`Regular/Practice Day ${d.day} missing dialogue lines`);
  }

  const ex = d.exercises;
  ['multipleChoice', 'fillBlank', 'sentenceBuild', 'transformation', 'review'].forEach(k => {
    if (!Array.isArray(ex[k]) || ex[k].length === 0) {
      throw new Error(`Day ${d.day} missing exercises.${k}`);
    }
  });
  ex.multipleChoice.forEach((q, qi) => {
    if (!q.options.includes(q.answer)) {
      throw new Error(`Day ${d.day} MC #${qi + 1}: answer "${q.answer}" not in options ${JSON.stringify(q.options)}`);
    }
    if (!q.explanation || !q.explanation.trim()) {
      throw new Error(`Day ${d.day} MC #${qi + 1}: missing explanation`);
    }
  });
  ex.sentenceBuild.forEach((q, qi) => {
    const wSorted = q.words.slice().sort().join('|');
    const aTokens = q.answer.split(/\s+/).filter(Boolean).sort().join('|');
    if (wSorted !== aTokens) {
      throw new Error(`Day ${d.day} Build #${qi + 1}: words [${q.words.join(' ')}] != answer "${q.answer}"`);
    }
    if (!q.explanation || !q.explanation.trim()) {
      throw new Error(`Day ${d.day} Build #${qi + 1}: missing explanation`);
    }
  });

  const qCount =
    ex.multipleChoice.length +
    ex.fillBlank.length +
    ex.sentenceBuild.length +
    ex.transformation.length +
    ex.review.length;
  totalQuestions += qCount;
});

if (totalVocab !== 1142) {
  throw new Error(`Expected 1142 core vocab items, got ${totalVocab}`);
}

const curriculum = {
  meta: {
    title: "English Learning App · Lộ trình 180 Ngày A1 đến B2",
    subtitle: "180-Day Progressive English Workbook (CEFR A1 to B2 · 90 Lesson/Exam Days + 90 Practice & Drill Days)",
    version: CONTENT_VERSION,
    contentVersion: CONTENT_VERSION,
    totalDays: 180,
    totalStages: 6,
    totalVocab,
    totalQuestions,
    cefrLevels: ["A1", "A2", "A2+", "B1", "B1+", "B2"],
    syncUrl: ""
  },
  stages: STAGES,
  days
};

applyV9CurriculumPatches(curriculum);

if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

// Output minified JSON in data/curriculum.js (saves ~1 MB raw)
const jsOutput = serializeCurriculumJs(curriculum);

fs.writeFileSync(outFile, jsOutput, 'utf8');
fs.writeFileSync(legacyMapFile, JSON.stringify(legacyIdMap, null, 2) + '\n', 'utf8');

const sizeKB = (Buffer.byteLength(jsOutput, 'utf8') / 1024).toFixed(1);
console.log(`Successfully built ${outFile} (${sizeKB} KB)`);
console.log(`Emitted ${legacyMapFile} (${Object.keys(legacyIdMap).length} legacy ID mappings)`);
console.log(`Total Days: ${days.length} | Core Vocab: ${totalVocab} | Total Questions: ${totalQuestions}`);
