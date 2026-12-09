/* English Learning App — Vocabulary Visual & Semantic Concept Card Helper (v4.0)
 * Exposes window.EngVocabVisual (UMD: browser global + Node CommonJS).
 *
 * Strictly CSP-safe (`style-src 'self'`, `script-src 'self'`, `img-src 'self' data: blob:`):
 * - ZERO inline `style="..."` attributes anywhere in generated HTML.
 * - ZERO inline event handlers (`onerror=`, `onclick=`).
 * - Offline / uncached photo failures swap smoothly to a Semantic Concept Card via
 *   capturing `error` event delegation in `attachImageFallbackHandler(rootEl)`.
 */
(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.EngVocabVisual = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  var boundRoots = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

  var CATEGORIES = {
    grammar: {
      key: 'grammar',
      label: 'Ngữ pháp & Cấu trúc',
      accentTone: 'slate',
      iconKey: 'grammar'
    },
    science: {
      key: 'science',
      label: 'Khoa học & Tự nhiên',
      accentTone: 'teal',
      iconKey: 'science'
    },
    tech: {
      key: 'tech',
      label: 'Công nghệ & Dữ liệu',
      accentTone: 'blue',
      iconKey: 'tech'
    },
    law: {
      key: 'law',
      label: 'Pháp luật & Chính sách',
      accentTone: 'indigo',
      iconKey: 'law'
    },
    finance: {
      key: 'finance',
      label: 'Kinh tế & Quản trị',
      accentTone: 'plum',
      iconKey: 'finance'
    },
    rhetoric: {
      key: 'rhetoric',
      label: 'Học thuật & Lập luận',
      accentTone: 'violet',
      iconKey: 'rhetoric'
    },
    mind: {
      key: 'mind',
      label: 'Tư duy & Tâm lý',
      accentTone: 'violet',
      iconKey: 'mind'
    },
    globe: {
      key: 'globe',
      label: 'Xã hội & Toàn cầu',
      accentTone: 'indigo',
      iconKey: 'globe'
    },
    culture: {
      key: 'culture',
      label: 'Văn hóa & Đời sống',
      accentTone: 'plum',
      iconKey: 'culture'
    },
    action: {
      key: 'action',
      label: 'Hành động & Diễn đạt',
      accentTone: 'blue',
      iconKey: 'action'
    },
    architecture: {
      key: 'architecture',
      label: 'Kiến trúc & Đô thị',
      accentTone: 'teal',
      iconKey: 'architecture'
    },
    spark: {
      key: 'spark',
      label: 'Khái niệm Cốt lõi',
      accentTone: 'slate',
      iconKey: 'spark'
    }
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

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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

    // 1. Explicit grammar metalanguage / function words
    if (
      pos === 'conj' || pos === 'conj phr' || pos === 'modal' || pos === 'modal phr' ||
      pos === 'det' || pos === 'det phr' || pos === 'prep/adv' || pos === 'prep phr' ||
      /\b(clause|tense|verb|infinitive|gerund|participle|passive voice|active voice|reported speech|direct speech|conjunction|quantifier|preposition|exclamation|causative|comparative|superlative|question tag|backshift|nominalization|hedging|ellipsis|substitution|appositive|subordination|subjunctive|inversion|cleft sentence|dangling modifier|cohesive device|collocation|parallelism|concord|word order|sentence transformation|time expression|article|countable|uncountable|phrasal verb|particle)\b/i.test(en)
    ) {
      return 'grammar';
    }

    // 2. Day-topic match (most reliable for Stage 5–6 thematic lessons)
    var byDay = getCategoryForDay(vocab && vocab.day);
    if (byDay) return byDay;

    // 3. Lexical keyword fallbacks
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

  /**
   * Extract a crisp 2-4 word contextual phrase around `en` from `example`,
   * avoiding leaking full long sentences on the card.
   */
  function extractCollocation(en, example) {
    if (!example || typeof example !== 'string') return '';
    var cleanEx = example.replace(/\s+/g, ' ').trim();
    if (!cleanEx) return '';

    var target = String(en || '').trim();
    if (!target) return '';

    // Split on first slash if compound phrase like "turn on / turn off"
    var primaryTarget = target.split('/')[0].trim();
    var escaped = primaryTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var re = new RegExp('\\b' + escaped + '[a-z]*\\b', 'i');
    var match = re.exec(cleanEx);

    if (!match) {
      // Fallback: concise leading phrase (up to 6 words)
      var headWords = cleanEx.split(' ').slice(0, 5).join(' ').replace(/[,;:.!?]+$/, '');
      return headWords.length > 38 ? headWords.slice(0, 35) + '…' : headWords;
    }

    // Grab surrounding words within the same clause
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

    // Find word index containing match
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

  /**
   * Deterministic semantic concept metadata for any vocabItem.
   * Respects explicit `vocabItem.concept` fields when provided.
   */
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

  function renderIconSvg(iconKey) {
    var paths = ICONS[iconKey] || ICONS.spark;
    return '<svg class="vocab-concept-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      paths +
      '</svg>';
  }

  /**
   * Renders a crisp, CSP-safe Semantic Concept Card (zero inline styles).
   * Used both for abstract B1+/B2 concepts (`kind: "concept"`) and as
   * seamless offline fallback when an uncached photo cannot be loaded.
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

    var badges = [];
    if (pos) {
      badges.push('<span class="vocab-concept-pos">' + escapeHtml(pos) + '</span>');
    }
    if (cefr) {
      badges.push('<span class="vocab-concept-cefr">' + escapeHtml(cefr) + '</span>');
    }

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
          (badges.length ? '<span class="vocab-concept-badges">' + badges.join('') + '</span>' : '') +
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
   * Renders either the lazy-loaded 3:2 WebP photo (with zero-JS accessible attribution
   * details popover and offline fallback data attributes) OR the Semantic Concept Card.
   */
  function renderCardMedia(vocabItem, opts) {
    var v = vocabItem || {};
    var o = opts || {};
    var imgUrl = typeof v.img === 'string' ? v.img.trim() : '';

    if (!imgUrl || !isSafeImageUrl(imgUrl)) {
      return renderConceptCard(v, o);
    }

    var hideWord = !!o.hideWord;
    var compact = !!o.compact;
    var eager = !!o.eager;
    var showAttribution = o.showAttribution !== undefined ? !!o.showAttribution : !hideWord;
    var extraClass = sanitizeClassNames(o.className);

    var classes = ['vocab-media'];
    if (compact) classes.push('vocab-media--compact');
    if (hideWord) classes.push('vocab-media--clue');
    if (extraClass) classes.push(extraClass);

    var altText = hideWord
      ? 'Hình minh họa gợi ý từ vựng'
      : String(v.imgAlt || (v.en ? (v.vi ? v.en + ' — ' + v.vi : v.en) : 'Minh họa từ vựng'));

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

  /**
   * Attaches a capturing `error` listener to `rootEl` (idempotent via WeakSet).
   * Smoothly swaps any uncached/offline `.vocab-photo` into `.vocab-concept-fallback`
   * with zero inline `onerror=` attributes.
   */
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

    // Handle any already-failed images present before attachment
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
    classifyConcept: classifyConcept,
    isSafeImageUrl: isSafeImageUrl,
    renderCardMedia: renderCardMedia,
    renderConceptCard: renderConceptCard,
    attachImageFallbackHandler: attachImageFallbackHandler
  };
});
