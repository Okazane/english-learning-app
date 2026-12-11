/* English Learning App - Vocabulary Visual, Brilliant/Notion SVG Diagram & Concept Helper (v4.1)
 * Exposes window.EngVocabVisual AND window.VocabConcepts (UMD: browser global + Node CommonJS).
 *
 * Strictly CSP-safe (`style-src 'self'`, `script-src 'self'`, `img-src 'self' data: blob:`):
 * - ZERO inline `style="..."` attributes anywhere in generated HTML or SVG.
 * - ZERO inline event handlers (`onerror=`, `onclick=`) and ZERO `<script>` tags.
 * - ZERO SVG gradients, filters, blur, or glow; pure hairline architectural ink + semantic accents
 *   powered by CSS variables (`var(--ink)`, `var(--ink-muted)`, `var(--accent)`, `var(--surface)`,
 *   `var(--surface-elevated)`, `var(--border)`, `var(--success)`, `var(--warn)`).
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.EngVocabVisual = api;
    root.VocabConcepts = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  var boundRoots = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

  var DIAGRAM_ARCHETYPES = [
    'contrast-arrows',
    'timeline-order',
    'quantity-gauge',
    'cause-effect',
    'conditional-fork',
    'rule-strength',
    'cycle-habit',
    'grammar-bridge',
    'scale-balance',
    'data-variable',
    'focus-lens',
    'process-steps'
  ];

  var ARCHETYPE_SET = {};
  for (var ai = 0; ai < DIAGRAM_ARCHETYPES.length; ai++) {
    ARCHETYPE_SET[DIAGRAM_ARCHETYPES[ai]] = true;
  }

  var ARCHETYPE_DEFAULTS = {
    'contrast-arrows':  { leftLabel: 'Expected',    rightLabel: 'Actual',      title: 'Contrast relation' },
    'timeline-order':   { leftLabel: 'Earlier',     rightLabel: 'Later',       title: 'Timeline sequence' },
    'quantity-gauge':   { leftLabel: 'Low',         rightLabel: 'High',        title: 'Quantity scale' },
    'cause-effect':     { leftLabel: 'Cause',       rightLabel: 'Effect',      title: 'Cause and effect' },
    'conditional-fork': { leftLabel: 'If true',     rightLabel: 'Otherwise',   title: 'Conditional branch' },
    'rule-strength':    { leftLabel: 'Optional',    rightLabel: 'Required',    title: 'Rule strength' },
    'cycle-habit':      { leftLabel: 'Trigger',     rightLabel: 'Routine',     title: 'Habit cycle' },
    'grammar-bridge':   { leftLabel: 'Clause A',    rightLabel: 'Clause B',    title: 'Structural link' },
    'scale-balance':    { leftLabel: 'Side A',      rightLabel: 'Side B',      title: 'Balance and trade-off' },
    'data-variable':    { leftLabel: 'Control',     rightLabel: 'Variable',    title: 'Data relationship' },
    'focus-lens':       { leftLabel: 'Context',     rightLabel: 'Key detail',  title: 'Conceptual focus' },
    'process-steps':    { leftLabel: 'Start',       rightLabel: 'Outcome',     title: 'Process stages' }
  };

  var CATEGORIES = {
    grammar:      { key: 'grammar',      label: 'Ngữ pháp & cấu trúc',   accentTone: 'slate',  iconKey: 'grammar' },
    science:      { key: 'science',      label: 'Khoa học & tự nhiên',   accentTone: 'teal',   iconKey: 'science' },
    tech:         { key: 'tech',         label: 'Công nghệ & dữ liệu',   accentTone: 'blue',   iconKey: 'tech' },
    law:          { key: 'law',          label: 'Pháp luật & chính sách',accentTone: 'indigo', iconKey: 'law' },
    finance:      { key: 'finance',      label: 'Kinh tế & quản trị',    accentTone: 'plum',   iconKey: 'finance' },
    rhetoric:     { key: 'rhetoric',     label: 'Học thuật & lập luận',  accentTone: 'violet', iconKey: 'rhetoric' },
    mind:         { key: 'mind',         label: 'Tư duy & tâm lý',       accentTone: 'violet', iconKey: 'mind' },
    globe:        { key: 'globe',        label: 'Xã hội & toàn cầu',     accentTone: 'indigo', iconKey: 'globe' },
    culture:      { key: 'culture',      label: 'Văn hóa & đời sống',    accentTone: 'plum',   iconKey: 'culture' },
    action:       { key: 'action',       label: 'Hành động & diễn đạt',  accentTone: 'blue',   iconKey: 'action' },
    architecture: { key: 'architecture', label: 'Kiến trúc & đô thị',    accentTone: 'teal',   iconKey: 'architecture' },
    spark:        { key: 'spark',        label: 'Khái niệm cốt lõi',     accentTone: 'slate',  iconKey: 'spark' }
  };

  var VALID_TONES = {
    slate: true,
    teal: true,
    blue: true,
    indigo: true,
    violet: true,
    plum: true
  };

  // Minimal 24x24 geometric line icons (pure SVG attributes, zero inline style)
  var ICONS = {
    grammar: '<path d="M5 7h14M5 12h9M5 17h12"/><path d="M17 14l2 2-2 2"/>',
    science: '<path d="M9 3h6M10 3v5l-4.5 9.2A2 2 0 0 0 7.3 20h9.4a2 2 0 0 0 1.8-2.8L14 8V3"/><path d="M8 14h8"/>',
    tech: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    law: '<path d="M12 3v17M5 20h14M6 7h12"/><path d="M6 7l-2.5 6h5L6 7ZM18 7l-2.5 6h5L18 7Z"/>',
    finance: '<path d="M4 19h16"/><path d="M6 15l4-4 3 3 5-6"/><path d="M15 8h3v3"/>',
    rhetoric: '<path d="M4 6h11a3 3 0 0 1 3 3v10H7a3 3 0 0 1-3-3V6Z"/><path d="M8 10h6M8 14h4"/>',
    mind: '<circle cx="12" cy="10" r="6"/><path d="M9.5 16.5V19a1.5 1.5 0 0 0 1.5 1.5h2a1.5 1.5 0 0 0 1.5-1.5v-2.5"/><path d="M10 10a2 2 0 1 1 4 0"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5a12 12 0 0 1 0 17M12 3.5a12 12 0 0 0 0 17"/>',
    culture: '<path d="M4 19h16M6 19V9l6-5 6 5v10"/><path d="M10 19v-5h4v5"/>',
    action: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
    architecture: '<path d="M4 20h16M6 20V8l6-4 6 4v12"/><path d="M9 12h2M13 12h2M9 16h2M13 16h2"/>',
    spark: '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z"/>'
  };

  var CUSTOM_DATA_URL_RE = /^data:image\/(webp|jpe?g|png|gif|avif);base64,[A-Za-z0-9+/=]+$/i;
  var SVG_FONT = "Inter, 'Segoe UI', system-ui, -apple-system, sans-serif";
  var MASK_STOP_WORDS = {
    the: true, and: true, for: true, with: true, from: true, into: true,
    onto: true, off: true, out: true, are: true, was: true, has: true,
    had: true, not: true, our: true, you: true, your: true, his: true,
    her: true, its: true, one: true, two: true
  };

  function escapeXml(str) {
    return String(str == null ? '' : str)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  var escapeHtml = escapeXml;

  function clampLabel(str, maxLen) {
    var clean = String(str == null ? '' : str)
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .replace(/\u2014/g, ':')
      .replace(/\s+\u2013\s+/g, ' · ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return '';
    var lim = maxLen || 22;
    return clean.length > lim ? clean.slice(0, lim - 1).trim() + '…' : clean;
  }

  function sanitizeClassNames(cls) {
    if (!cls || typeof cls !== 'string') return '';
    return cls
      .split(/\s+/)
      .filter(function (c) { return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(c); })
      .join(' ');
  }

  function isSafeImageUrl(url) {
    if (!url || typeof url !== 'string') return false;
    var trimmed = url.trim();
    if (!trimmed || trimmed.indexOf('..') !== -1) return false;
    return /^(?:\.?\/)?(?:assets|media)\/[A-Za-z0-9._\/-]+$/.test(trimmed);
  }

  function isSafeDataImageUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return url.length <= 260000 && CUSTOM_DATA_URL_RE.test(url.trim());
  }

  function isSafeExternalUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /^https:\/\/[^\s"'<>]+$/i.test(url.trim());
  }

  function normalizePos(pos) {
    var p = String(pos || '').trim().toLowerCase();
    if (!p) return '';
    return p.replace(/\s+/g, ' ');
  }

  function getCategoryForDay(dayNum) {
    var d = Number(dayNum) || 0;
    if (!d) return null;
    if (d === 21 || d === 23 || d === 25 || d === 29 || d === 51 || d === 53 || d === 175) return 'grammar';
    if (d === 5 || d === 7 || d === 91 || d === 93 || d === 99 || d === 127 || d === 137 || d === 139) return 'tech';
    if (d === 83 || d === 87 || d === 89 || d === 121 || d === 131 || d === 153 || d === 163) return 'science';
    if (d === 85 || d === 101 || d === 103 || d === 115 || d === 145 || d === 157 || d === 159) return 'law';
    if (d === 71 || d === 77 || d === 79 || d === 117 || d === 123 || d === 133 || d === 151 || d === 155) return 'finance';
    if (d === 35 || d === 37 || d === 39 || d === 97 || d === 109 || d === 111 || d === 119 || d === 129 || d === 141 || d === 143 || d === 147 || d === 149 || d === 165 || d === 167 || d === 169) return 'rhetoric';
    if (d === 67 || d === 69 || d === 105 || d === 135 || d === 173 || d === 179) return 'mind';
    if (d === 61 || d === 63 || d === 65 || d === 125 || d === 161 || d === 171) return 'globe';
    if (d === 73 || d === 81 || d === 95 || d === 113 || d === 177) return 'architecture';
    if (d === 1 || d === 3 || d === 11 || d === 13 || d === 15 || d === 17 || d === 107) return 'culture';
    if (d === 47 || d === 49) return 'action';
    return null;
  }

  function detectCategoryKey(vocab) {
    var en = String((vocab && vocab.en) || '').toLowerCase();
    var pos = normalizePos(vocab && vocab.pos);
    var vi = String((vocab && vocab.vi) || '').toLowerCase();
    var text = en + ' ' + vi;

    if (
      pos === 'conj' || pos === 'conj phr' || pos === 'modal' || pos === 'modal phr' ||
      pos === 'det' || pos === 'det phr' || pos === 'prep/adv' || pos === 'prep phr' ||
      /\b(clause|tense|verb|infinitive|gerund|participle|passive voice|active voice|reported speech|direct speech|conjunction|quantifier|preposition|exclamation|causative|comparative|superlative|question tag|backshift|nominalization|hedging|ellipsis|substitution|appositive|subordination|subjunctive|inversion|cleft sentence|dangling modifier|cohesive device|collocation|parallelism|concord|word order|sentence transformation|time expression|article|countable|uncountable|phrasal verb|particle)\b/i.test(en)
    ) {
      return 'grammar';
    }

    var byDay = getCategoryForDay(vocab && vocab.day);
    if (byDay) return byDay;

    if (/\b(law|legal|court|treaty|statute|sovereign|sanction|mandate|policy|civic|arbitration|litigation|fiduciary|compliance|diploma|hegemony|deterrence|bilateral|multilateral|referendum|quorum)\b/.test(text)) {
      return 'law';
    }
    if (/\b(market|econom|financ|inflation|recession|fiscal|monetary|dividend|mortgage|bankrupt|asset|liabilit|tariff|deficit|supply chain|procurement|insolvency|conglomerate|equity|revenue|stipend)\b/.test(text)) {
      return 'finance';
    }
    if (/\b(data|algorithm|neural|cyber|encrypt|cloud|software|quantum|comput|robot|virtual|bandwidth|analytics|regression|variance|correlation|outlier|digit|telemetry|space|orbit|cosmos)\b/.test(text)) {
      return 'tech';
    }
    if (/\b(bio|gene|eco|climate|marine|coral|species|virus|pathogen|immune|clinical|epidemiol|nutrient|molecule|carbon|fossil|biodiversity|aquifer|habitat|mutation)\b/.test(text)) {
      return 'science';
    }
    if (/\b(cognit|psycho|memory|bias|sentience|ethics|philosophy|altruism|metacognition|mindful|introspect|heuristic|dissonance|emancipat|resilience|remorse|hindsight|dilemma)\b/.test(text)) {
      return 'mind';
    }
    if (/\b(rhetoric|essay|thesis|discourse|argument|rebuttal|premise|axiom|peer review|citation|dissertation|pedagogy|paraphrase|plagiarism|rubric|lexicon|register|eloquent|succinct|coherence|cohesion|nuance|monograph|antithesis|postulate)\b/.test(text)) {
      return 'rhetoric';
    }
    if (/\b(global|society|demograph|census|diaspora|assimilation|imperial|decoloniz|geopolit|pluralism|cosmopolitan|stratification|egalitarian|secular)\b/.test(text)) {
      return 'globe';
    }
    if (/\b(architect|urban|zoning|sprawl|infrastructure|gentrification|facade|citadel|courtyard|blueprint|insulation|plumbing)\b/.test(text)) {
      return 'architecture';
    }
    if (pos === 'phr v' || pos === 'v phr' || pos === 'v.phr' || pos === 'idiom' || pos === 'collocation') {
      return 'action';
    }
    if (vocab && Number(vocab.stage) <= 2) {
      return 'culture';
    }
    return 'spark';
  }

  function extractCollocation(en, example) {
    if (!example || typeof example !== 'string') return '';
    var cleanEx = example.replace(/\s+/g, ' ').trim();
    if (!cleanEx) return '';

    var target = String(en || '').trim();
    if (!target) return '';

    var primaryTarget = target.split('/')[0].trim();
    var escaped = primaryTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var re = new RegExp('\\b' + escaped + '[a-z]*\\b', 'i');
    var match = re.exec(cleanEx);

    if (!match) {
      var headWords = cleanEx.split(' ').slice(0, 5).join(' ').replace(/[,;:.!?]+$/, '');
      return headWords.length > 38 ? headWords.slice(0, 35) + '…' : headWords;
    }

    var idx = match.index;
    var clauseStart = Math.max(
      cleanEx.lastIndexOf('.', idx),
      cleanEx.lastIndexOf(';', idx),
      cleanEx.lastIndexOf(',', idx),
      cleanEx.lastIndexOf(':', idx)
    );
    var clauseEndCandidates = [
      cleanEx.indexOf('.', idx + match[0].length),
      cleanEx.indexOf(';', idx + match[0].length),
      cleanEx.indexOf(',', idx + match[0].length),
      cleanEx.indexOf('?', idx + match[0].length),
      cleanEx.indexOf('!', idx + match[0].length)
    ].filter(function (i) { return i !== -1; });
    var clauseEnd = clauseEndCandidates.length ? Math.min.apply(null, clauseEndCandidates) : cleanEx.length;

    var clause = cleanEx.slice(clauseStart + 1, clauseEnd).trim();
    var words = clause.split(/\s+/);
    if (words.length <= 5) {
      return clause.length > 42 ? clause.slice(0, 39) + '…' : clause;
    }

    var lowerTarget = primaryTarget.toLowerCase().split(/\s+/)[0];
    var hitPos = 0;
    for (var i = 0; i < words.length; i++) {
      if (words[i].toLowerCase().indexOf(lowerTarget) !== -1) {
        hitPos = i;
        break;
      }
    }
    var targetWordCount = primaryTarget.split(/\s+/).length;
    var start = Math.max(0, hitPos - 1);
    var end = Math.min(words.length, hitPos + targetWordCount + 2);
    var slice = words.slice(start, end).join(' ').replace(/^["'“”]+|["'“”.,;:!?]+$/g, '');
    return slice.length > 42 ? slice.slice(0, 39) + '…' : slice;
  }

  function maskTermInPhrase(phrase, en) {
    if (!phrase || !en) return '';
    var primary = String(en).split('/')[0].trim();
    if (!primary) return phrase;
    var escaped = primary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var re = new RegExp('\\b' + escaped + '[a-z]*\\b', 'gi');
    var masked = phrase.replace(re, '______');
    if (masked === phrase) return '______';
    return masked;
  }

  function classifyConcept(vocabItem) {
    var v = vocabItem || {};
    var provided = v.concept && typeof v.concept === 'object' ? v.concept : null;
    var catKey = (provided && provided.category && CATEGORIES[provided.category])
      ? provided.category
      : detectCategoryKey(v);
    var meta = CATEGORIES[catKey] || CATEGORIES.spark;

    var accentTone = (provided && provided.accentTone && VALID_TONES[provided.accentTone])
      ? provided.accentTone
      : meta.accentTone;
    var iconKey = (provided && provided.iconKey && ICONS[provided.iconKey])
      ? provided.iconKey
      : meta.iconKey;
    var collocation = (provided && typeof provided.collocation === 'string' && provided.collocation.trim())
      ? provided.collocation.trim()
      : extractCollocation(v.en, v.example);

    return {
      category: meta.key,
      categoryLabel: meta.label,
      accentTone: accentTone,
      iconKey: iconKey,
      collocation: collocation
    };
  }

  /* ==========================================================================
   * Brilliant.org / Notion Architectural SVG Visual Diagram Engine (12 Archetypes)
   * ========================================================================== */
  function extractExplicitDiagram(vocab, manifestEntry) {
    if (manifestEntry && typeof manifestEntry === 'object') {
      if (manifestEntry.diagram && typeof manifestEntry.diagram === 'object') {
        return manifestEntry.diagram;
      }
      if (typeof manifestEntry.archetype === 'string') {
        return manifestEntry;
      }
    }
    if (vocab && typeof vocab === 'object' && vocab.diagram && typeof vocab.diagram === 'object') {
      return vocab.diagram;
    }
    return null;
  }

  function inferArchetypeFromVocab(vocab) {
    var v = vocab || {};
    var en = String(v.en || '').trim().toLowerCase();
    var pos = normalizePos(v.pos);

    if (/\b(although|even though|though|however|but|despite|in spite|whereas|nevertheless|nonetheless|notwithstanding|contrast|contradict|opposite|paradox|instead|conversely|antithesis|rebuttal|yet)\b/.test(en)) {
      return { archetype: 'contrast-arrows', leftLabel: 'Expected', rightLabel: 'Actual' };
    }
    if (/\b(because|therefore|so|thus|hence|consequently|result in|cause|effect|trigger|lead to|due to|owing to|causative|outcome|consequence|catalyze|provoke)\b/.test(en)) {
      return { archetype: 'cause-effect', leftLabel: 'Cause', rightLabel: 'Effect' };
    }
    if (/\b(if|unless|whether|otherwise|provided|assuming|suppose|conditional|dilemma|either|neither|alternative|contingent|decision|choice)\b/.test(en)) {
      return { archetype: 'conditional-fork', leftLabel: 'Condition met', rightLabel: 'Otherwise' };
    }
    if (/\b(mustn't|shouldn't|cannot|forbid|prohibit|ban|illegal|sanction)\b/.test(en)) {
      return { archetype: 'rule-strength', leftLabel: 'Allowed', rightLabel: 'Prohibited', visualHint: 'prohibit' };
    }
    if (/\b(don't have to|needn't|optional|discretionary|exempt)\b/.test(en)) {
      return { archetype: 'rule-strength', leftLabel: 'Optional', rightLabel: 'Required', visualHint: 'optional' };
    }
    if (/\b(should|ought|advise|recommend|suggestion|hedging)\b/.test(en)) {
      return { archetype: 'rule-strength', leftLabel: 'Optional', rightLabel: 'Recommended', visualHint: 'advice' };
    }
    if (/\b(must|have to|mandatory|obligatory|compulsory|enforce|mandate|comply|compliance|statute|imperative|obligation)\b/.test(en) || pos === 'modal' || pos === 'modal phr') {
      return { archetype: 'rule-strength', leftLabel: 'Optional', rightLabel: 'Mandatory', visualHint: 'strict' };
    }
    if (/\b(a few|a little)\b/.test(en)) {
      return { archetype: 'quantity-gauge', leftLabel: 'Zero', rightLabel: 'Some', visualHint: 'some' };
    }
    if (/\b(few|little|scarce|shortage|deficit|rare|minimal|hardly|barely|insufficient)\b/.test(en)) {
      return { archetype: 'quantity-gauge', leftLabel: 'Almost 0', rightLabel: 'Enough', visualHint: 'low' };
    }
    if (/\b(plenty|abundant|ample|surplus|majority|excess|numerous|vast|quantifier|proportion|fraction|capacity|volume)\b/.test(en) || pos === 'det' || pos === 'det phr') {
      return { archetype: 'quantity-gauge', leftLabel: 'Low', rightLabel: 'Plenty', visualHint: 'high' };
    }
    if (/\b(be used to|get used to|habitual|habit|routine|recurring|cycle|loop|feedback|circular|perpetual|repeat|daily|rhythm|sustainable)\b/.test(en)) {
      return { archetype: 'cycle-habit', leftLabel: 'Cue', rightLabel: 'Routine' };
    }
    if (/\b(prior to|before|after|until|meanwhile|eventually|subsequent|used to|at this time tomorrow|tense|past|present|future|milestone|deadline|chronolog|era|temporary|permanent|simultaneous|duration|sequence|time expression)\b/.test(en)) {
      return { archetype: 'timeline-order', leftLabel: 'Before', rightLabel: 'After' };
    }
    if (/\b(by and large|balance|equilibrium|trade-off|fair|equal|equivalent|comparative|superlative|outweigh|weigh|bias|imbalance|compromise|equity|parity|symmetry|neutral)\b/.test(en)) {
      return { archetype: 'scale-balance', leftLabel: 'Side A', rightLabel: 'Side B' };
    }
    if (/\b(control group|dependent variable|independent variable|variable|correlat|regress|outlier|variance|metric|data|statist|hypothesis|model|algorithm|benchmark|median|empirical|sample|analytics|experiment)\b/.test(en)) {
      return { archetype: 'data-variable', leftLabel: 'Input X', rightLabel: 'Output Y' };
    }
    if (/\b(verbatim|paraphrase|nuance|specific|focus|scrutin|examine|implicit|explicit|perspective|viewpoint|context|emphasis|highlight|distinguish|ambiguous|precise|subtle|abstract|clarity|detail|metaphor|irony)\b/.test(en)) {
      return { archetype: 'focus-lens', leftLabel: 'Context', rightLabel: 'Exact core' };
    }
    if (/\b(in progress|progress|process|step|stage|phase|workflow|method|procedure|protocol|implement|transform|convert|transition|evolve|pipeline|nominalization|backshift|ellipsis|substitution|inversion|cleft)\b/.test(en)) {
      return { archetype: 'process-steps', leftLabel: 'Input', rightLabel: 'Output' };
    }
    if (/\b(clause|sentence|conjunction|preposition|verb|infinitive|gerund|participle|passive|active|reported|direct|moreover|furthermore|and|also|in accordance with|parallelism|cohesive|collocation|bridge|connect|link|combine|subordination|appositive|subjunctive|concord)\b/.test(en) || pos === 'conj' || pos === 'conj phr' || pos === 'prep' || pos === 'prep phr' || pos === 'prep/adv') {
      return { archetype: 'grammar-bridge', leftLabel: 'Part A', rightLabel: 'Part B' };
    }

    // Smart fallback by POS & semantic category so EVERY word produces an informative diagram
    var cat = detectCategoryKey(v);
    if (pos === 'v' || pos === 'phr v' || pos === 'v phr' || pos === 'v.phr') {
      return { archetype: 'process-steps', leftLabel: 'Before', rightLabel: 'Result' };
    }
    if (pos === 'adj' || pos === 'adj phr') {
      return { archetype: 'scale-balance', leftLabel: 'Baseline', rightLabel: 'Quality' };
    }
    if (pos === 'adv' || pos === 'adv phr') {
      return { archetype: 'focus-lens', leftLabel: 'Action', rightLabel: 'Manner' };
    }
    if (cat === 'science' || cat === 'tech') {
      return { archetype: 'data-variable', leftLabel: 'Factor', rightLabel: 'Measure' };
    }
    if (cat === 'law' || cat === 'finance') {
      return { archetype: 'scale-balance', leftLabel: 'Input', rightLabel: 'Value' };
    }
    if (cat === 'grammar') {
      return { archetype: 'grammar-bridge', leftLabel: 'Form A', rightLabel: 'Form B' };
    }
    if (cat === 'action') {
      return { archetype: 'process-steps', leftLabel: 'Start', rightLabel: 'Finish' };
    }
    return { archetype: 'focus-lens', leftLabel: 'Domain', rightLabel: 'Concept' };
  }

  function extractTargetMaskTokens(vocabEn) {
    var raw = String(vocabEn == null ? '' : vocabEn).trim().toLowerCase();
    if (!raw) return [];
    var parts = raw.split(/\s*\/\s*/);
    var tokens = [];
    var seen = {};
    function addTok(tok) {
      if (!tok || seen[tok]) return;
      seen[tok] = true;
      tokens.push(tok);
    }
    var rawWords = raw.replace(/[^a-z]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    var singleWordTerm = rawWords.length === 1;

    for (var p = 0; p < parts.length; p++) {
      var words = parts[p].replace(/[^a-z]+/g, ' ').trim().split(/\s+/).filter(Boolean);
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (w.length < 3) continue;
        if (!singleWordTerm && MASK_STOP_WORDS[w]) continue;
        addTok(w);
        // Derive root stem for morphological/inflected matches (e.g. readership -> reader, readers -> reader)
        if (w.length >= 5) {
          var stem = w
            .replace(/(?:ship|ment|ation|tion|sion|ness|able|ible|ally|ing|ed|es|er|or|al|ly|s)$/, '');
          if (stem.length >= 4 && stem !== w) {
            addTok(stem);
          }
          if (w.length >= 6 && w.slice(-1) === 'e') {
            addTok(w.slice(0, -1));
          }
        }
      }
    }
    // Longest tokens first so full words match before shorter stems
    tokens.sort(function (a, b) { return b.length - a.length; });
    return tokens;
  }

  function tokenMatchesWord(wordLower, targetTokens) {
    if (!wordLower || !targetTokens.length) return false;
    var wordStem = wordLower.length >= 5
      ? wordLower.replace(/(?:ship|ment|ation|tion|sion|ness|able|ible|ally|ing|ed|es|er|or|al|ly|s)$/, '')
      : wordLower;
    for (var i = 0; i < targetTokens.length; i++) {
      var tok = targetTokens[i];
      if (wordLower === tok) return true;
      if (tok.length >= 4 && wordLower.indexOf(tok) !== -1) return true;
      if (wordLower.length >= 4 && tok.indexOf(wordLower) !== -1) return true;
      if (wordStem.length >= 4 && (wordStem === tok || tok.indexOf(wordStem) !== -1 || wordStem.indexOf(tok) !== -1)) {
        return true;
      }
    }
    return false;
  }

  function maskDiagramLabel(label, vocabEn) {
    var src = String(label == null ? '' : label);
    if (!src) return '';
    var targetTokens = extractTargetMaskTokens(vocabEn);
    if (!targetTokens.length) return src;
    var masked = src.replace(/[A-Za-z]+/g, function (word) {
      return tokenMatchesWord(word.toLowerCase(), targetTokens) ? '•••' : word;
    });
    masked = masked.replace(/(?:•••\s*){2,}/g, '•••').trim();
    return masked || '•••';
  }

  function splitLabelIntoTwoLines(text, maxCharsPerLine) {
    var s = String(text || '').trim();
    if (!s || s.length <= maxCharsPerLine) return [s];
    // Find split point closest to the middle on whitespace, '/', or '-'
    var mid = Math.floor(s.length / 2);
    var bestIdx = -1;
    var bestDist = Infinity;
    for (var i = 2; i < s.length - 2; i++) {
      var ch = s.charAt(i);
      if (ch === ' ' || ch === '/' || ch === '-') {
        var dist = Math.abs(i - mid);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
    }
    if (bestIdx === -1) return [s];
    var sep = s.charAt(bestIdx);
    var line1 = (sep === ' ' ? s.slice(0, bestIdx) : s.slice(0, bestIdx + 1)).trim();
    var line2 = s.slice(bestIdx + 1).trim();
    if (!line1 || !line2) return [s];
    return [line1, line2];
  }

  function renderSvgText(rawText, x, y, opts) {
    opts = opts || {};
    var text = String(rawText == null ? '' : rawText).trim();
    var maxWidth = opts.maxWidth || 132;
    var baseSize = opts.fontSize || 15;
    var minSize = opts.minSize || 12;
    var maxLines = opts.maxLines !== undefined ? opts.maxLines : 2;
    var anchor = opts.anchor || 'middle';
    var weight = opts.fontWeight || '600';
    var fill = opts.fill || 'var(--ink, #181E2E)';
    var transformAttr = opts.transform ? (' transform="' + escapeXml(opts.transform) + '"') : '';

    // Conservative width estimate for Inter semi-bold (~0.59 * fontSize per char)
    function estWidth(str, size) {
      var wideCount = (str.match(/[MW@#%&]/g) || []).length;
      var narrowCount = (str.match(/[ilI1.,:;'|/! ]/g) || []).length;
      var normalCount = Math.max(0, str.length - wideCount - narrowCount);
      return (wideCount * 0.85 + normalCount * 0.59 + narrowCount * 0.34) * size;
    }

    var lines = [text];
    var chosenSize = baseSize;

    if (estWidth(text, baseSize) <= maxWidth) {
      lines = [text];
      chosenSize = baseSize;
    } else if (maxLines >= 2 && /[\s\/-]/.test(text)) {
      var twoLineTarget = Math.min(baseSize, 13.4);
      var maxChars = Math.max(8, Math.floor(maxWidth / (twoLineTarget * 0.58)));
      var split = splitLabelIntoTwoLines(text, maxChars);
      if (split.length === 2) {
        lines = split;
        chosenSize = twoLineTarget;
        var widest = Math.max(estWidth(lines[0], chosenSize), estWidth(lines[1], chosenSize));
        if (widest > maxWidth) {
          chosenSize = Math.max(minSize, Math.floor((chosenSize * (maxWidth / widest)) * 10) / 10);
        }
      } else {
        chosenSize = Math.max(minSize, Math.floor((baseSize * (maxWidth / estWidth(text, baseSize))) * 10) / 10);
      }
    } else {
      chosenSize = Math.max(minSize, Math.floor((baseSize * (maxWidth / estWidth(text, baseSize))) * 10) / 10);
    }

    if (lines.length === 1) {
      return (
        '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '"' + transformAttr +
        ' font-family="' + SVG_FONT + '" font-size="' + chosenSize + '" font-weight="' + weight + '" fill="' + fill + '">' +
          escapeXml(lines[0]) +
        '</text>'
      );
    }

    var lineHeight = Math.round((chosenSize * 1.24) * 10) / 10;
    var firstY = Math.round((y - lineHeight * 0.45) * 10) / 10;
    return (
      '<text x="' + x + '" y="' + firstY + '" text-anchor="' + anchor + '"' + transformAttr +
      ' font-family="' + SVG_FONT + '" font-size="' + chosenSize + '" font-weight="' + weight + '" fill="' + fill + '">' +
        '<tspan x="' + x + '" dy="0">' + escapeXml(lines[0]) + '</tspan>' +
        '<tspan x="' + x + '" dy="' + lineHeight + '">' + escapeXml(lines[1]) + '</tspan>' +
      '</text>'
    );
  }

  function inferDiagramSpec(vocab, manifestEntry, opts) {
    var explicit = extractExplicitDiagram(vocab, manifestEntry);
    var inferred = inferArchetypeFromVocab(vocab);
    var archetype = (explicit && ARCHETYPE_SET[explicit.archetype])
      ? explicit.archetype
      : inferred.archetype;
    var defaults = ARCHETYPE_DEFAULTS[archetype] || ARCHETYPE_DEFAULTS['focus-lens'];
    var hideWord = !!((opts && opts.hideWord) || (vocab && vocab.hideWord) || (manifestEntry && manifestEntry.hideWord));

    var leftRaw = (explicit && typeof explicit.leftLabel === 'string' && explicit.leftLabel.trim())
      ? explicit.leftLabel
      : (inferred.archetype === archetype && inferred.leftLabel ? inferred.leftLabel : defaults.leftLabel);
    var rightRaw = (explicit && typeof explicit.rightLabel === 'string' && explicit.rightLabel.trim())
      ? explicit.rightLabel
      : (inferred.archetype === archetype && inferred.rightLabel ? inferred.rightLabel : defaults.rightLabel);
    var hintRaw = (explicit && typeof explicit.visualHint === 'string' && explicit.visualHint.trim())
      ? explicit.visualHint
      : (inferred.visualHint || '');

    var leftClean = clampLabel(leftRaw, 22) || defaults.leftLabel;
    var rightClean = clampLabel(rightRaw, 22) || defaults.rightLabel;
    var hintClean = clampLabel(hintRaw, 60);

    if (hideWord && vocab && vocab.en) {
      leftClean = maskDiagramLabel(leftClean, vocab.en);
      rightClean = maskDiagramLabel(rightClean, vocab.en);
      hintClean = maskDiagramLabel(hintClean, vocab.en);
    }

    return {
      archetype: archetype,
      leftLabel: leftClean,
      rightLabel: rightClean,
      visualHint: hintClean,
      title: defaults.title,
      hideWord: hideWord
    };
  }

  function renderDotGrid() {
    var dots = [];
    for (var x = 40; x <= 440; x += 40) {
      for (var y = 40; y <= 280; y += 40) {
        dots.push('<circle cx="' + x + '" cy="' + y + '" r="1" fill="var(--ink-muted, #4A5166)" opacity="0.22"/>');
      }
    }
    return '<g aria-hidden="true">' + dots.join('') + '</g>';
  }

  function renderCanvasChrome(isStandalone) {
    var bgRect = isStandalone
      ? '<rect x="1" y="1" width="478" height="318" rx="10" fill="var(--surface, #ECE8DC)" stroke="var(--border, #DDDAD0)" stroke-width="1.25"/>'
      : '<rect x="0" y="0" width="480" height="320" fill="var(--surface, #ECE8DC)"/>';
    return (
      bgRect +
      renderDotGrid() +
      '<g stroke="var(--border-strong, #878377)" stroke-width="1.25" fill="none" stroke-linecap="square" opacity="0.38" aria-hidden="true">' +
        '<path d="M16 26V16h10M454 16h10v10M16 294v10h10M454 304h10v-10"/>' +
      '</g>'
    );
  }

  function renderContrastArrows(spec) {
    return (
      // Center vertical architectural split rule
      '<line x1="240" y1="54" x2="240" y2="266" stroke="var(--border, #DDDAD0)" stroke-width="1.5" stroke-dasharray="4 4"/>' +
      // Left pillar card (widened to 154px)
      '<rect x="28" y="92" width="154" height="136" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #DDDAD0)" stroke-width="1.5"/>' +
      '<rect x="38" y="100" width="134" height="4" rx="2" fill="var(--accent, #1B4FD8)"/>' +
      '<circle cx="105" cy="140" r="14" fill="var(--surface-elevated, #FFFFFF)"/>' +
      '<circle cx="105" cy="140" r="14" fill="var(--accent-soft, #EBF0FE)" stroke="var(--accent, #1B4FD8)" stroke-width="1.75"/>' +
      '<path d="M99 140h12M107 135l5 5-5 5" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      renderSvgText(spec.leftLabel, 105, 192, { maxWidth: 136, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Right pillar card (widened to 154px)
      '<rect x="298" y="92" width="154" height="136" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #DDDAD0)" stroke-width="1.5"/>' +
      '<rect x="308" y="100" width="134" height="4" rx="2" fill="var(--warn, #B45309)"/>' +
      '<circle cx="375" cy="140" r="14" fill="var(--surface-elevated, #FFFFFF)"/>' +
      '<circle cx="375" cy="140" r="14" fill="var(--warn-soft, #FEF4E6)" stroke="var(--warn, #B45309)" stroke-width="1.75"/>' +
      '<path d="M381 140h-12M373 135l-5 5 5 5" fill="none" stroke="var(--warn, #B45309)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      renderSvgText(spec.rightLabel, 375, 192, { maxWidth: 136, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Upper rightward arrow & lower opposing leftward arrow
      '<path d="M190 128h94" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M277 121l9 7-9 7" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M290 192h-94" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M203 185l-9 7 9 7" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Central pivot diamond
      '<polygon points="240,148 252,160 240,172 228,160" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="1.75"/>' +
      '<circle cx="240" cy="160" r="3" fill="var(--ink, #181E2E)"/>'
    );
  }

  function renderTimelineOrder(spec, vocab) {
    var text = (String((vocab && vocab.en) || '') + ' ' + spec.visualHint).toLowerCase();
    var highlightPast = /\b(prior|before|used to|past|earlier|ago|previous|yesterday)\b/.test(text);
    var highlightFuture = /\b(tomorrow|future|after|later|subsequent|eventually|upcoming|next)\b/.test(text);
    var activeX = highlightPast ? 128 : (highlightFuture ? 352 : 240);
    var spanLeft = highlightPast ? 128 : 240;
    var spanRight = highlightFuture ? 352 : 240;

    return (
      // Main architectural axis
      '<line x1="48" y1="176" x2="424" y2="176" stroke="var(--ink, #181E2E)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M416 169l10 7-10 7" fill="none" stroke="var(--ink, #181E2E)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Calibrated tick marks
      '<g stroke="var(--border-strong, #878377)" stroke-width="1.5" opacity="0.55">' +
        '<line x1="88" y1="168" x2="88" y2="184"/>' +
        '<line x1="186" y1="168" x2="186" y2="184"/>' +
        '<line x1="294" y1="168" x2="294" y2="184"/>' +
        '<line x1="392" y1="168" x2="392" y2="184"/>' +
      '</g>' +
      // Highlighted active span segment
      (spanLeft !== spanRight
        ? '<line x1="' + spanLeft + '" y1="176" x2="' + spanRight + '" y2="176" stroke="var(--accent, #1B4FD8)" stroke-width="4" stroke-linecap="round"/>'
        : '<line x1="128" y1="176" x2="352" y2="176" stroke="var(--accent, #1B4FD8)" stroke-width="3.5" stroke-linecap="round"/>') +
      // Node 1 (Earlier): widened pill box 164x48
      '<circle cx="128" cy="176" r="10" fill="' + (highlightPast ? 'var(--accent, #1B4FD8)' : 'var(--surface-elevated, #FFFFFF)') + '" stroke="var(--accent, #1B4FD8)" stroke-width="2.25"/>' +
      '<line x1="128" y1="160" x2="128" y2="124" stroke="var(--border-strong, #878377)" stroke-width="1.5" opacity="0.55"/>' +
      '<rect x="46" y="76" width="164" height="48" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="' + (highlightPast ? 'var(--accent, #1B4FD8)' : 'var(--border, #DDDAD0)') + '" stroke-width="1.5"/>' +
      renderSvgText(spec.leftLabel, 128, 105, { maxWidth: 146, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Center reference node (Now)
      '<circle cx="240" cy="176" r="7" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="2"/>' +
      '<text x="240" y="213" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14.5" font-weight="600" fill="var(--ink-muted, #4A5166)">Now</text>' +
      // Node 3 (Later): widened pill box 164x48
      '<circle cx="352" cy="176" r="10" fill="' + (highlightFuture ? 'var(--accent, #1B4FD8)' : 'var(--surface-elevated, #FFFFFF)') + '" stroke="' + (highlightFuture ? 'var(--accent, #1B4FD8)' : 'var(--success, #0B7A5C)') + '" stroke-width="2.25"/>' +
      '<line x1="352" y1="160" x2="352" y2="124" stroke="var(--border-strong, #878377)" stroke-width="1.5" opacity="0.55"/>' +
      '<rect x="270" y="76" width="164" height="48" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="' + (highlightFuture ? 'var(--accent, #1B4FD8)' : 'var(--border, #DDDAD0)') + '" stroke-width="1.5"/>' +
      renderSvgText(spec.rightLabel, 352, 105, { maxWidth: 146, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Outer focus ring on active node
      '<circle cx="' + activeX + '" cy="176" r="18" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      // Directional arc below showing order
      '<path d="M150 242 Q240 264 330 242" fill="none" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5" stroke-linecap="round"/>' +
      '<path d="M322 238l9 4-6 8" fill="none" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'
    );
  }

  function renderQuantityGauge(spec, vocab) {
    var text = (String((vocab && vocab.en) || '') + ' ' + spec.leftLabel + ' ' + spec.rightLabel + ' ' + spec.visualHint).toLowerCase();

    var filledCount = 5;
    var fillColor = 'var(--accent, #1B4FD8)';
    if (/\b(a few|a little|some|moderate|several|partial)\b/.test(text)) {
      filledCount = 4;
      fillColor = 'var(--accent, #1B4FD8)';
    } else if (/\b(few|little|almost 0|scarce|low|shortage|deficit|rare|minimal|hardly|barely)\b/.test(text)) {
      filledCount = 2;
      fillColor = 'var(--warn, #B45309)';
    } else if (/\b(plenty|abundant|ample|surplus|majority|high|many|much|excess|full|all)\b/.test(text)) {
      filledCount = 9;
      fillColor = 'var(--success, #0B7A5C)';
    }

    var segs = [];
    var startX = 66;
    var segW = 30;
    var gap = 5;
    for (var i = 0; i < 10; i++) {
      var x = startX + i * (segW + gap);
      var isOn = i < filledCount;
      segs.push(
        '<rect x="' + x + '" y="124" width="' + segW + '" height="64" rx="5" fill="' +
        (isOn ? fillColor : 'var(--surface, #ECE8DC)') +
        '" stroke="' + (isOn ? fillColor : 'var(--border, #DDDAD0)') +
        '" stroke-width="1.5"/>'
      );
    }

    var pointerX = startX + Math.max(0, filledCount - 1) * (segW + gap) + Math.round(segW / 2);

    return (
      // Outer calibrated meter housing
      '<rect x="52" y="110" width="376" height="92" rx="12" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #DDDAD0)" stroke-width="1.5"/>' +
      segs.join('') +
      // Calibrated pointer triangle above filled level
      '<polygon points="' + pointerX + ',102 ' + (pointerX - 7) + ',90 ' + (pointerX + 7) + ',90" fill="' + fillColor + '"/>' +
      '<line x1="' + pointerX + '" y1="90" x2="' + pointerX + '" y2="70" stroke="' + fillColor + '" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      // Scale baseline ticks
      '<line x1="56" y1="224" x2="424" y2="224" stroke="var(--border-strong, #878377)" stroke-width="1.5" opacity="0.5"/>' +
      '<line x1="56" y1="218" x2="56" y2="230" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5"/>' +
      '<line x1="240" y1="218" x2="240" y2="230" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5"/>' +
      '<line x1="424" y1="218" x2="424" y2="230" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5"/>' +
      // Labels with safe non-overlapping widths
      renderSvgText(spec.leftLabel, 56, 256, { anchor: 'start', maxWidth: 168, fontSize: 15, minSize: 12, maxLines: 2 }) +
      renderSvgText(spec.rightLabel, 424, 256, { anchor: 'end', maxWidth: 168, fontSize: 15, minSize: 12, maxLines: 2 })
    );
  }

  function renderCauseEffect(spec) {
    return (
      // Left Cause card (widened to 156px)
      '<rect x="30" y="102" width="156" height="116" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="1.75"/>' +
      '<circle cx="56" cy="128" r="6" fill="var(--accent, #1B4FD8)"/>' +
      '<line x1="72" y1="128" x2="164" y2="128" stroke="var(--border, #DDDAD0)" stroke-width="2" stroke-linecap="round"/>' +
      renderSvgText(spec.leftLabel, 108, 176, { maxWidth: 138, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Architectural flow connector with solid backing under translucent accent-soft node
      '<line x1="186" y1="160" x2="278" y2="160" stroke="var(--accent, #1B4FD8)" stroke-width="2.5" stroke-linecap="round"/>' +
      '<polygon points="288,160 272,151 272,169" fill="var(--accent, #1B4FD8)"/>' +
      '<circle cx="234" cy="160" r="10" fill="var(--surface-elevated, #FFFFFF)"/>' +
      '<circle cx="234" cy="160" r="10" fill="var(--accent-soft, #EBF0FE)" stroke="var(--accent, #1B4FD8)" stroke-width="1.5"/>' +
      '<circle cx="234" cy="160" r="3" fill="var(--accent, #1B4FD8)"/>' +
      // Right Effect card (widened to 156px) with inset emerald outcome bar
      '<rect x="294" y="102" width="156" height="116" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0B7A5C)" stroke-width="1.75"/>' +
      '<rect x="439" y="111" width="4.5" height="98" rx="2.25" fill="var(--success, #0B7A5C)"/>' +
      '<path d="M312 128l5 5 11-11" fill="none" stroke="var(--success, #0B7A5C)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<line x1="336" y1="128" x2="424" y2="128" stroke="var(--border, #DDDAD0)" stroke-width="2" stroke-linecap="round"/>' +
      renderSvgText(spec.rightLabel, 368, 176, { maxWidth: 132, fontSize: 15, minSize: 12, maxLines: 2 })
    );
  }

  function renderConditionalFork(spec) {
    return (
      // Input stem
      '<line x1="34" y1="160" x2="94" y2="160" stroke="var(--ink, #181E2E)" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="34" cy="160" r="5" fill="var(--ink, #181E2E)"/>' +
      // Decision diamond with solid elevated backing under translucent accent-soft fill
      '<polygon points="136,116 180,160 136,204 92,160" fill="var(--surface-elevated, #FFFFFF)"/>' +
      '<polygon points="136,116 180,160 136,204 92,160" fill="var(--accent-soft, #EBF0FE)" stroke="var(--accent, #1B4FD8)" stroke-width="2"/>' +
      '<text x="136" y="167" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="20" font-weight="700" fill="var(--accent, #1B4FD8)">?</text>' +
      // Orthogonal upper branch (emerald)
      '<path d="M180 160 H212 V96 H254" fill="none" stroke="var(--success, #0B7A5C)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M248 90l8 6-8 6" fill="none" stroke="var(--success, #0B7A5C)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Orthogonal lower branch (amber)
      '<path d="M180 160 H212 V224 H254" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="5 4"/>' +
      '<path d="M248 218l8 6-8 6" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Upper outcome node (widened to 192x60 with dedicated icon gutter)
      '<rect x="262" y="66" width="192" height="60" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0B7A5C)" stroke-width="1.75"/>' +
      '<circle cx="286" cy="96" r="10" fill="var(--surface, #ECE8DC)" stroke="var(--success, #0B7A5C)" stroke-width="1.5"/>' +
      '<path d="M281 96l3.5 3.5 6.5-7" fill="none" stroke="var(--success, #0B7A5C)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      renderSvgText(spec.leftLabel, 376, 101, { maxWidth: 142, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Lower outcome node (widened to 192x60 with dedicated icon gutter)
      '<rect x="262" y="194" width="192" height="60" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--warn, #B45309)" stroke-width="1.75"/>' +
      '<circle cx="286" cy="224" r="10" fill="var(--surface, #ECE8DC)" stroke="var(--warn, #B45309)" stroke-width="1.5"/>' +
      '<path d="M282 220l8 8M290 220l-8 8" fill="none" stroke="var(--warn, #B45309)" stroke-width="1.75" stroke-linecap="round"/>' +
      renderSvgText(spec.rightLabel, 376, 229, { maxWidth: 142, fontSize: 15, minSize: 12, maxLines: 2 })
    );
  }

  function renderRuleStrength(spec, vocab) {
    var text = (String((vocab && vocab.en) || '') + ' ' + spec.rightLabel + ' ' + spec.visualHint).toLowerCase();

    var level = 3; // 1=optional, 2=advice, 3=required, 4=strict/prohibit
    var isProhibit = /\b(mustn't|shouldn't|prohibit|forbid|ban|not allowed|illegal)\b/.test(text);
    if (isProhibit) {
      level = 4;
    } else if (/\b(don't have to|needn't|optional|exempt|free)\b/.test(text)) {
      level = 1;
    } else if (/\b(should|ought|advice|recommend|suggest)\b/.test(text)) {
      level = 2;
    } else if (/\b(must|have to|mandatory|strict|compulsory|require)\b/.test(text)) {
      level = 4;
    }

    var activeColor = isProhibit ? 'var(--warn, #B45309)' : (level === 1 ? 'var(--success, #0B7A5C)' : 'var(--accent, #1B4FD8)');
    var bars = [
      { idx: 1, x: 98,  h: 44,  y: 192 },
      { idx: 2, x: 170, h: 80,  y: 156 },
      { idx: 3, x: 242, h: 116, y: 120 },
      { idx: 4, x: 314, h: 152, y: 84  }
    ];

    var barMarkup = bars.map(function (b) {
      var active = b.idx === level;
      var under = b.idx < level;
      var fill = active ? activeColor : (under ? 'var(--accent-soft, #EBF0FE)' : 'var(--surface-elevated, #FFFFFF)');
      var stroke = active ? activeColor : (under ? 'var(--accent, #1B4FD8)' : 'var(--border, #DDDAD0)');
      var backing = under
        ? '<rect x="' + b.x + '" y="' + b.y + '" width="52" height="' + b.h + '" rx="7" fill="var(--surface-elevated, #FFFFFF)"/>'
        : '';
      return (
        backing +
        '<rect x="' + b.x + '" y="' + b.y + '" width="52" height="' + b.h + '" rx="7" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.75"/>' +
        (active
          ? '<circle cx="' + (b.x + 26) + '" cy="' + (b.y - 16) + '" r="6" fill="' + activeColor + '"/>'
          : '')
      );
    }).join('');

    return (
      '<line x1="56" y1="236" x2="424" y2="236" stroke="var(--ink, #181E2E)" stroke-width="1.75" stroke-linecap="round"/>' +
      barMarkup +
      renderSvgText(spec.leftLabel, 56, 266, { anchor: 'start', maxWidth: 168, fontSize: 15, minSize: 12, fill: 'var(--ink-muted, #4A5166)', maxLines: 2 }) +
      renderSvgText(spec.rightLabel, 424, 266, { anchor: 'end', maxWidth: 168, fontSize: 15, minSize: 12, maxLines: 2 })
    );
  }

  function renderCycleHabit(spec) {
    return (
      // Outer architectural stadium track
      '<rect x="128" y="84" width="224" height="152" rx="76" fill="none" stroke="var(--border-strong, #878377)" stroke-width="2" stroke-dasharray="5 5" opacity="0.45"/>' +
      // Top cobalt clockwise arc
      '<path d="M168 84 H312 A76 76 0 0 1 344 128" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M335 123l10 8 4-12" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Bottom emerald return arc
      '<path d="M312 236 H168 A76 76 0 0 1 136 192" fill="none" stroke="var(--success, #0B7A5C)" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M145 197l-10-8-4 12" fill="none" stroke="var(--success, #0B7A5C)" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Left phase card (widened to 156x60)
      '<rect x="30" y="130" width="156" height="60" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="1.75"/>' +
      renderSvgText(spec.leftLabel, 108, 165, { maxWidth: 138, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Right phase card (widened to 156x60)
      '<rect x="294" y="130" width="156" height="60" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0B7A5C)" stroke-width="1.75"/>' +
      renderSvgText(spec.rightLabel, 372, 165, { maxWidth: 138, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Center repeat emblem with solid elevated backing under translucent accent-soft fill
      '<circle cx="240" cy="160" r="18" fill="var(--surface-elevated, #FFFFFF)"/>' +
      '<circle cx="240" cy="160" r="18" fill="var(--accent-soft, #EBF0FE)" stroke="var(--accent, #1B4FD8)" stroke-width="1.5"/>' +
      '<circle cx="240" cy="160" r="5" fill="var(--accent, #1B4FD8)"/>'
    );
  }

  function renderGrammarBridge(spec) {
    return (
      // Left clause block (widened to 160x88)
      '<rect x="28" y="144" width="160" height="88" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="1.75"/>' +
      '<line x1="48" y1="170" x2="168" y2="170" stroke="var(--border, #DDDAD0)" stroke-width="2" stroke-linecap="round"/>' +
      renderSvgText(spec.leftLabel, 108, 204, { maxWidth: 142, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Right clause block (widened to 160x88)
      '<rect x="292" y="144" width="160" height="88" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="1.75"/>' +
      '<line x1="312" y1="170" x2="432" y2="170" stroke="var(--border, #DDDAD0)" stroke-width="2" stroke-linecap="round"/>' +
      renderSvgText(spec.rightLabel, 372, 204, { maxWidth: 142, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Structural arch bridge
      '<path d="M108 144 V116 Q108 88 136 88 H344 Q372 88 372 116 V144" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="2.5" stroke-linecap="round"/>' +
      // Bridge piers
      '<circle cx="108" cy="144" r="6" fill="var(--accent, #1B4FD8)"/>' +
      '<circle cx="372" cy="144" r="6" fill="var(--accent, #1B4FD8)"/>' +
      // Keystone clasp at crown
      '<rect x="206" y="70" width="68" height="36" rx="8" fill="var(--accent, #1B4FD8)"/>' +
      '<path d="M226 88h28M240 79v18" stroke="var(--accent-ink, #FFFFFF)" stroke-width="2.25" stroke-linecap="round"/>' +
      // Baseline connecting dashed line
      '<line x1="188" y1="188" x2="292" y2="188" stroke="var(--border-strong, #878377)" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.5"/>'
    );
  }

  function renderScaleBalance(spec, vocab) {
    var text = (String((vocab && vocab.en) || '') + ' ' + spec.visualHint).toLowerCase();
    var tilt = 0;
    if (/\b(bias|imbalance|outweigh|unfair|asymmetry|dominant|more)\b/.test(text)) {
      tilt = 10;
    }

    var ly = 130 - tilt;
    var ry = 130 + tilt;

    return (
      // Calibrated arc above fulcrum
      '<path d="M204 102 A44 44 0 0 1 276 102" fill="none" stroke="var(--border-strong, #878377)" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.5"/>' +
      '<line x1="240" y1="86" x2="240" y2="104" stroke="var(--accent, #1B4FD8)" stroke-width="2" stroke-linecap="round"/>' +
      // Central stand & triangular fulcrum
      '<line x1="240" y1="130" x2="240" y2="240" stroke="var(--ink, #181E2E)" stroke-width="2.25"/>' +
      '<polygon points="240,226 264,256 216,256" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="1.75"/>' +
      '<line x1="192" y1="256" x2="288" y2="256" stroke="var(--ink, #181E2E)" stroke-width="2" stroke-linecap="round"/>' +
      // Balance beam
      '<line x1="104" y1="' + ly + '" x2="376" y2="' + ry + '" stroke="var(--accent, #1B4FD8)" stroke-width="2.75" stroke-linecap="round"/>' +
      '<circle cx="240" cy="130" r="7" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="2.25"/>' +
      // Left pan & hanger (widened to 156x52)
      '<line x1="104" y1="' + ly + '" x2="104" y2="' + (ly + 38) + '" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5"/>' +
      '<rect x="26" y="' + (ly + 38) + '" width="156" height="52" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="1.5"/>' +
      renderSvgText(spec.leftLabel, 104, ly + 69, { maxWidth: 140, fontSize: 15, minSize: 12, maxLines: 2 }) +
      // Right pan & hanger (widened to 156x52)
      '<line x1="376" y1="' + ry + '" x2="376" y2="' + (ry + 38) + '" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5"/>' +
      '<rect x="298" y="' + (ry + 38) + '" width="156" height="52" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="' + (tilt ? 'var(--accent, #1B4FD8)' : 'var(--success, #0B7A5C)') + '" stroke-width="1.5"/>' +
      renderSvgText(spec.rightLabel, 376, ry + 69, { maxWidth: 140, fontSize: 15, minSize: 12, maxLines: 2 })
    );
  }

  function renderDataVariable(spec) {
    return (
      // Chart plot container
      '<rect x="96" y="50" width="324" height="196" rx="8" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #DDDAD0)" stroke-width="1.25"/>' +
      // Subtle horizontal reference gridlines
      '<g stroke="var(--border, #DDDAD0)" stroke-width="1" stroke-dasharray="3 4">' +
        '<line x1="96" y1="100" x2="420" y2="100"/>' +
        '<line x1="96" y1="148" x2="420" y2="148"/>' +
        '<line x1="96" y1="196" x2="420" y2="196"/>' +
      '</g>' +
      // Axes
      '<line x1="96" y1="246" x2="420" y2="246" stroke="var(--ink, #181E2E)" stroke-width="2" stroke-linecap="round"/>' +
      '<line x1="96" y1="246" x2="96" y2="50" stroke="var(--ink, #181E2E)" stroke-width="2" stroke-linecap="round"/>' +
      // Trend line (cobalt)
      '<line x1="120" y1="220" x2="392" y2="82" stroke="var(--accent, #1B4FD8)" stroke-width="2.25" stroke-linecap="round"/>' +
      // Control baseline (emerald dashed)
      '<line x1="120" y1="186" x2="392" y2="186" stroke="var(--success, #0B7A5C)" stroke-width="1.75" stroke-dasharray="5 4"/>' +
      // Plotted data nodes
      '<circle cx="140" cy="208" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="2"/>' +
      '<circle cx="196" cy="178" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="2"/>' +
      '<circle cx="252" cy="154" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="2"/>' +
      '<circle cx="308" cy="122" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="2"/>' +
      '<circle cx="368" cy="94" r="6.5" fill="var(--accent, #1B4FD8)"/>' +
      // Outlier / focal annotation dot
      '<circle cx="272" cy="92" r="5.5" fill="var(--warn, #B45309)"/>' +
      '<circle cx="272" cy="92" r="11" fill="none" stroke="var(--warn, #B45309)" stroke-width="1.25" stroke-dasharray="2 2"/>' +
      // Axis labels with adaptive sizing
      renderSvgText(spec.leftLabel, 258, 280, { maxWidth: 290, fontSize: 15, minSize: 12, maxLines: 1 }) +
      renderSvgText(spec.rightLabel, 66, 148, { maxWidth: 186, fontSize: 14.5, minSize: 12, fill: 'var(--ink-muted, #4A5166)', maxLines: 1, transform: 'rotate(-90 66 148)' })
    );
  }

  function renderFocusLens(spec) {
    return (
      // Peripheral context nodes
      '<g fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #DDDAD0)" stroke-width="1.5">' +
        '<circle cx="174" cy="96" r="8"/>' +
        '<circle cx="306" cy="96" r="8"/>' +
        '<circle cx="174" cy="224" r="8"/>' +
        '<circle cx="306" cy="224" r="8"/>' +
      '</g>' +
      // Concentric architectural aperture rings (solid backing under accent-soft circle)
      '<circle cx="240" cy="160" r="68" fill="none" stroke="var(--border-strong, #878377)" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.45"/>' +
      '<circle cx="240" cy="160" r="44" fill="var(--surface-elevated, #FFFFFF)"/>' +
      '<circle cx="240" cy="160" r="44" fill="var(--accent-soft, #EBF0FE)" stroke="var(--accent, #1B4FD8)" stroke-width="1.75"/>' +
      '<circle cx="240" cy="160" r="19" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="2.25"/>' +
      '<circle cx="240" cy="160" r="6.5" fill="var(--accent, #1B4FD8)"/>' +
      // Crosshair hairline ticks
      '<g stroke="var(--accent, #1B4FD8)" stroke-width="1.5" stroke-linecap="round">' +
        '<line x1="240" y1="100" x2="240" y2="114"/>' +
        '<line x1="240" y1="206" x2="240" y2="220"/>' +
        '<line x1="180" y1="160" x2="194" y2="160"/>' +
        '<line x1="286" y1="160" x2="300" y2="160"/>' +
      '</g>' +
      // Left callout (widened to 142x50, x=16..158)
      '<line x1="172" y1="160" x2="158" y2="160" stroke="var(--ink-muted, #4A5166)" stroke-width="1.5"/>' +
      '<rect x="16" y="135" width="142" height="50" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #DDDAD0)" stroke-width="1.5"/>' +
      renderSvgText(spec.leftLabel, 87, 165, { maxWidth: 126, fontSize: 14.5, minSize: 11.5, fill: 'var(--ink-muted, #4A5166)', maxLines: 2 }) +
      // Right callout (widened to 142x50, x=322..464)
      '<line x1="308" y1="160" x2="322" y2="160" stroke="var(--accent, #1B4FD8)" stroke-width="1.5"/>' +
      '<rect x="322" y="135" width="142" height="50" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1B4FD8)" stroke-width="1.75"/>' +
      renderSvgText(spec.rightLabel, 393, 165, { maxWidth: 126, fontSize: 14.5, minSize: 11.5, maxLines: 2 })
    );
  }

  function renderProcessSteps(spec) {
    return (
      // Connecting arrows between steps
      '<line x1="152" y1="142" x2="196" y2="142" stroke="var(--success, #0B7A5C)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M190 136l8 6-8 6" fill="none" stroke="var(--success, #0B7A5C)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<line x1="278" y1="142" x2="322" y2="142" stroke="var(--accent, #1B4FD8)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M316 136l8 6-8 6" fill="none" stroke="var(--accent, #1B4FD8)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Step 1 (Completed emerald)
      '<rect x="64" y="102" width="88" height="80" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0B7A5C)" stroke-width="1.75"/>' +
      '<circle cx="108" cy="142" r="16" fill="var(--surface, #ECE8DC)" stroke="var(--success, #0B7A5C)" stroke-width="1.75"/>' +
      '<text x="108" y="147.5" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="15" font-weight="700" fill="var(--success, #0B7A5C)">1</text>' +
      // Step 2 (Active cobalt with solid backing under translucent accent-soft fill)
      '<rect x="196" y="94" width="88" height="96" rx="10" fill="var(--surface-elevated, #FFFFFF)"/>' +
      '<rect x="196" y="94" width="88" height="96" rx="10" fill="var(--accent-soft, #EBF0FE)" stroke="var(--accent, #1B4FD8)" stroke-width="2"/>' +
      '<circle cx="240" cy="142" r="18" fill="var(--accent, #1B4FD8)"/>' +
      '<text x="240" y="147.5" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="15" font-weight="700" fill="var(--accent-ink, #FFFFFF)">2</text>' +
      // Step 3 (Outcome)
      '<rect x="328" y="102" width="88" height="80" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #181E2E)" stroke-width="1.75"/>' +
      '<circle cx="372" cy="142" r="16" fill="var(--surface, #ECE8DC)" stroke="var(--ink, #181E2E)" stroke-width="1.75"/>' +
      '<text x="372" y="147.5" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="15" font-weight="700" fill="var(--ink, #181E2E)">3</text>' +
      // Bottom anchor labels with clean width & 2-line wrap
      renderSvgText(spec.leftLabel, 108, 224, { maxWidth: 168, fontSize: 15, minSize: 12, fill: 'var(--ink-muted, #4A5166)', maxLines: 2 }) +
      renderSvgText(spec.rightLabel, 372, 224, { maxWidth: 168, fontSize: 15, minSize: 12, maxLines: 2 })
    );
  }

  /**
   * Renders a crisp, CSP-safe Brilliant.org / Notion geometric SVG visual diagram (480x320).
   * Backward-compatible with 1, 2, or 3 arguments:
   *   renderConceptSvg(vocab)
   *   renderConceptSvg(vocab, manifestEntry)
   *   renderConceptSvg(vocab, manifestEntry, opts)  // e.g. { hideWord: true, standalone: false }
   * By default omits role="img" (using aria-hidden="true" focusable="false") so wrapping
   * inside <figure role="img" aria-label="..."> never creates nested role="img" conflicts.
   */
  function renderConceptSvg(vocab, manifestEntry, opts) {
    var v = vocab || {};
    var o = opts || {};
    var spec = inferDiagramSpec(v, manifestEntry, o);
    var body = '';

    switch (spec.archetype) {
      case 'contrast-arrows':  body = renderContrastArrows(spec); break;
      case 'timeline-order':   body = renderTimelineOrder(spec, v); break;
      case 'quantity-gauge':   body = renderQuantityGauge(spec, v); break;
      case 'cause-effect':     body = renderCauseEffect(spec); break;
      case 'conditional-fork': body = renderConditionalFork(spec); break;
      case 'rule-strength':    body = renderRuleStrength(spec, v); break;
      case 'cycle-habit':      body = renderCycleHabit(spec); break;
      case 'grammar-bridge':   body = renderGrammarBridge(spec); break;
      case 'scale-balance':    body = renderScaleBalance(spec, v); break;
      case 'data-variable':    body = renderDataVariable(spec); break;
      case 'process-steps':    body = renderProcessSteps(spec); break;
      case 'focus-lens':
      default:                 body = renderFocusLens(spec); break;
    }

    var isStandalone = !!(o.standalone === true && !o.insideFigure);
    var ariaAttrs;
    if (isStandalone) {
      var ariaText = spec.hideWord
        ? (spec.title + ': ' + spec.leftLabel + ' / ' + spec.rightLabel)
        : (spec.title + ': ' + spec.leftLabel + ' / ' + spec.rightLabel);
      ariaAttrs = ' role="img" aria-label="' + escapeXml(ariaText) + '"';
    } else {
      ariaAttrs = ' aria-hidden="true" focusable="false"';
    }

    return (
      '<svg class="vocab-diagram-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320" width="480" height="320"' +
      ariaAttrs +
      ' data-archetype="' + escapeXml(spec.archetype) + '"' +
      (spec.hideWord ? ' data-masked="1"' : '') + '>' +
        renderCanvasChrome(isStandalone) +
        body +
      '</svg>'
    );
  }

  function renderIconSvg(iconKey) {
    var paths = ICONS[iconKey] || ICONS.spark;
    return '<svg class="vocab-concept-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      paths +
      '</svg>';
  }

  /**
   * Renders a crisp, CSP-safe Semantic Concept Card (zero inline styles).
   * Used both for legacy `kind: "concept"` entries and offline fallback.
   */
  function renderConceptCard(vocabItem, opts) {
    var v = vocabItem || {};
    var o = opts || {};
    var info = classifyConcept(v);

    var en = String(v.en || '').trim();
    var pos = String(v.pos || '').trim();
    var cefr = String(v.cefr || '').trim();
    var vi = String(v.vi || '').trim();
    var hideWord = !!o.hideWord;
    var compact = !!o.compact;
    var isFallback = !!o.isFallback;
    var extraClass = sanitizeClassNames(o.className);

    var classes = ['vocab-concept', 'tone-' + info.accentTone];
    if (compact) classes.push('vocab-concept--compact');
    if (isFallback) classes.push('vocab-concept-fallback');
    if (hideWord) classes.push('vocab-concept--masked');
    if (extraClass) classes.push(extraClass);

    var metaParts = [];
    if (pos) metaParts.push(pos);
    if (cefr) metaParts.push(cefr);

    var primaryDisplay = '';
    var secondaryDisplay = '';
    if (hideWord) {
      primaryDisplay = vi ? escapeHtml(vi) : 'Gợi ý khái niệm';
      secondaryDisplay = info.collocation
        ? escapeHtml(maskTermInPhrase(info.collocation, en))
        : (pos ? escapeHtml('Từ loại: ' + pos) : 'Nhớ lại từ tiếng Anh');
    } else {
      primaryDisplay = escapeHtml(en || 'Vocabulary');
      secondaryDisplay = info.collocation
        ? escapeHtml(info.collocation)
        : (vi ? escapeHtml(vi) : '');
    }

    var ariaParts = [hideWord ? 'Thẻ gợi ý khái niệm' : ('Thẻ khái niệm: ' + (en || 'từ vựng'))];
    if (cefr) ariaParts.push(cefr);
    ariaParts.push(info.categoryLabel);

    var html = '<div class="' + classes.join(' ') + '"' +
      ' data-category="' + escapeHtml(info.category) + '"' +
      ' data-tone="' + escapeHtml(info.accentTone) + '"' +
      (isFallback ? ' data-fallback="true"' : '') +
      ' role="img" aria-label="' + escapeHtml(ariaParts.join(' · ')) + '">' +
        '<div class="vocab-concept-top">' +
          '<span class="vocab-concept-cat">' +
            renderIconSvg(info.iconKey) +
            '<span class="vocab-concept-cat-label">' + escapeHtml(info.categoryLabel) + '</span>' +
          '</span>' +
          (metaParts.length ? '<span class="vocab-concept-meta">' + escapeHtml(metaParts.join(' · ')) + '</span>' : '') +
        '</div>' +
        '<div class="vocab-concept-body">' +
          '<div class="vocab-concept-term">' + primaryDisplay + '</div>' +
          (secondaryDisplay ? '<div class="vocab-concept-clue">' + secondaryDisplay + '</div>' : '') +
        '</div>' +
        (isFallback ? '<div class="vocab-concept-foot"><span class="vocab-concept-offline-tag">Ngoại tuyến · Thẻ khái niệm</span></div>' : '') +
      '</div>';

    return html;
  }

  /**
   * Renders custom image, lazy-loaded 3:2 WebP photo, Brilliant SVG diagram (`kind: "diagram"`),
   * or Semantic Concept Card (`kind: "concept"`), with zero inline style=/on*= attributes.
   */
  function renderCardMedia(vocabItem, opts) {
    var v = vocabItem || {};
    var o = opts || {};
    var hideWord = !!o.hideWord;
    var compact = !!o.compact;
    var eager = !!o.eager;
    var extraClass = sanitizeClassNames(o.className);

    var customUrl = typeof o.customImageUrl === 'string'
      ? o.customImageUrl.trim()
      : (typeof v.customImg === 'string' ? v.customImg.trim() : '');

    if (!o.forceDiagram && customUrl && isSafeDataImageUrl(customUrl)) {
      var customClasses = ['vocab-media', 'vocab-media--custom'];
      if (compact) customClasses.push('vocab-media--compact');
      if (hideWord) customClasses.push('vocab-media--clue');
      if (extraClass) customClasses.push(extraClass);
      var customAlt = hideWord
        ? 'Ảnh cá nhân gợi ý từ vựng'
        : String(v.en ? (v.vi ? v.en + ': ' + v.vi : v.en) : 'Ảnh cá nhân từ vựng');
      return '<figure class="' + customClasses.join(' ') + '">' +
        '<img class="vocab-photo" src="' + escapeHtml(customUrl) + '" width="480" height="320" loading="' + (eager ? 'eager' : 'lazy') + '" decoding="async" alt="' + escapeHtml(customAlt) + '">' +
      '</figure>';
    }

    var imgUrl = typeof v.img === 'string' ? v.img.trim() : '';

    if (o.forceDiagram || v.kind === 'diagram' || (!imgUrl && v.diagram && typeof v.diagram === 'object')) {
      var diagClasses = ['vocab-media', 'vocab-media--diagram'];
      if (compact) diagClasses.push('vocab-media--compact');
      if (hideWord) diagClasses.push('vocab-media--clue');
      if (extraClass) diagClasses.push(extraClass);
      var diagAria = hideWord
        ? 'Sơ đồ khái niệm gợi ý từ vựng'
        : ('Sơ đồ khái niệm: ' + String(v.en || 'từ vựng'));
      return '<figure class="' + diagClasses.join(' ') + '" role="img" aria-label="' + escapeHtml(diagAria) + '">' +
        renderConceptSvg(v, o.manifestEntry || v, { hideWord: hideWord, insideFigure: true }) +
      '</figure>';
    }

    if (!imgUrl || !isSafeImageUrl(imgUrl)) {
      return renderConceptCard(v, o);
    }

    var showAttribution = o.showAttribution !== undefined ? !!o.showAttribution : !hideWord;

    var classes = ['vocab-media'];
    if (compact) classes.push('vocab-media--compact');
    if (hideWord) classes.push('vocab-media--clue');
    if (extraClass) classes.push(extraClass);

    var rawAlt = hideWord
      ? 'Hình minh họa gợi ý từ vựng'
      : String(v.imgAlt || (v.en ? (v.vi ? v.en + ': ' + v.vi : v.en) : 'Minh họa từ vựng'));
    var altText = rawAlt.replace(/\s*\u2014\s*/g, ': ');

    var credit = String(v.imgCredit || v.author || '').trim();
    var license = String(v.imgLicense || v.license || '').trim();
    var source = String(v.imgSource || v.source || '').trim();
    var sourceUrl = String(v.imgSourceUrl || v.sourceUrl || '').trim();

    var attributionHtml = '';
    if (showAttribution && (credit || license || source)) {
      var titleParts = [];
      if (credit) titleParts.push('Tác giả: ' + credit);
      if (license) titleParts.push('Giấy phép: ' + license);
      if (source) titleParts.push('Nguồn: ' + source);
      var tooltipTitle = titleParts.join(' · ');

      var bodyParts = [];
      if (credit) bodyParts.push('<span class="vocab-credit-author">' + escapeHtml(credit) + '</span>');
      if (license) bodyParts.push('<span class="vocab-credit-license">' + escapeHtml(license) + '</span>');
      if (source) {
        if (isSafeExternalUrl(sourceUrl)) {
          bodyParts.push('<a class="vocab-credit-link" href="' + escapeHtml(sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(source) + '</a>');
        } else {
          bodyParts.push('<span class="vocab-credit-source">' + escapeHtml(source) + '</span>');
        }
      }

      attributionHtml =
        '<details class="vocab-credit">' +
          '<summary class="vocab-credit-btn" aria-label="Thông tin bản quyền ảnh" title="' + escapeHtml(tooltipTitle) + '">i</summary>' +
          '<div class="vocab-credit-popover">' + bodyParts.join(' · ') + '</div>' +
        '</details>';
    }

    var figureAttrs = [
      'class="' + classes.join(' ') + '"',
      'data-vocab-en="' + escapeHtml(v.en || '') + '"',
      'data-vocab-pos="' + escapeHtml(v.pos || '') + '"',
      'data-vocab-cefr="' + escapeHtml(v.cefr || '') + '"',
      'data-vocab-vi="' + escapeHtml(v.vi || '') + '"',
      'data-vocab-day="' + escapeHtml(v.day || '') + '"',
      'data-vocab-stage="' + escapeHtml(v.stage || '') + '"',
      'data-vocab-example="' + escapeHtml(v.example || '') + '"',
      'data-vocab-hide-word="' + (hideWord ? '1' : '0') + '"',
      'data-vocab-compact="' + (compact ? '1' : '0') + '"'
    ];

    return '<figure ' + figureAttrs.join(' ') + '>' +
      '<img class="vocab-photo"' +
        ' src="' + escapeHtml(imgUrl) + '"' +
        ' width="480" height="320"' +
        ' loading="' + (eager ? 'eager' : 'lazy') + '"' +
        ' decoding="async"' +
        ' alt="' + escapeHtml(altText) + '">' +
      attributionHtml +
    '</figure>';
  }

  function swapFigureToConceptCard(imgEl) {
    if (!imgEl || !imgEl.closest) return;
    var figure = imgEl.closest('figure.vocab-media');
    if (!figure || !figure.parentNode || figure.getAttribute('data-fallback-done') === '1') return;
    figure.setAttribute('data-fallback-done', '1');

    var vocabItem = {
      en: figure.getAttribute('data-vocab-en') || '',
      pos: figure.getAttribute('data-vocab-pos') || '',
      cefr: figure.getAttribute('data-vocab-cefr') || '',
      vi: figure.getAttribute('data-vocab-vi') || '',
      day: Number(figure.getAttribute('data-vocab-day')) || 0,
      stage: Number(figure.getAttribute('data-vocab-stage')) || 0,
      example: figure.getAttribute('data-vocab-example') || ''
    };
    var hideWord = figure.getAttribute('data-vocab-hide-word') === '1';
    var compact = figure.getAttribute('data-vocab-compact') === '1';

    var fallbackHtml = renderConceptCard(vocabItem, {
      isFallback: true,
      hideWord: hideWord,
      compact: compact
    });

    if (typeof document !== 'undefined' && document.createElement) {
      var tpl = document.createElement('template');
      tpl.innerHTML = fallbackHtml;
      var cardNode = tpl.content && tpl.content.firstElementChild;
      if (cardNode && figure.parentNode) {
        figure.parentNode.replaceChild(cardNode, figure);
      }
    }
  }

  function attachImageFallbackHandler(rootEl) {
    if (!rootEl || typeof rootEl.addEventListener !== 'function') return;

    if (boundRoots && !boundRoots.has(rootEl)) {
      boundRoots.add(rootEl);
      rootEl.addEventListener('error', function (event) {
        var target = event && event.target;
        if (!target || target.tagName !== 'IMG') return;
        if (!target.classList || !target.classList.contains('vocab-photo')) return;
        swapFigureToConceptCard(target);
      }, true);
    }

    if (typeof rootEl.querySelectorAll === 'function') {
      var imgs = rootEl.querySelectorAll('img.vocab-photo');
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i];
        if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) {
          swapFigureToConceptCard(img);
        }
      }
    }
  }

  return {
    CATEGORIES: CATEGORIES,
    DIAGRAM_ARCHETYPES: DIAGRAM_ARCHETYPES,
    classifyConcept: classifyConcept,
    inferDiagramSpec: inferDiagramSpec,
    maskDiagramLabel: maskDiagramLabel,
    isSafeImageUrl: isSafeImageUrl,
    isSafeDataImageUrl: isSafeDataImageUrl,
    renderConceptSvg: renderConceptSvg,
    renderCardMedia: renderCardMedia,
    renderConceptCard: renderConceptCard,
    attachImageFallbackHandler: attachImageFallbackHandler
  };
});
