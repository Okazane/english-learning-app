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
    grammar:      { key: 'grammar',      label: 'Ngữ pháp & Cấu trúc',   accentTone: 'slate',  iconKey: 'grammar' },
    science:      { key: 'science',      label: 'Khoa học & Tự nhiên',   accentTone: 'teal',   iconKey: 'science' },
    tech:         { key: 'tech',         label: 'Công nghệ & Dữ liệu',   accentTone: 'blue',   iconKey: 'tech' },
    law:          { key: 'law',          label: 'Pháp luật & Chính sách',accentTone: 'indigo', iconKey: 'law' },
    finance:      { key: 'finance',      label: 'Kinh tế & Quản trị',    accentTone: 'plum',   iconKey: 'finance' },
    rhetoric:     { key: 'rhetoric',     label: 'Học thuật & Lập luận',  accentTone: 'violet', iconKey: 'rhetoric' },
    mind:         { key: 'mind',         label: 'Tư duy & Tâm lý',       accentTone: 'violet', iconKey: 'mind' },
    globe:        { key: 'globe',        label: 'Xã hội & Toàn cầu',     accentTone: 'indigo', iconKey: 'globe' },
    culture:      { key: 'culture',      label: 'Văn hóa & Đời sống',    accentTone: 'plum',   iconKey: 'culture' },
    action:       { key: 'action',       label: 'Hành động & Diễn đạt',  accentTone: 'blue',   iconKey: 'action' },
    architecture: { key: 'architecture', label: 'Kiến trúc & Đô thị',    accentTone: 'teal',   iconKey: 'architecture' },
    spark:        { key: 'spark',        label: 'Khái niệm Cốt lõi',     accentTone: 'slate',  iconKey: 'spark' }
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

  var CUSTOM_DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=]+$/i;
  var SVG_FONT = "Inter, 'Segoe UI', system-ui, -apple-system, sans-serif";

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

  function inferDiagramSpec(vocab, manifestEntry) {
    var explicit = extractExplicitDiagram(vocab, manifestEntry);
    var inferred = inferArchetypeFromVocab(vocab);
    var archetype = (explicit && ARCHETYPE_SET[explicit.archetype])
      ? explicit.archetype
      : inferred.archetype;
    var defaults = ARCHETYPE_DEFAULTS[archetype] || ARCHETYPE_DEFAULTS['focus-lens'];

    var leftRaw = (explicit && typeof explicit.leftLabel === 'string' && explicit.leftLabel.trim())
      ? explicit.leftLabel
      : (inferred.archetype === archetype && inferred.leftLabel ? inferred.leftLabel : defaults.leftLabel);
    var rightRaw = (explicit && typeof explicit.rightLabel === 'string' && explicit.rightLabel.trim())
      ? explicit.rightLabel
      : (inferred.archetype === archetype && inferred.rightLabel ? inferred.rightLabel : defaults.rightLabel);
    var hintRaw = (explicit && typeof explicit.visualHint === 'string' && explicit.visualHint.trim())
      ? explicit.visualHint
      : (inferred.visualHint || '');

    return {
      archetype: archetype,
      leftLabel: clampLabel(leftRaw, 20) || defaults.leftLabel,
      rightLabel: clampLabel(rightRaw, 20) || defaults.rightLabel,
      visualHint: clampLabel(hintRaw, 60),
      title: defaults.title
    };
  }

  function renderDotGrid() {
    var dots = [];
    for (var x = 40; x <= 440; x += 40) {
      for (var y = 40; y <= 280; y += 40) {
        dots.push('<circle cx="' + x + '" cy="' + y + '" r="1" fill="var(--ink-muted, #475569)" opacity="0.22"/>');
      }
    }
    return '<g aria-hidden="true">' + dots.join('') + '</g>';
  }

  function renderCanvasChrome() {
    return (
      '<rect x="1" y="1" width="478" height="318" rx="12" fill="var(--surface, #F1F4F7)" stroke="var(--border, #E2E8F0)" stroke-width="1.25"/>' +
      renderDotGrid() +
      '<g stroke="var(--border, #E2E8F0)" stroke-width="1.25" fill="none" stroke-linecap="square" aria-hidden="true">' +
        '<path d="M16 26V16h10M454 16h10v10M16 294v10h10M454 304h10v-10"/>' +
      '</g>'
    );
  }

  function renderContrastArrows(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Center vertical architectural split rule
      '<line x1="240" y1="54" x2="240" y2="266" stroke="var(--border, #E2E8F0)" stroke-width="1.5" stroke-dasharray="4 4"/>' +
      // Left pillar card
      '<rect x="40" y="96" width="140" height="128" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #E2E8F0)" stroke-width="1.5"/>' +
      '<rect x="40" y="96" width="140" height="6" rx="3" fill="var(--accent, #1D4ED8)"/>' +
      '<circle cx="110" cy="144" r="14" fill="var(--accent-soft, #EFF6FF)" stroke="var(--accent, #1D4ED8)" stroke-width="1.75"/>' +
      '<path d="M104 144h12M112 139l5 5-5 5" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<text x="110" y="192" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      // Right pillar card
      '<rect x="300" y="96" width="140" height="128" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #E2E8F0)" stroke-width="1.5"/>' +
      '<rect x="300" y="96" width="140" height="6" rx="3" fill="var(--warn, #B45309)"/>' +
      '<circle cx="370" cy="144" r="14" fill="var(--surface, #F1F4F7)" stroke="var(--warn, #B45309)" stroke-width="1.75"/>' +
      '<path d="M376 144h-12M368 139l-5 5 5 5" fill="none" stroke="var(--warn, #B45309)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<text x="370" y="192" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>' +
      // Upper rightward arrow & lower opposing leftward arrow
      '<path d="M188 128h98" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M279 121l9 7-9 7" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M292 192h-98" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M201 185l-9 7 9 7" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Central pivot diamond
      '<polygon points="240,148 252,160 240,172 228,160" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="1.75"/>' +
      '<circle cx="240" cy="160" r="3" fill="var(--ink, #0F172A)"/>'
    );
  }

  function renderTimelineOrder(spec, vocab) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    var text = (String((vocab && vocab.en) || '') + ' ' + spec.visualHint).toLowerCase();
    var highlightPast = /\b(prior|before|used to|past|earlier|ago|previous|yesterday)\b/.test(text);
    var highlightFuture = /\b(tomorrow|future|after|later|subsequent|eventually|upcoming|next)\b/.test(text);
    var activeX = highlightPast ? 132 : (highlightFuture ? 348 : 240);
    var spanLeft = highlightPast ? 132 : 240;
    var spanRight = highlightFuture ? 348 : 240;

    return (
      // Main architectural axis
      '<line x1="48" y1="168" x2="424" y2="168" stroke="var(--ink, #0F172A)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M416 161l10 7-10 7" fill="none" stroke="var(--ink, #0F172A)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Calibrated tick marks
      '<g stroke="var(--border, #E2E8F0)" stroke-width="1.5">' +
        '<line x1="88" y1="160" x2="88" y2="176"/>' +
        '<line x1="186" y1="160" x2="186" y2="176"/>' +
        '<line x1="294" y1="160" x2="294" y2="176"/>' +
        '<line x1="392" y1="160" x2="392" y2="176"/>' +
      '</g>' +
      // Highlighted active span segment
      (spanLeft !== spanRight
        ? '<line x1="' + spanLeft + '" y1="168" x2="' + spanRight + '" y2="168" stroke="var(--accent, #1D4ED8)" stroke-width="4" stroke-linecap="round"/>'
        : '<line x1="132" y1="168" x2="348" y2="168" stroke="var(--accent, #1D4ED8)" stroke-width="3.5" stroke-linecap="round"/>') +
      // Node 1 (Earlier)
      '<circle cx="132" cy="168" r="10" fill="' + (highlightPast ? 'var(--accent, #1D4ED8)' : 'var(--surface-elevated, #FFFFFF)') + '" stroke="var(--accent, #1D4ED8)" stroke-width="2.25"/>' +
      '<line x1="132" y1="152" x2="132" y2="120" stroke="var(--border, #E2E8F0)" stroke-width="1.5"/>' +
      '<rect x="64" y="84" width="136" height="36" rx="8" fill="var(--surface-elevated, #FFFFFF)" stroke="' + (highlightPast ? 'var(--accent, #1D4ED8)' : 'var(--border, #E2E8F0)') + '" stroke-width="1.5"/>' +
      '<text x="132" y="107" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      // Center reference node (Now)
      '<circle cx="240" cy="168" r="7" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="2"/>' +
      '<text x="240" y="206" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13" font-weight="500" fill="var(--ink-muted, #475569)">Now</text>' +
      // Node 3 (Later)
      '<circle cx="348" cy="168" r="10" fill="' + (highlightFuture ? 'var(--accent, #1D4ED8)' : 'var(--surface-elevated, #FFFFFF)') + '" stroke="var(--success, #0F766E)" stroke-width="2.25"/>' +
      '<line x1="348" y1="152" x2="348" y2="120" stroke="var(--border, #E2E8F0)" stroke-width="1.5"/>' +
      '<rect x="280" y="84" width="136" height="36" rx="8" fill="var(--surface-elevated, #FFFFFF)" stroke="' + (highlightFuture ? 'var(--accent, #1D4ED8)' : 'var(--border, #E2E8F0)') + '" stroke-width="1.5"/>' +
      '<text x="348" y="107" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>' +
      // Outer focus ring on active node
      '<circle cx="' + activeX + '" cy="168" r="18" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      // Directional arc above showing order
      '<path d="M150 236 Q240 258 330 236" fill="none" stroke="var(--ink-muted, #475569)" stroke-width="1.5" stroke-linecap="round"/>' +
      '<path d="M322 232l9 4-6 8" fill="none" stroke="var(--ink-muted, #475569)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'
    );
  }

  function renderQuantityGauge(spec, vocab) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    var text = (String((vocab && vocab.en) || '') + ' ' + spec.leftLabel + ' ' + spec.rightLabel + ' ' + spec.visualHint).toLowerCase();

    var filledCount = 5;
    var fillColor = 'var(--accent, #1D4ED8)';
    if (/\b(a few|a little|some|moderate|several|partial)\b/.test(text)) {
      filledCount = 4;
      fillColor = 'var(--accent, #1D4ED8)';
    } else if (/\b(few|little|almost 0|scarce|low|shortage|deficit|rare|minimal|hardly|barely)\b/.test(text)) {
      filledCount = 2;
      fillColor = 'var(--warn, #B45309)';
    } else if (/\b(plenty|abundant|ample|surplus|majority|high|many|much|excess|full|all)\b/.test(text)) {
      filledCount = 9;
      fillColor = 'var(--success, #0F766E)';
    }

    var segs = [];
    var startX = 66;
    var segW = 30;
    var gap = 5;
    for (var i = 0; i < 10; i++) {
      var x = startX + i * (segW + gap);
      var isOn = i < filledCount;
      segs.push(
        '<rect x="' + x + '" y="128" width="' + segW + '" height="64" rx="5" fill="' +
        (isOn ? fillColor : 'var(--surface, #F1F4F7)') +
        '" stroke="' + (isOn ? fillColor : 'var(--border, #E2E8F0)') +
        '" stroke-width="1.5"/>'
      );
    }

    var pointerX = startX + Math.max(0, filledCount - 1) * (segW + gap) + Math.round(segW / 2);

    return (
      // Outer calibrated meter housing
      '<rect x="52" y="114" width="376" height="92" rx="12" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #E2E8F0)" stroke-width="1.5"/>' +
      segs.join('') +
      // Calibrated pointer triangle above filled level
      '<polygon points="' + pointerX + ',106 ' + (pointerX - 7) + ',94 ' + (pointerX + 7) + ',94" fill="' + fillColor + '"/>' +
      '<line x1="' + pointerX + '" y1="94" x2="' + pointerX + '" y2="74" stroke="' + fillColor + '" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      // Scale baseline ticks
      '<line x1="66" y1="226" x2="411" y2="226" stroke="var(--border, #E2E8F0)" stroke-width="1.5"/>' +
      '<line x1="66" y1="220" x2="66" y2="232" stroke="var(--ink-muted, #475569)" stroke-width="1.5"/>' +
      '<line x1="238" y1="220" x2="238" y2="232" stroke="var(--ink-muted, #475569)" stroke-width="1.5"/>' +
      '<line x1="411" y1="220" x2="411" y2="232" stroke="var(--ink-muted, #475569)" stroke-width="1.5"/>' +
      // Labels
      '<text x="66" y="256" text-anchor="start" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      '<text x="411" y="256" text-anchor="end" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>'
    );
  }

  function renderCauseEffect(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Left Cause card
      '<rect x="44" y="108" width="144" height="104" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="1.75"/>' +
      '<circle cx="72" cy="134" r="6" fill="var(--accent, #1D4ED8)"/>' +
      '<line x1="88" y1="134" x2="162" y2="134" stroke="var(--border, #E2E8F0)" stroke-width="2" stroke-linecap="round"/>' +
      '<text x="116" y="178" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14.5" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      // Architectural flow connector
      '<line x1="188" y1="160" x2="278" y2="160" stroke="var(--accent, #1D4ED8)" stroke-width="2.5" stroke-linecap="round"/>' +
      '<polygon points="288,160 272,151 272,169" fill="var(--accent, #1D4ED8)"/>' +
      '<circle cx="234" cy="160" r="10" fill="var(--accent-soft, #EFF6FF)" stroke="var(--accent, #1D4ED8)" stroke-width="1.5"/>' +
      '<circle cx="234" cy="160" r="3" fill="var(--accent, #1D4ED8)"/>' +
      // Right Effect card with emerald outcome bar
      '<rect x="292" y="108" width="144" height="104" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0F766E)" stroke-width="1.75"/>' +
      '<rect x="428" y="108" width="8" height="104" rx="4" fill="var(--success, #0F766E)"/>' +
      '<path d="M312 134l5 5 11-11" fill="none" stroke="var(--success, #0F766E)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<line x1="336" y1="134" x2="408" y2="134" stroke="var(--border, #E2E8F0)" stroke-width="2" stroke-linecap="round"/>' +
      '<text x="360" y="178" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14.5" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>'
    );
  }

  function renderConditionalFork(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Input stem
      '<line x1="48" y1="160" x2="112" y2="160" stroke="var(--ink, #0F172A)" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="48" cy="160" r="5" fill="var(--ink, #0F172A)"/>' +
      // Decision diamond
      '<polygon points="154,116 198,160 154,204 110,160" fill="var(--accent-soft, #EFF6FF)" stroke="var(--accent, #1D4ED8)" stroke-width="2"/>' +
      '<text x="154" y="167" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="20" font-weight="700" fill="var(--accent, #1D4ED8)">?</text>' +
      // Orthogonal upper branch (emerald)
      '<path d="M198 160 H232 V96 H274" fill="none" stroke="var(--success, #0F766E)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M268 90l8 6-8 6" fill="none" stroke="var(--success, #0F766E)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Orthogonal lower branch (amber)
      '<path d="M198 160 H232 V224 H274" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="5 4"/>' +
      '<path d="M268 218l8 6-8 6" fill="none" stroke="var(--warn, #B45309)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Upper outcome node
      '<rect x="282" y="68" width="152" height="56" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0F766E)" stroke-width="1.75"/>' +
      '<circle cx="306" cy="96" r="10" fill="var(--surface, #F1F4F7)" stroke="var(--success, #0F766E)" stroke-width="1.5"/>' +
      '<path d="M301 96l3.5 3.5 6.5-7" fill="none" stroke="var(--success, #0F766E)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<text x="372" y="101" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      // Lower outcome node
      '<rect x="282" y="196" width="152" height="56" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--warn, #B45309)" stroke-width="1.75"/>' +
      '<circle cx="306" cy="224" r="10" fill="var(--surface, #F1F4F7)" stroke="var(--warn, #B45309)" stroke-width="1.5"/>' +
      '<path d="M302 220l8 8M310 220l-8 8" fill="none" stroke="var(--warn, #B45309)" stroke-width="1.75" stroke-linecap="round"/>' +
      '<text x="372" y="229" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>'
    );
  }

  function renderRuleStrength(spec, vocab) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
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

    var activeColor = isProhibit ? 'var(--warn, #B45309)' : (level === 1 ? 'var(--success, #0F766E)' : 'var(--accent, #1D4ED8)');
    var bars = [
      { idx: 1, x: 98,  h: 44,  y: 196 },
      { idx: 2, x: 170, h: 80,  y: 160 },
      { idx: 3, x: 242, h: 116, y: 124 },
      { idx: 4, x: 314, h: 152, y: 88  }
    ];

    var barMarkup = bars.map(function (b) {
      var active = b.idx === level;
      var under = b.idx < level;
      var fill = active ? activeColor : (under ? 'var(--accent-soft, #EFF6FF)' : 'var(--surface-elevated, #FFFFFF)');
      var stroke = active ? activeColor : (under ? 'var(--accent, #1D4ED8)' : 'var(--border, #E2E8F0)');
      return (
        '<rect x="' + b.x + '" y="' + b.y + '" width="52" height="' + b.h + '" rx="7" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.75"/>' +
        (active
          ? '<circle cx="' + (b.x + 26) + '" cy="' + (b.y - 16) + '" r="6" fill="' + activeColor + '"/>'
          : '')
      );
    }).join('');

    return (
      '<line x1="72" y1="240" x2="408" y2="240" stroke="var(--ink, #0F172A)" stroke-width="1.75" stroke-linecap="round"/>' +
      barMarkup +
      '<text x="98" y="268" text-anchor="start" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink-muted, #475569)">' + L + '</text>' +
      '<text x="366" y="268" text-anchor="end" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>'
    );
  }

  function renderCycleHabit(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Outer architectural stadium track
      '<rect x="128" y="84" width="224" height="152" rx="76" fill="none" stroke="var(--border, #E2E8F0)" stroke-width="2" stroke-dasharray="5 5"/>' +
      // Top cobalt clockwise arc
      '<path d="M168 84 H312 A76 76 0 0 1 344 128" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M335 123l10 8 4-12" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Bottom emerald return arc
      '<path d="M312 236 H168 A76 76 0 0 1 136 192" fill="none" stroke="var(--success, #0F766E)" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M145 197l-10-8-4 12" fill="none" stroke="var(--success, #0F766E)" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Left phase card
      '<rect x="44" y="132" width="142" height="56" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="1.75"/>' +
      '<text x="115" y="165" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      // Right phase card
      '<rect x="294" y="132" width="142" height="56" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0F766E)" stroke-width="1.75"/>' +
      '<text x="365" y="165" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>' +
      // Center repeat emblem (clean concentric ring)
      '<circle cx="240" cy="160" r="18" fill="var(--accent-soft, #EFF6FF)" stroke="var(--accent, #1D4ED8)" stroke-width="1.5"/>' +
      '<circle cx="240" cy="160" r="5" fill="var(--accent, #1D4ED8)"/>'
    );
  }

  function renderGrammarBridge(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Left clause block
      '<rect x="40" y="148" width="148" height="82" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="1.75"/>' +
      '<line x1="60" y1="176" x2="168" y2="176" stroke="var(--border, #E2E8F0)" stroke-width="2" stroke-linecap="round"/>' +
      '<text x="114" y="206" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      // Right clause block
      '<rect x="292" y="148" width="148" height="82" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="1.75"/>' +
      '<line x1="312" y1="176" x2="420" y2="176" stroke="var(--border, #E2E8F0)" stroke-width="2" stroke-linecap="round"/>' +
      '<text x="366" y="206" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>' +
      // Structural arch bridge
      '<path d="M114 148 V116 Q114 88 142 88 H338 Q366 88 366 116 V148" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="2.5" stroke-linecap="round"/>' +
      // Bridge piers
      '<circle cx="114" cy="148" r="6" fill="var(--accent, #1D4ED8)"/>' +
      '<circle cx="366" cy="148" r="6" fill="var(--accent, #1D4ED8)"/>' +
      // Keystone clasp at crown
      '<rect x="206" y="70" width="68" height="36" rx="8" fill="var(--accent, #1D4ED8)"/>' +
      '<path d="M226 88h28M240 79v18" stroke="var(--surface-elevated, #FFFFFF)" stroke-width="2.25" stroke-linecap="round"/>' +
      // Baseline connecting dashed line
      '<line x1="188" y1="189" x2="292" y2="189" stroke="var(--border, #E2E8F0)" stroke-width="1.5" stroke-dasharray="4 4"/>'
    );
  }

  function renderScaleBalance(spec, vocab) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    var text = (String((vocab && vocab.en) || '') + ' ' + spec.visualHint).toLowerCase();
    var tilt = 0;
    if (/\b(bias|imbalance|outweigh|unfair|asymmetry|dominant|more)\b/.test(text)) {
      tilt = 10;
    }

    var ly = 132 - tilt;
    var ry = 132 + tilt;

    return (
      // Calibrated arc above fulcrum
      '<path d="M204 104 A44 44 0 0 1 276 104" fill="none" stroke="var(--border, #E2E8F0)" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      '<line x1="240" y1="88" x2="240" y2="106" stroke="var(--accent, #1D4ED8)" stroke-width="2" stroke-linecap="round"/>' +
      // Central stand & triangular fulcrum
      '<line x1="240" y1="132" x2="240" y2="238" stroke="var(--ink, #0F172A)" stroke-width="2.25"/>' +
      '<polygon points="240,224 264,254 216,254" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="1.75"/>' +
      '<line x1="192" y1="254" x2="288" y2="254" stroke="var(--ink, #0F172A)" stroke-width="2" stroke-linecap="round"/>' +
      // Balance beam
      '<line x1="112" y1="' + ly + '" x2="368" y2="' + ry + '" stroke="var(--accent, #1D4ED8)" stroke-width="2.75" stroke-linecap="round"/>' +
      '<circle cx="240" cy="132" r="7" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="2.25"/>' +
      // Left pan & hanger
      '<line x1="112" y1="' + ly + '" x2="112" y2="' + (ly + 40) + '" stroke="var(--ink-muted, #475569)" stroke-width="1.5"/>' +
      '<rect x="46" y="' + (ly + 40) + '" width="132" height="44" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="1.5"/>' +
      '<text x="112" y="' + (ly + 67) + '" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      // Right pan & hanger
      '<line x1="368" y1="' + ry + '" x2="368" y2="' + (ry + 40) + '" stroke="var(--ink-muted, #475569)" stroke-width="1.5"/>' +
      '<rect x="302" y="' + (ry + 40) + '" width="132" height="44" rx="9" fill="var(--surface-elevated, #FFFFFF)" stroke="' + (tilt ? 'var(--accent, #1D4ED8)' : 'var(--success, #0F766E)') + '" stroke-width="1.5"/>' +
      '<text x="368" y="' + (ry + 67) + '" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>'
    );
  }

  function renderDataVariable(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Chart plot container
      '<rect x="92" y="54" width="324" height="196" rx="8" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #E2E8F0)" stroke-width="1.25"/>' +
      // Subtle horizontal reference gridlines
      '<g stroke="var(--border, #E2E8F0)" stroke-width="1" stroke-dasharray="3 4">' +
        '<line x1="92" y1="104" x2="416" y2="104"/>' +
        '<line x1="92" y1="152" x2="416" y2="152"/>' +
        '<line x1="92" y1="200" x2="416" y2="200"/>' +
      '</g>' +
      // Axes
      '<line x1="92" y1="250" x2="416" y2="250" stroke="var(--ink, #0F172A)" stroke-width="2" stroke-linecap="round"/>' +
      '<line x1="92" y1="250" x2="92" y2="54" stroke="var(--ink, #0F172A)" stroke-width="2" stroke-linecap="round"/>' +
      // Trend line (cobalt)
      '<line x1="116" y1="224" x2="388" y2="86" stroke="var(--accent, #1D4ED8)" stroke-width="2.25" stroke-linecap="round"/>' +
      // Control baseline (emerald dashed)
      '<line x1="116" y1="190" x2="388" y2="190" stroke="var(--success, #0F766E)" stroke-width="1.75" stroke-dasharray="5 4"/>' +
      // Plotted data nodes
      '<circle cx="136" cy="212" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="2"/>' +
      '<circle cx="192" cy="182" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="2"/>' +
      '<circle cx="248" cy="158" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="2"/>' +
      '<circle cx="304" cy="126" r="5" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="2"/>' +
      '<circle cx="364" cy="98" r="6.5" fill="var(--accent, #1D4ED8)"/>' +
      // Outlier / focal annotation dot
      '<circle cx="268" cy="96" r="5.5" fill="var(--warn, #B45309)"/>' +
      '<circle cx="268" cy="96" r="11" fill="none" stroke="var(--warn, #B45309)" stroke-width="1.25" stroke-dasharray="2 2"/>' +
      // Axis labels
      '<text x="254" y="282" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink, #0F172A)">' + L + '</text>' +
      '<text x="72" y="152" text-anchor="middle" transform="rotate(-90 72 152)" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink-muted, #475569)">' + R + '</text>'
    );
  }

  function renderFocusLens(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Peripheral context nodes
      '<g fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #E2E8F0)" stroke-width="1.5">' +
        '<circle cx="148" cy="108" r="9"/>' +
        '<circle cx="332" cy="108" r="9"/>' +
        '<circle cx="148" cy="212" r="9"/>' +
        '<circle cx="332" cy="212" r="9"/>' +
      '</g>' +
      // Concentric architectural aperture rings
      '<circle cx="240" cy="160" r="88" fill="none" stroke="var(--border, #E2E8F0)" stroke-width="1.5" stroke-dasharray="4 4"/>' +
      '<circle cx="240" cy="160" r="56" fill="var(--accent-soft, #EFF6FF)" stroke="var(--accent, #1D4ED8)" stroke-width="1.75"/>' +
      '<circle cx="240" cy="160" r="22" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="2.25"/>' +
      '<circle cx="240" cy="160" r="7" fill="var(--accent, #1D4ED8)"/>' +
      // Crosshair hairline ticks
      '<g stroke="var(--accent, #1D4ED8)" stroke-width="1.5" stroke-linecap="round">' +
        '<line x1="240" y1="88" x2="240" y2="104"/>' +
        '<line x1="240" y1="216" x2="240" y2="232"/>' +
        '<line x1="168" y1="160" x2="184" y2="160"/>' +
        '<line x1="296" y1="160" x2="312" y2="160"/>' +
      '</g>' +
      // Left callout (Context)
      '<line x1="154" y1="160" x2="112" y2="160" stroke="var(--ink-muted, #475569)" stroke-width="1.25"/>' +
      '<rect x="28" y="140" width="116" height="40" rx="8" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--border, #E2E8F0)" stroke-width="1.5"/>' +
      '<text x="86" y="165" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink-muted, #475569)">' + L + '</text>' +
      // Right callout (Core focus)
      '<line x1="296" y1="160" x2="336" y2="160" stroke="var(--accent, #1D4ED8)" stroke-width="1.5"/>' +
      '<rect x="336" y="140" width="116" height="40" rx="8" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--accent, #1D4ED8)" stroke-width="1.75"/>' +
      '<text x="394" y="165" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="13.5" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>'
    );
  }

  function renderProcessSteps(spec) {
    var L = escapeXml(spec.leftLabel);
    var R = escapeXml(spec.rightLabel);
    return (
      // Connecting arrows between steps
      '<line x1="152" y1="146" x2="196" y2="146" stroke="var(--success, #0F766E)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M190 140l8 6-8 6" fill="none" stroke="var(--success, #0F766E)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<line x1="278" y1="146" x2="322" y2="146" stroke="var(--accent, #1D4ED8)" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M316 140l8 6-8 6" fill="none" stroke="var(--accent, #1D4ED8)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Step 1 (Completed emerald)
      '<rect x="64" y="106" width="88" height="80" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--success, #0F766E)" stroke-width="1.75"/>' +
      '<circle cx="108" cy="146" r="16" fill="var(--surface, #F1F4F7)" stroke="var(--success, #0F766E)" stroke-width="1.75"/>' +
      '<text x="108" y="151" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="700" fill="var(--success, #0F766E)">1</text>' +
      // Step 2 (Active cobalt with double border cue)
      '<rect x="196" y="98" width="88" height="96" rx="10" fill="var(--accent-soft, #EFF6FF)" stroke="var(--accent, #1D4ED8)" stroke-width="2"/>' +
      '<circle cx="240" cy="146" r="18" fill="var(--accent, #1D4ED8)"/>' +
      '<text x="240" y="151" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="700" fill="var(--surface-elevated, #FFFFFF)">2</text>' +
      // Step 3 (Outcome)
      '<rect x="328" y="106" width="88" height="80" rx="10" fill="var(--surface-elevated, #FFFFFF)" stroke="var(--ink, #0F172A)" stroke-width="1.75"/>' +
      '<circle cx="372" cy="146" r="16" fill="var(--surface, #F1F4F7)" stroke="var(--ink, #0F172A)" stroke-width="1.75"/>' +
      '<text x="372" y="151" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="700" fill="var(--ink, #0F172A)">3</text>' +
      // Bottom anchor labels
      '<text x="108" y="226" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink-muted, #475569)">' + L + '</text>' +
      '<text x="372" y="226" text-anchor="middle" font-family="' + SVG_FONT + '" font-size="14" font-weight="600" fill="var(--ink, #0F172A)">' + R + '</text>'
    );
  }

  /**
   * Renders a crisp, CSP-safe Brilliant.org / Notion geometric SVG visual diagram (480x320).
   * Backward-compatible when called with 1 argument (`renderConceptSvg(vocab)`)
   * or 2 arguments (`renderConceptSvg(vocab, manifestEntry)`).
   */
  function renderConceptSvg(vocab, manifestEntry) {
    var v = vocab || {};
    var spec = inferDiagramSpec(v, manifestEntry);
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

    var ariaText = spec.title + ': ' + spec.leftLabel + ' / ' + spec.rightLabel;
    return (
      '<svg class="vocab-diagram-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320" width="480" height="320" role="img" aria-label="' +
      escapeXml(ariaText) +
      '" data-archetype="' + escapeXml(spec.archetype) + '">' +
        renderCanvasChrome() +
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
        (isFallback ? '<div class="vocab-concept-foot"><span class="vocab-concept-offline-tag">Offline · Thẻ khái niệm</span></div>' : '') +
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
      return '<figure class="' + diagClasses.join(' ') + '">' +
        renderConceptSvg(v, o.manifestEntry || v) +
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
    isSafeImageUrl: isSafeImageUrl,
    isSafeDataImageUrl: isSafeDataImageUrl,
    renderConceptSvg: renderConceptSvg,
    renderCardMedia: renderCardMedia,
    renderConceptCard: renderConceptCard,
    attachImageFallbackHandler: attachImageFallbackHandler
  };
});
