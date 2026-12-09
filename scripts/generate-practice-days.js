// Generator for Paired Practice & Review Days (Even Days 2, 4, 6, ..., 180)
// v4.0: Zero synthetic vocab (vocab: [], reviewVocabIds: [...]),
//       zero duplicate exercises from paired Odd Day, paradigm-valid distractors,
//       non-leaking hints, and spaced-repetition review strictly from earlier days.

'use strict';

const { buildSentenceBuildExplanation } = require('./mc-explanations-s1-s30.js');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function cleanStr(str) {
  if (str == null) return '';
  return String(str)
    .replace(/[📌🔗💡🔊🔥]/gu, '')
    .replace(/Mẹo thi Lớp 8\s*:/gi, 'Mẹo ghi nhớ nhanh:')
    .replace(/\b(Lớp 8|Grade 8)\b/gi, 'nền tảng')
    .replace(/➔/g, '→')
    .replace(/->/g, '→')
    .trim();
}

function stripHtml(str) {
  return String(str == null ? '' : str)
    .replace(/<[^>]*>/g, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normKey(str) {
  return stripHtml(str)
    .replace(/->|➔/g, '→')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deterministicShuffle(arr, seed) {
  const copy = arr.slice();
  let s = (Math.abs(seed || 1) * 9301 + 49297) % 233280;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = s % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  if (copy.length > 1 && copy.join(' ') === arr.join(' ')) {
    const t = copy[0];
    copy[0] = copy[1];
    copy[1] = t;
  }
  return copy;
}

/* ==========================================================================
 * 1. English Morphological Engine (Paradigm-Valid Verb & Grammar Distractors)
 * ========================================================================== */

// [past, pastParticiple, thirdPersonSingular(optional), ing(optional)]
const IRREGULAR_VERBS = {
  be: ['was', 'been', 'is', 'being'],
  have: ['had', 'had', 'has', 'having'],
  do: ['did', 'done', 'does', 'doing'],
  go: ['went', 'gone', 'goes', 'going'],
  come: ['came', 'come', 'comes', 'coming'],
  become: ['became', 'become', 'becomes', 'becoming'],
  begin: ['began', 'begun', 'begins', 'beginning'],
  break: ['broke', 'broken', 'breaks', 'breaking'],
  bring: ['brought', 'brought', 'brings', 'bringing'],
  build: ['built', 'built', 'builds', 'building'],
  buy: ['bought', 'bought', 'buys', 'buying'],
  catch: ['caught', 'caught', 'catches', 'catching'],
  choose: ['chose', 'chosen', 'chooses', 'choosing'],
  cost: ['cost', 'cost', 'costs', 'costing'],
  cut: ['cut', 'cut', 'cuts', 'cutting'],
  deal: ['dealt', 'dealt', 'deals', 'dealing'],
  dig: ['dug', 'dug', 'digs', 'digging'],
  draw: ['drew', 'drawn', 'draws', 'drawing'],
  drink: ['drank', 'drunk', 'drinks', 'drinking'],
  drive: ['drove', 'driven', 'drives', 'driving'],
  eat: ['ate', 'eaten', 'eats', 'eating'],
  fall: ['fell', 'fallen', 'falls', 'falling'],
  feed: ['fed', 'fed', 'feeds', 'feeding'],
  feel: ['felt', 'felt', 'feels', 'feeling'],
  fight: ['fought', 'fought', 'fights', 'fighting'],
  find: ['found', 'found', 'finds', 'finding'],
  fly: ['flew', 'flown', 'flies', 'flying'],
  forbid: ['forbade', 'forbidden', 'forbids', 'forbidding'],
  forget: ['forgot', 'forgotten', 'forgets', 'forgetting'],
  forgive: ['forgave', 'forgiven', 'forgives', 'forgiving'],
  freeze: ['froze', 'frozen', 'freezes', 'freezing'],
  get: ['got', 'gotten', 'gets', 'getting'],
  give: ['gave', 'given', 'gives', 'giving'],
  grow: ['grew', 'grown', 'groups' ? 'grows' : 'grows', 'growing'],
  hang: ['hung', 'hung', 'hangs', 'hanging'],
  hear: ['heard', 'heard', 'hears', 'hearing'],
  hide: ['hid', 'hidden', 'hides', 'hiding'],
  hit: ['hit', 'hit', 'hits', 'hitting'],
  hold: ['held', 'held', 'holds', 'holding'],
  hurt: ['hurt', 'hurt', 'hurts', 'hurting'],
  keep: ['kept', 'kept', 'keeps', 'keeping'],
  know: ['knew', 'known', 'knows', 'knowing'],
  lay: ['laid', 'laid', 'lays', 'laying'],
  lead: ['led', 'led', 'leads', 'leading'],
  leave: ['left', 'left', 'leaves', 'leaving'],
  lend: ['lent', 'lent', 'lends', 'lending'],
  let: ['let', 'let', 'lets', 'letting'],
  lie: ['lay', 'lain', 'lies', 'lying'],
  light: ['lit', 'lit', 'lights', 'lighting'],
  lose: ['lost', 'lost', 'loses', 'losing'],
  make: ['made', 'made', 'makes', 'making'],
  mean: ['meant', 'meant', 'means', 'meaning'],
  meet: ['met', 'met', 'meets', 'meeting'],
  overcome: ['overcame', 'overcome', 'overcomes', 'overcoming'],
  oversee: ['oversaw', 'overseen', 'oversees', 'overseeing'],
  pay: ['paid', 'paid', 'pays', 'paying'],
  put: ['put', 'put', 'puts', 'putting'],
  read: ['read', 'read', 'reads', 'reading'],
  ride: ['rode', 'ridden', 'rides', 'riding'],
  ring: ['rang', 'rung', 'rings', 'ringing'],
  rise: ['rose', 'risen', 'rises', 'rising'],
  run: ['ran', 'run', 'runs', 'running'],
  say: ['said', 'said', 'says', 'saying'],
  see: ['saw', 'seen', 'sees', 'seeing'],
  seek: ['sought', 'sought', 'seeks', 'seeking'],
  sell: ['sold', 'sold', 'sells', 'selling'],
  send: ['sent', 'sent', 'sends', 'sending'],
  set: ['set', 'set', 'sets', 'setting'],
  shake: ['shook', 'shaken', 'shakes', 'shaking'],
  shine: ['shone', 'shone', 'shines', 'shining'],
  shoot: ['shot', 'shot', 'shoots', 'shooting'],
  show: ['showed', 'shown', 'shows', 'showing'],
  shut: ['shut', 'shut', 'shuts', 'shutting'],
  sing: ['sang', 'sung', 'sings', 'singing'],
  sink: ['sank', 'sunk', 'sinks', 'sinking'],
  sit: ['sat', 'sat', 'sits', 'sitting'],
  sleep: ['slept', 'slept', 'sleeps', 'sleeping'],
  speak: ['spoke', 'spoken', 'speaks', 'speaking'],
  spend: ['spent', 'spent', 'spends', 'spending'],
  spread: ['spread', 'spread', 'spreads', 'spreading'],
  stand: ['stood', 'stood', 'stands', 'standing'],
  steal: ['stole', 'stolen', 'steals', 'stealing'],
  stick: ['stuck', 'stuck', 'sticks', 'sticking'],
  strike: ['struck', 'struck', 'strikes', 'striking'],
  swear: ['swore', 'sworn', 'swears', 'swearing'],
  sweep: ['swept', 'swept', 'sweeps', 'sweeping'],
  swim: ['swam', 'swum', 'swims', 'swimming'],
  take: ['took', 'taken', 'takes', 'taking'],
  teach: ['taught', 'taught', 'teaches', 'teaching'],
  tear: ['tore', 'torn', 'tears', 'tearing'],
  tell: ['told', 'told', 'tells', 'telling'],
  think: ['thought', 'thought', 'thinks', 'thinking'],
  throw: ['threw', 'thrown', 'throws', 'throwing'],
  undergo: ['underwent', 'undergone', 'undergoes', 'undergoing'],
  understand: ['understood', 'understood', 'understands', 'understanding'],
  undertake: ['undertook', 'undertaken', 'undertakes', 'undertaking'],
  uphold: ['upheld', 'upheld', 'upholds', 'upholding'],
  wake: ['woke', 'woken', 'wakes', 'waking'],
  wear: ['worn' ? 'wore' : 'wore', 'worn', 'wears', 'wearing'],
  win: ['won', 'won', 'wins', 'winning'],
  withdraw: ['withdrew', 'withdrawn', 'withdraws', 'withdrawing'],
  withstand: ['withstood', 'withstood', 'withstands', 'withstanding'],
  write: ['wrote', 'written', 'writes', 'writing']
};

const DOUBLE_FINAL_CONS_VERBS = new Set([
  'stop', 'plan', 'drop', 'shop', 'chat', 'fit', 'nod', 'rob', 'ban', 'beg',
  'step', 'slip', 'skip', 'trip', 'wrap', 'trap', 'grab', 'drag', 'hug', 'jog',
  'map', 'tap', 'tip', 'clip', 'flip', 'grin', 'pin', 'pop', 'rip', 'rub',
  'scan', 'scar', 'shed', 'ship', 'slam', 'snap', 'sob', 'spot', 'stab', 'star',
  'stem', 'stir', 'stun', 'sum', 'swap', 'tag', 'tan', 'trim', 'trot', 'tug',
  'zip', 'admit', 'commit', 'control', 'equip', 'occur', 'omit', 'permit',
  'prefer', 'refer', 'regret', 'submit', 'transfer', 'transmit', 'travel', 'cancel', 'label'
]);

function inflectVerb(baseRaw) {
  const clean = String(baseRaw || '').trim().toLowerCase();
  const parts = clean.split(/\s+/);
  const head = parts[0];
  const tail = parts.slice(1).join(' ');
  const join = form => (tail ? `${form} ${tail}` : form);

  if (IRREGULAR_VERBS[head]) {
    const [past, pp, sForm, ing] = IRREGULAR_VERBS[head];
    return {
      base: join(head),
      s: join(sForm),
      past: join(past),
      pp: join(pp),
      ing: join(ing)
    };
  }

  // Third-person singular
  let sForm;
  if (/(s|sh|ch|x|z|o)$/.test(head)) sForm = head + 'es';
  else if (/[^aeiou]y$/.test(head)) sForm = head.slice(0, -1) + 'ies';
  else sForm = head + 's';

  // Past / PP
  let edForm;
  if (/e$/.test(head)) edForm = head + 'd';
  else if (/[^aeiou]y$/.test(head)) edForm = head.slice(0, -1) + 'ied';
  else if (DOUBLE_FINAL_CONS_VERBS.has(head)) edForm = head + head.slice(-1) + 'ed';
  else edForm = head + 'ed';

  // Present participle (-ing)
  let ingForm;
  if (/ie$/.test(head)) ingForm = head.slice(0, -2) + 'ying';
  else if (/[^e]e$/.test(head) && head !== 'be') ingForm = head.slice(0, -1) + 'ing';
  else if (DOUBLE_FINAL_CONS_VERBS.has(head)) ingForm = head + head.slice(-1) + 'ing';
  else ingForm = head + 'ing';

  return {
    base: join(head),
    s: join(sForm),
    past: join(edForm),
    pp: join(edForm),
    ing: join(ingForm)
  };
}

const CLOSED_CLASS_GROUPS = [
  ['a', 'an', 'the', 'rỗng (no article)'],
  ['A', 'An', 'The'],
  ['in', 'on', 'at', 'by', 'for', 'to', 'of', 'with', 'from', 'about'],
  ['although', 'because', 'so', 'but', 'however', 'despite', 'while', 'unless', 'whereas', 'therefore'],
  ['Although', 'Because', 'However', 'Despite', 'While', 'Unless', 'Whereas', 'Moreover'],
  ['who', 'whom', 'which', 'whose', 'that', 'where', 'when'],
  ['Who', 'What', 'Where', 'When', 'Why', 'Which', 'How long', 'How often', 'How much', 'How many'],
  ['should', 'must', 'have to', 'mustn\'t', 'don\'t have to', 'shouldn\'t', 'might', 'can\'t', 'could'],
  ['must', 'might', 'can\'t', 'may', 'could', 'should'],
  ['much', 'many', 'a few', 'a little', 'some', 'any', 'a lot of', 'little', 'few'],
  ['since', 'for', 'ago', 'already', 'yet', 'ever', 'never', 'just'],
  ['will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might'],
  ['was', 'were', 'is', 'are', 'has', 'have', 'had', 'did', 'do', 'does'],
  ['Was', 'Were', 'Is', 'Are', 'Has', 'Have', 'Had', 'Did', 'Do', 'Does'],
  ['that day', 'the day before', 'the next day', 'the following week', 'then', 'there'],
  ['worse', 'worst', 'better', 'best', 'farther', 'farthest', 'less', 'least', 'more', 'most'],
  ['the more', 'the less', 'the fewer', 'the most', 'the least']
];

function matchCase(str, ref) {
  if (!str || !ref) return str;
  if (/^[A-Z]/.test(ref) && !/^[A-Z]/.test(str)) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }
  return str;
}

function findClosedClassDistractors(ans, explicitChoices) {
  const ansNorm = ans.trim().toLowerCase();
  const out = [];
  if (Array.isArray(explicitChoices)) {
    for (const ch of explicitChoices) {
      const c = cleanStr(ch);
      if (c && c.toLowerCase() !== ansNorm && c !== 'x') out.push(matchCase(c, ans));
    }
  }
  for (const grp of CLOSED_CLASS_GROUPS) {
    if (grp.some(g => g.toLowerCase() === ansNorm)) {
      for (const g of grp) {
        if (g.toLowerCase() !== ansNorm) {
          out.push(matchCase(g, ans));
        }
      }
      break;
    }
  }
  return out;
}

/**
 * Generates 2 paradigm-valid distractors for a single-blank baseFill item.
 * Guarantees distractors share the exact same verb/root paradigm or closed grammar class.
 * Returns null if a clean paradigm cannot be safely constructed (so caller skips that item).
 */
function buildParadigmDistractors(fillItem, baseDayObj) {
  const sent = cleanStr(fillItem.sentence);
  const ans = cleanStr(fillItem.answer);
  const ansLower = ans.toLowerCase();
  if (!ans || ans === 'x') return null; // skip zero-article "x" items in fill->MC conversion

  const parenMatch = /\(([^)]+)\)/.exec(sent);
  const inner = parenMatch ? parenMatch[1].trim() : '';

  const candidates = [];
  const pushUnique = c => {
    const clean = matchCase(cleanStr(c), ans);
    if (!clean) return;
    if (clean.toLowerCase() === ansLower) return;
    if (!candidates.some(x => x.toLowerCase() === clean.toLowerCase())) {
      candidates.push(clean);
    }
  };

  // Case A: Slash choices in parens, excluding "not / verb"
  if (inner && inner.includes('/') && !/^not\s*\//i.test(inner)) {
    const rawChoices = inner.split('/').map(s => s.trim()).filter(Boolean);
    const usable = rawChoices.filter(c => c.toLowerCase() !== 'x');
    usable.forEach(pushUnique);
    findClosedClassDistractors(ans, usable).forEach(pushUnique);
    if (candidates.length >= 2) return candidates.slice(0, 2);
    return null;
  }

  // Case B: No parenthetical cue -> must be a closed-class word (conjunction, preposition, quantifier, article, modal)
  if (!inner) {
    findClosedClassDistractors(ans).forEach(pushUnique);
    if (candidates.length >= 2) return candidates.slice(0, 2);
    return null;
  }

  // Case C: Special known non-verb cues (adverbs, comparatives, modals, reporting adverbs)
  const lowerInner = inner.toLowerCase();
  if (lowerInner === 'today' || lowerInner === 'now' || lowerInner === 'yesterday' || lowerInner === 'tomorrow') {
    ['that day', 'the day before', 'the following day', 'then', 'today', 'now'].forEach(pushUnique);
    if (candidates.length >= 2) return candidates.slice(0, 2);
  }
  if (lowerInner === 'will' || lowerInner === 'can' || lowerInner === 'cannot' || lowerInner === 'have to') {
    if (lowerInner === 'cannot') {
      ['cannot', 'could not', 'would not', 'did not'].forEach(pushUnique);
    } else if (lowerInner === 'have to') {
      ['have to', 'has to', 'had to', 'would have to'].forEach(pushUnique);
    } else if (lowerInner === 'will') {
      ['will', 'would', 'would have', 'is going to'].forEach(pushUnique);
    } else {
      ['can', 'could', 'could have', 'will'].forEach(pushUnique);
    }
    if (candidates.length >= 2) return candidates.slice(0, 2);
  }
  if (lowerInner === 'bad' || lowerInner === 'good' || lowerInner === 'far' || lowerInner === 'little' || lowerInner === 'much' || lowerInner === 'many') {
    findClosedClassDistractors(ans).forEach(pushUnique);
    if (candidates.length >= 2) return candidates.slice(0, 2);
  }

  // Case D: Verb / Negative verb / Phrasal verb / Auxiliary / Word-family
  let isNeg = false;
  let core = inner;
  if (/^not\s*\/\s*/i.test(core)) {
    isNeg = true;
    core = core.replace(/^not\s*\/\s*/i, '').trim();
  } else if (/^not\s+/i.test(core)) {
    isNeg = true;
    core = core.replace(/^not\s+/i, '').trim();
  }

  // Skip awkward multi-hint cues like (such / a) or hyphenated compound adjectives like (double-edged)
  if (core.includes('/') || core.includes('-') || core.split(/\s+/).length > 3) return null;
  // Skip noun/idiom slot after determiner where cue === answer (e.g. "a ___ (watershed) moment")
  if (!isNeg && ansLower === core.toLowerCase() && /\b(a|an|the|this|that|its|our|their|his|her|my)\s+___/i.test(sent)) {
    return null;
  }

  const f = inflectVerb(core);
  const headLower = core.split(/\s+/)[0].toLowerCase();

  // Check if answer is clearly a nominalized / derived word family (not a standard verb inflection)
  const isWordFamily =
    !isNeg &&
    !ansLower.includes(' ') &&
    /(tion|sion|ment|ness|ity|ance|ence|ous|ive|al|ic|ary|ory|ful|less|ly)$/.test(ansLower) &&
    ansLower !== f.base &&
    ansLower !== f.s &&
    ansLower !== f.past &&
    ansLower !== f.pp &&
    ansLower !== f.ing;

  if (isWordFamily) {
    // Generate real same-root word-family distractors without fabricating non-words like "rigoring"
    if (/(ous|ful|less|ive|al|ic)$/.test(ansLower)) {
      pushUnique(core);
      pushUnique(ansLower + 'ly');
      pushUnique(core + 's');
    } else if (/ly$/.test(ansLower)) {
      const adjBase = ansLower.endsWith('ily') ? ansLower.slice(0, -3) + 'y' : ansLower.slice(0, -2);
      pushUnique(adjBase);
      pushUnique(core);
      pushUnique(f.past);
    } else {
      pushUnique(f.base);
      pushUnique(f.past);
      pushUnique(f.ing);
      pushUnique(f.s);
    }
    if (candidates.length >= 2) return candidates.slice(0, 2);
    return null;
  }

  // Auxiliary-only answers (be / have / do)
  if ((headLower === 'be' || headLower === 'have' || headLower === 'do') && !isNeg && ans.split(/\s+/).length === 1) {
    if (headLower === 'be') {
      ['is', 'are', 'was', 'were', 'be', 'been'].forEach(pushUnique);
    } else if (headLower === 'have') {
      ['has', 'have', 'had', 'having'].forEach(pushUnique);
    } else {
      ['do', 'does', 'did', 'done'].forEach(pushUnique);
    }
    if (candidates.length >= 2) return candidates.slice(0, 2);
  }

  // Negative verb forms
  if (isNeg) {
    if (/^not to\b/i.test(ansLower)) {
      pushUnique(`not ${f.ing}`);
      pushUnique(`to not ${f.base}`);
      pushUnique(`not ${f.base}`);
    } else if (/\bwill not be\b|\bwon't be\b/i.test(ansLower)) {
      pushUnique(`will not ${f.base}`);
      pushUnique(`are not ${f.ing}`);
      pushUnique(`would not be ${f.ing}`);
    } else if (/\bwill not have\b|\bwon't have\b/i.test(ansLower)) {
      pushUnique(`will not ${f.base}`);
      pushUnique(`have not ${f.pp}`);
      pushUnique(`had not ${f.pp}`);
    } else if (/\bwill not\b|\bwon't\b/i.test(ansLower)) {
      pushUnique(`do not ${f.base}`);
      pushUnique(`would not ${f.base}`);
      pushUnique(`are not going to ${f.base}`);
    } else if (/\bwould not have\b|\bwouldn't have\b/i.test(ansLower)) {
      pushUnique(`would not ${f.base}`);
      pushUnique(`had not ${f.pp}`);
      pushUnique(`will not have ${f.pp}`);
    } else if (/\bwould not\b|\bwouldn't\b/i.test(ansLower)) {
      pushUnique(`will not ${f.base}`);
      pushUnique(`did not ${f.base}`);
      pushUnique(`would not have ${f.pp}`);
    } else if (/\bhad not\b|\bhadn't\b/i.test(ansLower)) {
      pushUnique(`have not ${f.pp}`);
      pushUnique(`did not ${f.base}`);
      pushUnique(`has not ${f.pp}`);
    } else if (/\b(have|has) not\b|\b(haven't|hasn't)\b/i.test(ansLower)) {
      const otherAux = /\bhas/i.test(ansLower) ? 'have not' : 'has not';
      pushUnique(`${otherAux} ${f.pp}`);
      pushUnique(`did not ${f.base}`);
      pushUnique(`had not ${f.pp}`);
    } else if (/\b(am|is|are|was|were) not going to\b/i.test(ansLower)) {
      pushUnique(`will not ${f.base}`);
      pushUnique(`did not ${f.base}`);
      pushUnique(`are not ${f.ing}`);
    } else if (/\b(am|is|are|was|were) not\b/i.test(ansLower)) {
      pushUnique(`do not ${f.base}`);
      pushUnique(`did not ${f.base}`);
      pushUnique(`were not ${f.ing}`);
    } else if (/\bdid not\b|\bdidn't\b/i.test(ansLower)) {
      pushUnique(`do not ${f.base}`);
      pushUnique(`have not ${f.pp}`);
      pushUnique(`was not ${f.ing}`);
    } else if (/\b(does|do) not\b|\b(doesn't|don't)\b/i.test(ansLower)) {
      const alt = /\bdoes/i.test(ansLower) ? 'do not' : 'does not';
      pushUnique(`${alt} ${f.base}`);
      pushUnique(`did not ${f.base}`);
      pushUnique(`will not ${f.base}`);
    } else {
      pushUnique(`do not ${f.base}`);
      pushUnique(`did not ${f.base}`);
      pushUnique(`will not ${f.base}`);
    }
    if (candidates.length >= 2) return candidates.slice(0, 2);
    return null;
  }

  // Passive voice answers (e.g. "is grown", "was built", "is being cleaned", "have been built", "will be announced", "be worn")
  if (/^(is|are|was|were)\s+being\s+/i.test(ansLower)) {
    const aux = ansLower.split(/\s+/)[0];
    pushUnique(`${aux} ${f.pp}`);
    pushUnique(`${aux} ${f.ing}`);
    pushUnique(`has been ${f.pp}`);
  } else if (/^(is|are|was|were)\s+\S+/i.test(ansLower) && ansLower.endsWith(f.pp)) {
    const aux = ansLower.split(/\s+/)[0];
    const swapAux = aux === 'is' ? 'was' : aux === 'was' ? 'is' : aux === 'are' ? 'were' : 'are';
    pushUnique(`${swapAux} ${f.pp}`);
    pushUnique(aux === 'is' || aux === 'was' ? f.s : f.base);
    pushUnique(f.past);
  } else if (/^(have|has|had)\s+been\s+/i.test(ansLower) && ansLower.endsWith(f.pp)) {
    const aux = ansLower.split(/\s+/)[0];
    pushUnique(`${aux} ${f.pp}`);
    pushUnique(aux === 'had' ? `have been ${f.pp}` : `had been ${f.pp}`);
    pushUnique(`will be ${f.pp}`);
  } else if (/^(will|would|must|should|can|could|may|might)\s+be\s+/i.test(ansLower) && ansLower.endsWith(f.pp)) {
    const mod = ansLower.split(/\s+/)[0];
    pushUnique(`${mod} ${f.base}`);
    pushUnique(`${mod} have ${f.pp}`);
    pushUnique(`is ${f.pp}`);
  } else if (/^be\s+/i.test(ansLower) && ansLower.endsWith(f.pp)) {
    pushUnique(f.base);
    pushUnique(`been ${f.pp}`);
    pushUnique(`being ${f.pp}`);
  } else if (/^will have been\s+/i.test(ansLower)) {
    pushUnique(`will have ${f.pp}`);
    pushUnique(`will be ${f.ing}`);
    pushUnique(`had been ${f.ing}`);
  } else if (/^will have\s+/i.test(ansLower)) {
    pushUnique(`will ${f.base}`);
    pushUnique(`would have ${f.pp}`);
    pushUnique(`have ${f.pp}`);
  } else if (/^will be\s+/i.test(ansLower)) {
    pushUnique(`will ${f.base}`);
    pushUnique(`are ${f.ing}`);
    pushUnique(`will have ${f.pp}`);
  } else if (/^will\s+/i.test(ansLower)) {
    pushUnique(`would ${f.base}`);
    pushUnique(f.s);
    pushUnique(`will be ${f.ing}`);
  } else if (/^would have\s+/i.test(ansLower)) {
    pushUnique(`would ${f.base}`);
    pushUnique(`will have ${f.pp}`);
    pushUnique(`had ${f.pp}`);
  } else if (/^would\s+/i.test(ansLower)) {
    pushUnique(`will ${f.base}`);
    pushUnique(`would have ${f.pp}`);
    pushUnique(f.past);
  } else if (/^had been\s+/i.test(ansLower)) {
    pushUnique(`had ${f.pp}`);
    pushUnique(`have been ${f.ing}`);
    pushUnique(`was ${f.ing}`);
  } else if (/^had\s+/i.test(ansLower)) {
    pushUnique(`have ${f.pp}`);
    pushUnique(f.past);
    pushUnique(`has ${f.pp}`);
  } else if (/^(have|has)\s+been\s+/i.test(ansLower)) {
    const aux = ansLower.split(/\s+/)[0];
    pushUnique(`${aux} ${f.pp}`);
    pushUnique(`had been ${f.ing}`);
    pushUnique(`are ${f.ing}`);
  } else if (/^(have|has)\s+/i.test(ansLower)) {
    const aux = ansLower.split(/\s+/)[0];
    const alt = aux === 'has' ? 'have' : 'has';
    pushUnique(`${alt} ${f.pp}`);
    pushUnique(f.past);
    pushUnique(`had ${f.pp}`);
  } else if (/^(am|is|are|was|were)\s+going to\s+/i.test(ansLower)) {
    pushUnique(`will ${f.base}`);
    pushUnique(f.s);
    pushUnique(f.past);
  } else if (/^(am|is|are|was|were)\s+/i.test(ansLower) && ansLower.endsWith(f.ing)) {
    const aux = ansLower.split(/\s+/)[0];
    if (aux === 'is' || aux === 'am' || aux === 'are') {
      pushUnique(aux === 'is' ? f.s : f.base);
      pushUnique(aux === 'is' ? `was ${f.ing}` : `were ${f.ing}`);
    } else {
      pushUnique(f.past);
      pushUnique(aux === 'was' ? `is ${f.ing}` : `are ${f.ing}`);
    }
    pushUnique(f.past);
  } else if (/^to have\s+/i.test(ansLower)) {
    pushUnique(`to ${f.base}`);
    pushUnique(`having ${f.pp}`);
    pushUnique(f.ing);
  } else if (/^to\s+/i.test(ansLower)) {
    pushUnique(f.ing);
    pushUnique(f.base);
    pushUnique(f.pp);
  } else if (ansLower === f.ing) {
    pushUnique(`to ${f.base}`);
    pushUnique(f.base);
    pushUnique(f.pp);
  } else if (ansLower === f.s) {
    pushUnique(f.base);
    pushUnique(f.past);
    pushUnique(`is ${f.ing}`);
  } else if (ansLower === f.base) {
    pushUnique(f.s);
    pushUnique(f.past);
    pushUnique(f.ing);
  } else if (ansLower === f.past || ansLower === f.pp) {
    pushUnique(f.s);
    pushUnique(f.ing);
    pushUnique(`has ${f.pp}`);
    pushUnique(`to ${f.base}`);
  } else {
    // Fallback for any other single-root form
    pushUnique(f.base);
    pushUnique(f.s);
    pushUnique(f.past);
    pushUnique(f.ing);
  }

  return candidates.length >= 2 ? candidates.slice(0, 2) : null;
}

/* ==========================================================================
 * 2. Anti-Leak Hint Scrubber & Vocab Span Finder
 * ========================================================================== */

function hintLeaksAnswer(hint, answer) {
  const h = String(hint || '').toLowerCase();
  const a = String(answer || '').trim().toLowerCase();
  if (!a || !h) return false;
  // Whole-word / boundary match so short answers like "on" don't false-trigger inside "chọn",
  // while exact English token matches like "(on)" or "'on'" or " are singing " ARE caught!
  const re = new RegExp(`(^|[^a-zA-ZÀ-ỹ0-9_])${escapeRegExp(a)}($|[^a-zA-ZÀ-ỹ0-9_])`, 'i');
  return re.test(h);
}

function scrubAnswerFromHint(hint, answer, fallbackHint, ultraSafeFallback) {
  let clean = cleanStr(hint || '');
  const ans = cleanStr(answer || '');
  const safeFb = cleanStr(fallbackHint || '');
  const genericFb = cleanStr(ultraSafeFallback || 'Áp dụng quy tắc ngữ pháp phù hợp với ngữ cảnh câu.');
  if (!clean || !ans) {
    const out = clean || safeFb || genericFb;
    return hintLeaksAnswer(out, ans) ? genericFb : out;
  }

  if (hintLeaksAnswer(clean, ans)) {
    // Remove trailing parenthetical or arrow segment leaking the answer, e.g. "→ dùng ... (are singing)"
    let stripped = clean
      .replace(new RegExp(`\\(\\s*["']?${escapeRegExp(ans)}["']?\\s*\\)`, 'gi'), '')
      .replace(new RegExp(`["']${escapeRegExp(ans)}["']`, 'gi'), '___')
      .replace(new RegExp(`→\\s*[^.;]*${escapeRegExp(ans)}[^.;]*`, 'gi'), '')
      .replace(/\s+/g, ' ')
      .replace(/[.,;:\s]+$/, '')
      .trim();

    if (!stripped || stripped.length < 12 || hintLeaksAnswer(stripped, ans)) {
      return hintLeaksAnswer(safeFb, ans) ? genericFb : safeFb;
    }
    return stripped + '.';
  }
  return clean;
}

/**
 * Finds the exact or inflected occurrence of vocab item `v` inside `v.example`.
 * Returns { matched, maskedSentence } or null.
 */
function findVocabCloze(v) {
  const example = cleanStr(v.example || '');
  const en = cleanStr(v.en || '');
  if (!example || !en) return null;

  const variants = [en];
  const posLower = String(v.pos || '').toLowerCase();
  const words = en.split(/\s+/);

  if (posLower.startsWith('v') || words.length === 1) {
    const inf = inflectVerb(en);
    variants.push(inf.s, inf.past, inf.pp, inf.ing);
  }
  if (posLower.startsWith('n') && words.length === 1) {
    if (/[^aeiou]y$/i.test(en)) variants.push(en.slice(0, -1) + 'ies');
    else if (/(s|sh|ch|x|z)$/i.test(en)) variants.push(en + 'es');
    else variants.push(en + 's');
  }
  if (posLower.startsWith('adj') && words.length === 1) {
    if (/y$/i.test(en)) variants.push(en.slice(0, -1) + 'ier', en.slice(0, -1) + 'iest', en.slice(0, -1) + 'ily');
    else variants.push(en + 'er', en + 'est', en + 'ly');
  }

  // Try longest matches first so "exported" wins over "export"
  const uniq = Array.from(new Set(variants.filter(Boolean))).sort((a, b) => b.length - a.length);
  for (const form of uniq) {
    const re = new RegExp(`(^|[^A-Za-z])(${escapeRegExp(form)})(?=$|[^A-Za-z])`, 'i');
    const m = re.exec(example);
    if (m) {
      const idx = m.index + m[1].length;
      const matched = m[2];
      const maskedSentence = example.slice(0, idx) + '___' + example.slice(idx + matched.length);
      if ((maskedSentence.match(/___/g) || []).length === 1) {
        return { matched, maskedSentence };
      }
    }
  }
  return null;
}

/**
 * Derives a base verb lemma if all 3 MC options are morphological forms of the SAME verb.
 * Returns lemma string (e.g. "sing") or null if options are closed-class / unrelated words.
 */
function detectSharedVerbLemma(options) {
  if (!Array.isArray(options) || options.length < 2) return null;
  const cleaned = options.map(o => cleanStr(o).toLowerCase()).filter(Boolean);
  // Reject multi-blank slash answers like "are / doing"
  if (cleaned.some(o => o.includes('/') || o.includes('rỗng'))) return null;

  const stripAux = s => s
    .replace(/^(will|would|shall|should|can|could|may|might|must|do|does|did|am|is|are|was|were|have|has|had|to|not|be|been|being|going to|don't|doesn't|didn't|won't|wouldn't|haven't|hasn't|hadn't|isn't|aren't|wasn't|weren't)\s+/g, '')
    .trim();

  const cores = cleaned.map(o => {
    let prev = '';
    let cur = o;
    while (cur !== prev) {
      prev = cur;
      cur = stripAux(cur);
    }
    return cur;
  });

  if (cores.some(c => !c || c.length < 2)) return null;

  // Only emit a bare verb lemma when it is 100% verified real English:
  // 1) A known irregular verb in IRREGULAR_VERBS covering all cores, OR
  // 2) An exact core literally present in the options (not ending in -ed/-ing when all cores are identical)
  //    whose inflection paradigm covers all cores.
  const allCoresIdentical = new Set(cores).size === 1;
  const candidateRoots = [];
  const addRoot = r => {
    if (!r || r.length < 2) return;
    if (['the', 'and', 'for', 'but', 'not', 'are', 'was', 'has', 'had', 'did', 'will', 'would', 'can', 'could'].includes(r)) return;
    if (!candidateRoots.includes(r)) candidateRoots.push(r);
  };

  for (const c of cores) {
    for (const [irrBase, irrForms] of Object.entries(IRREGULAR_VERBS)) {
      if (irrBase === c || irrForms.includes(c)) addRoot(irrBase);
    }
  }
  // If options contain distinct inflected forms, test actual option cores shortest-first
  if (!allCoresIdentical) {
    cores.slice().sort((a, b) => a.length - b.length).forEach(c => {
      if (!c.endsWith('ing') && !c.endsWith('ed')) addRoot(c);
    });
  }

  for (const root of candidateRoots) {
    const inf = inflectVerb(root);
    const validSet = new Set([inf.base, inf.s, inf.past, inf.pp, inf.ing]);
    if (cores.every(c => validSet.has(c))) {
      return root;
    }
  }
  return null;
}

/* ==========================================================================
 * 3. Targeted Grammar Error Mutation for grammar.examples Transformations
 * ========================================================================== */

function mutateBoldSpanForError(boldText) {
  const b = cleanStr(boldText);
  const low = b.toLowerCase();

  // Order from most specific multi-word structures to simpler structures
  const rules = [
    // Passive continuous -> drop "being" or active -ing
    [/^(is|are|was|were)\s+being\s+(\w+)$/i, (_, aux, pp) => `${aux} ${pp.replace(/ed$/, 'ing') === pp ? 'building' : pp.replace(/ed$/, 'ing')}`],
    // Passive simple: is/are/was/were + V3 -> drop auxiliary
    [/^(is|are|was|were)\s+([a-z]+(?:ed|en|wn|lt|de|nt|ld|pt|ht|rn|ng|un|ok))$/i, (_, aux, pp) => `${aux === 'is' ? 'are' : aux === 'are' ? 'is' : aux === 'was' ? 'were' : 'was'} ${pp}`],
    // Perfect passive: have/has/had been + V3 -> drop "been"
    [/^(have|has|had)\s+been\s+(\w+)$/i, (_, aux, v) => `${aux} ${v}`],
    // Modal passive: will/must/should/can/could/may/might be + V3 -> drop "be"
    [/^(will|would|must|should|can|could|may|might)\s+be\s+(\w+)$/i, (_, mod, v) => `${mod} ${v}`],
    // Future perfect continuous: will have been + V-ing -> will be + V-ing
    [/^will\s+have\s+been\s+(\w+ing)$/i, (_, ing) => `will be ${ing}`],
    // Future perfect: will have + V3 -> will + V3
    [/^will\s+have\s+(\w+)$/i, (_, v) => `will ${v}`],
    // Future continuous: will be + V-ing -> will + V-ing
    [/^will\s+be\s+(\w+ing)$/i, (_, ing) => `will ${ing}`],
    // Past modal perfect: should/could/must/might/needn't have + V3 -> drop "have"
    [/^(should|shouldn't|could|couldn't|must|might|may|needn't)\s+have\s+(\w+)$/i, (_, mod, v) => `${mod} ${v}`],
    // Past perfect continuous: had been + V-ing -> has been + V-ing
    [/^had\s+been\s+(\w+ing)$/i, (_, ing) => `has been ${ing}`],
    // Past perfect: had (+ adv) + V3 -> have/has + V3
    [/^had\s+(already\s+|never\s+|just\s+)?(\w+)$/i, (_, adv, v) => `has ${adv || ''}${v}`],
    // Present perfect: have/has + V3 -> swap have/has
    [/^have\s+(\w+)$/i, (_, v) => `has ${v}`],
    [/^has\s+(\w+)$/i, (_, v) => `have ${v}`],
    // Past continuous: was/were + V-ing -> swap was/were
    [/^was\s+(\w+ing)$/i, (_, ing) => `were ${ing}`],
    [/^were\s+(\w+ing)$/i, (_, ing) => `was ${ing}`],
    // Used to + V -> used to + V-ing
    [/^used\s+to\s+([a-z]+)$/i, (_, v) => `used to ${inflectVerb(v).ing}`],
    [/^use\s+to\s+([a-z]+)$/i, (_, v) => `used to ${v}`],
    // Be/get used to + V-ing -> base verb
    [/^(is|are|am|was|were|get|gets|got)\s+used\s+to\s+([a-z]+ing)$/i, (_, aux, ing) => `${aux} used to ${ing.replace(/ing$/, '')}`],
    // Prep + whom / which -> prep + who / that
    [/^([a-z]+)\s+whom$/i, (_, prep) => `${prep} who`],
    [/^([a-z]+)\s+which$/i, (_, prep) => `${prep} that`],
    // Insist on / deny / avoid / suggest / enjoy / fancy / adore / mind + V-ing
    [/^(insisted\s+on|insist\s+on|denied|deny|avoid|avoided|suggested|suggest|fancies|fancy|adores|adore|mind|enjoy)\s+([a-z]+ing)$/i, (_, v, ing) => `${v} to ${ing.replace(/ing$/, '')}`],
    // Despite / In spite of
    [/^despite$/i, () => 'Despite of'],
    [/^in\s+spite\s+of\s+the\s+fact\s+that$/i, () => 'Despite that'],
    [/^in\s+spite\s+of$/i, () => 'Despite of'],
    // Notwithstanding / Although / Whereas
    [/^notwithstanding$/i, () => 'Although'],
    [/^whereas$/i, () => 'Despite'],
    // Comparatives / Superlatives
    [/^more\s+([a-z]+)$/i, (_, w) => `most ${w}`],
    [/^the\s+most\s+([a-z]+)$/i, (_, w) => `most ${w}`],
    [/^the\s+([a-z]+est)$/i, (_, w) => w],
    [/^the\s+more$/i, () => 'The most'],
    // Quantifiers
    [/^a\s+little$/i, () => 'a few'],
    [/^a\s+few$/i, () => 'a little'],
    [/^much\s+([a-z]+)$/i, (_, n) => `many ${n}`],
    [/^many\s+([a-z]+)$/i, (_, n) => `much ${n}`],
    // Modals of deduction / future
    [/^(might|may|could)\s+be$/i, () => "can't be"],
    [/^must\s+be$/i, () => "can't be"],
    [/^can't\s+be$/i, () => 'mustn\'t be'],
    [/^will\s+([a-z]+)$/i, (_, v) => `will ${inflectVerb(v).ing}`],
    [/^is\s+going\s+to\s+([a-z]+)$/i, (_, v) => `is going to ${inflectVerb(v).ing}`],
    // Prepositional collocations
    [/^comply\s+with$/i, () => 'comply to'],
    [/^([a-z]+\s+)?rooted\s+in$/i, (_, adv) => `${adv || ''}rooted on`],
    [/^([a-z]+)\s+(with|in|on|at|to|of|for|from)$/i, (_, v, p) => {
      const swap = { with: 'to', in: 'on', on: 'in', at: 'in', to: 'for', of: 'from', for: 'of', from: 'to' };
      return `${v} ${swap[p.toLowerCase()] || 'at'}`;
    }],
    // Tag questions
    [/^shall\s+we$/i, () => 'will we'],
    [/^aren't\s+I$/i, () => "am not I"],
    [/^doesn't\s+she$/i, () => "isn't she"],
    // Reported speech clauses
    [/^if\s+I\s+was$/i, () => 'that I was'],
    [/^where\s+I\s+lived$/i, () => 'where did I live'],
    // Time prepositions at start of phrase
    [/^At\s+this\s+time$/i, () => 'In this time'],
    [/^This\s+time\s+next\b/i, () => 'In this time next'],
    // Single -ing gerund (includes short stems like going, doing, being)
    [/^([a-z]{2,}ing)$/i, (_, ing) => `to ${ing.replace(/ing$/, '')}`],
    // Single to-infinitive
    [/^to\s+([a-z]{2,})$/i, (_, v) => inflectVerb(v).ing],
    // Negative inversion headers (keep proper casing!)
    [/^(Never|Seldom|Rarely|Little|Hardly|Scarcely)\s+(before\s+)?(do|does|did|have|has|had|is|are|was|were|will|would|can|could)$/i, (_, adv, bef, aux) => {
      const swapAux = { do: 'does', does: 'do', did: 'do', have: 'has', has: 'have', had: 'has', is: 'are', are: 'is', was: 'were', were: 'was', will: 'would', would: 'will', can: 'could', could: 'can' };
      return `${adv} ${bef || ''}${swapAux[aux.toLowerCase()] || aux}`;
    }],
    // Single auxiliaries / be / do / have
    [/^does$/i, () => 'do'],
    [/^do$/i, () => 'does'],
    [/^is$/i, () => 'are'],
    [/^are$/i, () => 'is'],
    [/^was$/i, () => 'were'],
    [/^were$/i, () => 'was'],
    [/^has$/i, () => 'have'],
    [/^have$/i, () => 'has'],
    // Articles
    [/^an$/i, () => 'a'],
    [/^a$/i, () => 'an'],
    [/^the$/i, () => 'a']
  ];

  for (const [re, fn] of rules) {
    if (re.test(b)) {
      const mutated = fn(...re.exec(b));
      if (mutated && mutated.toLowerCase() !== low) {
        return matchCase(mutated, b);
      }
    }
  }
  return null;
}

function buildExampleTransformations(baseDayObj, dayNum, reviewDayNum, oddPrompts, oddTransAnswers, usedPrompts, usedAnswers, targetCount) {
  const results = [];
  const rawExamples = Array.isArray(baseDayObj.grammar && baseDayObj.grammar.examples)
    ? baseDayObj.grammar.examples
    : [];

  for (let i = 0; i < rawExamples.length && results.length < targetCount; i++) {
    const e = rawExamples[i];
    const rawEn = typeof e === 'string' ? e : (e && e.en) || '';
    const rawVi = typeof e === 'object' && e && e.vi ? cleanStr(e.vi) : '';

    // Strip leading Vietnamese label like "<b>Hiện tại đơn:</b> "
    let body = cleanStr(rawEn).replace(/^<b>[^<]*:<\/b>\s*/i, '').trim();
    if (!body) continue;

    // 1. Direct transformation pair in example: "LHS → RHS" or "LHS = RHS"
    const arrowParts = body.split(/\s+(?:→|=)\s+/);
    if (arrowParts.length === 2) {
      const lhs = stripHtml(arrowParts[0]);
      const rhs = stripHtml(arrowParts[1]);
      if (lhs.length >= 8 && rhs.length >= 8 && normKey(lhs) !== normKey(rhs)) {
        const prompt = `${lhs} (Rewrite using the Day ${pad2(reviewDayNum)} structure)`;
        const pKey = normKey(prompt);
        const aKey = normKey(rhs);
        if (!oddPrompts.has(pKey) && !oddTransAnswers.has(aKey) && !usedPrompts.has(pKey) && !usedAnswers.has(aKey)) {
          usedPrompts.add(pKey);
          usedAnswers.add(aKey);
          results.push({
            sentence: prompt,
            hint: `Áp dụng trực tiếp quy tắc biến đổi câu của Ngày ${pad2(reviewDayNum)} (${cleanStr(baseDayObj.title)}).`,
            answer: rhs
          });
          continue;
        }
      }
    }

    // For mini Q&A separated by " — ", take the first complete sentence containing <b>...</b>
    if (body.includes(' — ')) {
      const segs = body.split(' — ').map(s => s.trim()).filter(s => /<b>/.test(s));
      if (segs.length) body = segs[0];
    }

    const cleanSentence = stripHtml(body).replace(/\s*\([^)]*\)\s*$/, '').trim();
    const aKey = normKey(cleanSentence);
    if (cleanSentence.split(/\s+/).length < 5 || oddTransAnswers.has(aKey) || usedAnswers.has(aKey)) {
      continue;
    }

    // 2. Try targeted grammar-error mutation on the FIRST <b>...</b> span
    const boldMatch = /<b>([^<]+)<\/b>/i.exec(body);
    if (boldMatch) {
      const boldText = boldMatch[1].trim();
      const mutatedSpan = mutateBoldSpanForError(boldText);
      if (mutatedSpan && mutatedSpan.toLowerCase() !== boldText.toLowerCase()) {
        const faultyHtml = body.slice(0, boldMatch.index) + mutatedSpan + body.slice(boldMatch.index + boldMatch[0].length);
        const faultySentence = stripHtml(faultyHtml).replace(/\s*\([^)]*\)\s*$/, '').trim();
        if (normKey(faultySentence) !== aKey) {
          const prompt = `${faultySentence} (Correct the grammar error)`;
          const pKey = normKey(prompt);
          if (!oddPrompts.has(pKey) && !usedPrompts.has(pKey)) {
            usedPrompts.add(pKey);
            usedAnswers.add(aKey);
            results.push({
              sentence: prompt,
              hint: `Tìm và sửa lỗi ngữ pháp trọng tâm của Ngày ${pad2(reviewDayNum)} (${cleanStr(baseDayObj.title)})${rawVi ? ` · Nghĩa: "${rawVi}"` : ''}.`,
              answer: cleanSentence
            });
            continue;
          }
        }
      }

      // 3. Fallback: Word-order / syntax-repair rewrite (preserving sentence-initial capitalization)
      const cleanTokens = cleanSentence.split(/\s+/);
      const boldWords = boldText.split(/\s+/);
      if (boldWords.length >= 2) {
        let w0 = boldWords[1];
        let w1 = boldWords[0];
        if (boldMatch.index === 0) {
          w0 = w0.charAt(0).toUpperCase() + w0.slice(1);
          if (w1 !== 'I' && (/^(Never|Seldom|Rarely|Little|Only|Not|Hardly|Scarcely|Although|Despite|Whereas|However|Moreover|Furthermore|Nevertheless|The|At|In|On|By|For|To|With|From|Since|Before|After|When|While|If|Unless|This|That|These|Those)$/i.test(w1) || !/^[A-Z][a-z]+$/.test(w1))) {
            w1 = w1.toLowerCase();
          }
        }
        const flipped = [w0, w1, ...boldWords.slice(2)].join(' ');
        if (flipped.toLowerCase() !== boldText.toLowerCase()) {
          const faultyHtml = body.slice(0, boldMatch.index) + flipped + body.slice(boldMatch.index + boldMatch[0].length);
          const faultySentence = stripHtml(faultyHtml).replace(/\s*\([^)]*\)\s*$/, '').trim();
          const prompt = `${faultySentence} (Correct the word order)`;
          const pKey = normKey(prompt);
          if (normKey(faultySentence) !== aKey && !oddPrompts.has(pKey) && !usedPrompts.has(pKey)) {
            usedPrompts.add(pKey);
            usedAnswers.add(aKey);
            results.push({
              sentence: prompt,
              hint: `Sắp xếp lại trật tự cụm từ sai để đúng cấu trúc Ngày ${pad2(reviewDayNum)}${rawVi ? ` · Nghĩa: "${rawVi}"` : ''}.`,
              answer: cleanSentence
            });
            continue;
          }
        }
      }

      // Single-word bolded target (e.g. nominalization "expansion", "implementation") -> realistic word-form error
      const singleWord = boldText.replace(/[^A-Za-z'-]/g, '');
      if (singleWord.length >= 4 && cleanTokens.length >= 5) {
        const lowerW = singleWord.toLowerCase();
        let faultyWord = null;
        if (lowerW.endsWith('ation')) faultyWord = singleWord.slice(0, -5) + 'ing';
        else if (lowerW.endsWith('ition')) faultyWord = singleWord.slice(0, -5) + 'ing';
        else if (lowerW.endsWith('sion')) faultyWord = singleWord.slice(0, -4) + 'ding';
        else if (lowerW.endsWith('tion')) faultyWord = singleWord.slice(0, -4) + 'ting';
        else if (lowerW.endsWith('ment')) faultyWord = singleWord.slice(0, -4) + 'ing';
        else if (lowerW.endsWith('ness')) faultyWord = singleWord.slice(0, -4) + 'ly';
        else if (lowerW.endsWith('ity')) faultyWord = singleWord.slice(0, -3) + 'ive';
        else if (lowerW.endsWith('ly')) faultyWord = singleWord.slice(0, -2);
        else if (lowerW.endsWith('ed')) faultyWord = singleWord.slice(0, -2) + 'ing';
        else if (lowerW.endsWith('es') && /(ch|sh|x|s|o)es$/.test(lowerW)) faultyWord = singleWord.slice(0, -2);
        else if (lowerW.endsWith('s') && !lowerW.endsWith('ss')) faultyWord = singleWord.slice(0, -1);
        else faultyWord = singleWord + 'ly';

        if (faultyWord && faultyWord.toLowerCase() !== lowerW) {
          const faultyHtml = body.slice(0, boldMatch.index) + faultyWord + body.slice(boldMatch.index + boldMatch[0].length);
          const faultySentence = stripHtml(faultyHtml).replace(/\s*\([^)]*\)\s*$/, '').trim();
          const prompt = `${faultySentence} (Correct the word form)`;
          const pKey = normKey(prompt);
          if (normKey(faultySentence) !== aKey && !oddPrompts.has(pKey) && !usedPrompts.has(pKey)) {
            usedPrompts.add(pKey);
            usedAnswers.add(aKey);
            results.push({
              sentence: prompt,
              hint: `Chỉnh lại dạng từ (word form) cho đúng ngữ pháp Ngày ${pad2(reviewDayNum)}${rawVi ? ` · Nghĩa: "${rawVi}"` : ''}.`,
              answer: cleanSentence
            });
            continue;
          }
        }
      }
    }
  }

  return results;
}

/* ==========================================================================
 * 4. Practice Day Grammar, Dialogue & Fresh Exercises (16-20 per Even Day)
 * ========================================================================== */

function buildPracticeGrammar(baseDayObj, dayNum, reviewDayNum) {
  const g = baseDayObj.grammar || {};
  const basePoint = cleanStr(g.point || baseDayObj.title);
  const cm = g.commonMistake || {
    wrong: 'Using the wrong tense or word form in context.',
    right: 'Checking time markers and subject-verb agreement before answering.',
    note: 'Luôn xác định dấu hiệu thời gian và chủ ngữ trước khi chia động từ.'
  };
  const cleanTipBody = cleanStr(g.memoryTip || 'Nắm vững công thức gốc và dấu hiệu nhận biết trong câu.')
    .replace(/^Mẹo ghi nhớ nhanh:\s*/i, '')
    .trim();

  const explanation = `
    <div class="eng-formula-box formula">
      <strong class="eng-formula-title">1. Bảng Tóm Tắt & Hệ Thống Hóa (Ôn Tập Ngày ${pad2(reviewDayNum)})</strong>
      <p>Ngày thực hành hôm nay giúp bạn củng cố sâu kiến thức trọng tâm: <b>${basePoint}</b> (${cleanStr(baseDayObj.titleEn)}).</p>
      <ul>
        <li><b>Mục tiêu cốt lõi:</b> Kết hợp ôn thẻ SRS từ vựng lõi của Ngày ${pad2(reviewDayNum)}, luyện nghe chép chính tả và hoàn thành bộ bài tập mới 100% không trùng lặp.</li>
        <li><b>Mẹo ghi nhớ nhanh:</b> ${cleanTipBody}</li>
      </ul>
    </div>
    <div class="eng-formula-box formula">
      <strong class="eng-formula-title">2. Checklist 3 Bước Tránh Bẫy Khi Làm Bài Tập</strong>
      <ul>
        <li><b>Bước 1 — Nhận diện dấu hiệu:</b> Gạch chân trạng từ chỉ thời gian, liên từ hoặc giới từ đứng trước/sau chỗ trống.</li>
        <li><b>Bước 2 — Kiểm tra sự hòa hợp:</b> Đối chiếu chủ ngữ (số ít/số nhiều) và thể của động từ (chủ động hay bị động).</li>
        <li><b>Bước 3 — Rà soát lỗi kinh điển:</b> Tránh lỗi <i>"${cleanStr(cm.wrong)}"</i> → phải dùng <b>"${cleanStr(cm.right)}"</b> (${cleanStr(cm.note)}).</li>
      </ul>
    </div>
  `.trim();

  const rawExamples = Array.isArray(g.examples) ? g.examples : [];
  const examples = rawExamples.map((ex, idx) => {
    if (typeof ex === 'object' && ex !== null) {
      return {
        en: cleanStr(ex.en),
        vi: cleanStr(ex.vi || `Ví dụ ứng dụng #${idx + 1} ôn tập Ngày ${pad2(reviewDayNum)}.`)
      };
    }
    return {
      en: cleanStr(ex),
      vi: `Ví dụ trọng tâm #${idx + 1} minh họa cấu trúc Ngày ${pad2(reviewDayNum)}.`
    };
  });

  return {
    point: `THỰC HÀNH & HỆ THỐNG HÓA: ${basePoint}`,
    explanation,
    examples,
    commonMistake: {
      wrong: cleanStr(cm.wrong),
      right: cleanStr(cm.right),
      note: cleanStr(cm.note)
    },
    memoryTip: `Chiến thuật Ngày ${pad2(dayNum)} (Ôn Ngày ${pad2(reviewDayNum)}): ${cleanTipBody}`
  };
}

function buildPracticeDialogue(baseDayObj, dayNum, reviewDayNum) {
  const baseVocab = Array.isArray(baseDayObj.vocab) ? baseDayObj.vocab : [];
  const w1 = baseVocab[0] ? cleanStr(baseVocab[0].en) : 'structure';
  const w2 = baseVocab[1] ? cleanStr(baseVocab[1].en) : 'context';
  const w3 = baseVocab[2] ? cleanStr(baseVocab[2].en) : 'accuracy';
  const cm = (baseDayObj.grammar && baseDayObj.grammar.commonMistake) || {};

  if (baseDayObj.dialogue && Array.isArray(baseDayObj.dialogue.lines) && baseDayObj.dialogue.lines.length >= 4) {
    return {
      titleVi: `Tình huống thực hành & Chép chính tả: Ôn luyện Ngày ${pad2(reviewDayNum)} (${cleanStr(baseDayObj.title)})`,
      lines: baseDayObj.dialogue.lines.slice(0, 6).map(l => ({
        speaker: cleanStr(l.speaker),
        en: cleanStr(l.en),
        vi: cleanStr(l.vi)
      }))
    };
  }

  return {
    titleVi: `Tình huống: Thảo luận nhóm chữa đề & tổng ôn kiến thức Ngày ${pad2(reviewDayNum)}`,
    lines: [
      {
        speaker: 'Minh',
        en: `Have you finished reviewing the key grammar structures from Day ${pad2(reviewDayNum)} yet?`,
        vi: `Cậu đã ôn xong các cấu trúc ngữ pháp trọng tâm của Ngày ${pad2(reviewDayNum)} chưa?`
      },
      {
        speaker: 'Lan',
        en: `Yes! I focused on mastering ${cleanStr(baseDayObj.titleEn)} and taking notes on common traps.`,
        vi: `Rồi nhé! Mình tập trung làm chủ phần ${cleanStr(baseDayObj.title)} và ghi chú lại các bẫy thường gặp.`
      },
      {
        speaker: 'Minh',
        en: `Which vocabulary items did you find most useful for our writing and speaking drills?`,
        vi: `Những từ vựng nào cậu thấy hữu ích nhất cho phần luyện viết và nói của tụi mình?`
      },
      {
        speaker: 'Lan',
        en: `I really liked using "${w1}", "${w2}", and "${w3}" in complete sentences.`,
        vi: `Mình rất thích cách vận dụng các từ "${w1}", "${w2}" và "${w3}" vào các câu hoàn chỉnh.`
      },
      {
        speaker: 'Minh',
        en: `What is the biggest grammar mistake we need to avoid in today's practice workout?`,
        vi: `Lỗi ngữ pháp lớn nhất mà tụi mình cần tránh trong bài luyện tập hôm nay là gì?`
      },
      {
        speaker: 'Lan',
        en: `We must always remember to double-check the tense and word form before submitting.`,
        vi: `Tụi mình phải luôn nhớ kiểm tra kỹ thì và dạng từ trước khi nộp bài (${cleanStr(cm.note || baseDayObj.grammar.memoryTip)}).`
      }
    ]
  };
}

function addMultiBlankSupport(item) {
  const parts = String(item.sentence).split('___');
  const blanks = parts.length - 1;
  if (blanks !== 2) return item;
  const words = String(item.answer).split(/\s+/).filter(Boolean);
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
  const note = 'Có 2 chỗ trống: gõ cả hai từ cách nhau bằng dấu cách';
  if (!item.hint.includes('Có 2 chỗ trống')) item.hint = `${item.hint}. ${note}`;
  return item;
}

function buildPracticeExercises(baseDayObj, dayNum, reviewDayNum, prevDaysPool) {
  const baseEx = baseDayObj.exercises || {};
  const baseMC = Array.isArray(baseEx.multipleChoice) ? baseEx.multipleChoice : [];
  const baseFill = Array.isArray(baseEx.fillBlank) ? baseEx.fillBlank : [];
  const baseBuild = Array.isArray(baseEx.sentenceBuild) ? baseEx.sentenceBuild : [];
  const baseTrans = Array.isArray(baseEx.transformation) ? baseEx.transformation : [];
  const baseRev = Array.isArray(baseEx.review) ? baseEx.review : [];
  const baseVocab = Array.isArray(baseDayObj.vocab) ? baseDayObj.vocab : [];

  // Record ALL Odd Day prompts/answers so Even Day has 0% duplicates across EVERY part
  const oddPrompts = new Set();
  const oddBuildAnswers = new Set();
  const oddTransAnswers = new Set();
  baseMC.forEach(q => oddPrompts.add(normKey(q.q)));
  baseFill.forEach(q => oddPrompts.add(normKey(q.sentence)));
  baseBuild.forEach(q => {
    oddPrompts.add(normKey(q.answer));
    oddBuildAnswers.add(normKey(q.answer));
  });
  baseTrans.forEach(q => {
    oddPrompts.add(normKey(q.sentence));
    oddTransAnswers.add(normKey(q.answer));
  });
  baseRev.forEach(q => oddPrompts.add(normKey(q.sentence)));

  // Track used prompts/answers within this Even Day (0 intra-day duplicates)
  const usedPrompts = new Set();
  const usedBuildAnswers = new Set();
  const usedTransAnswers = new Set();
  const usedVocabIdx = new Set();

  /* ------------------------------------------------------------------------
   * PART 1: Multiple Choice (5–6 fresh)
   * - Up to 3 format-flipped single-blank baseFill with paradigm-valid distractors
   * - 2–3 Vocab-in-Context MCQs testing reviewOfDay's core words
   * ------------------------------------------------------------------------ */
  const multipleChoice = [];

  for (let i = 0; i < baseFill.length && multipleChoice.length < 3; i++) {
    const f = baseFill[i];
    const rawSent = cleanStr(f.sentence);
    const ans = cleanStr(f.answer);
    const blankCount = (rawSent.match(/___/g) || []).length;
    if (blankCount !== 1 || !ans) continue;

    // Strip parenthetical cue so MC stem is crisp, natural, AND distinct from Odd Day fillBlank
    const stem = rawSent
      .replace(/\s*\([^)]+\)/, '')
      .replace(/\s+([.,?!;:])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();

    if ((stem.match(/___/g) || []).length !== 1) continue;
    const pKey = normKey(stem);
    if (oddPrompts.has(pKey) || usedPrompts.has(pKey)) continue;

    const distractors = buildParadigmDistractors(f, baseDayObj);
    if (!distractors || distractors.length < 2) continue;

    const opts = deterministicShuffle([ans, distractors[0], distractors[1]], dayNum * 13 + i);
    if (new Set(opts.map(x => x.toLowerCase())).size !== 3) continue;

    usedPrompts.add(pKey);
    multipleChoice.push({
      q: stem,
      options: opts,
      answer: ans,
      explanation: `Ôn tập Ngày ${pad2(reviewDayNum)}: Đáp án đúng là "${ans}". ${cleanStr(f.hint || 'Áp dụng đúng cấu trúc ngữ pháp của bài.')}`
    });
  }

  // Add 3 Vocab-in-Context MCQs (or up to 6 total MCQs)
  const targetMC = 6;
  for (let i = 0; i < baseVocab.length && multipleChoice.length < targetMC; i++) {
    const vIdx = (dayNum + i * 2) % baseVocab.length;
    if (usedVocabIdx.has(vIdx)) continue;
    const v = baseVocab[vIdx];
    const word = cleanStr(v.en);
    const pos = cleanStr(v.pos || '');

    // Prefer same-POS distractors from the same day's core vocab
    const samePos = baseVocab
      .filter((x, idx) => idx !== vIdx && cleanStr(x.pos).toLowerCase() === pos.toLowerCase())
      .map(x => cleanStr(x.en));
    const otherWords = baseVocab
      .filter((x, idx) => idx !== vIdx && cleanStr(x.en).toLowerCase() !== word.toLowerCase())
      .map(x => cleanStr(x.en));
    const pool = [...samePos, ...otherWords].filter(w => w.toLowerCase() !== word.toLowerCase());
    const uniqPool = Array.from(new Set(pool));
    if (uniqPool.length < 2) continue;

    // Prefer exact-word context cloze when the exact base form appears in example; else definition MCQ
    const cloze = findVocabCloze(v);
    let qText;
    let ansWord;
    let d1 = uniqPool[i % uniqPool.length];
    let d2 = uniqPool[(i + 2) % uniqPool.length];
    if (d2.toLowerCase() === d1.toLowerCase()) d2 = uniqPool[(i + 1) % uniqPool.length];

    if (cloze && cloze.matched.toLowerCase() === word.toLowerCase() && multipleChoice.length < targetMC - 1) {
      qText = `Choose the best word from Day ${pad2(reviewDayNum)} to complete the sentence: "${cloze.maskedSentence}"`;
      ansWord = cloze.matched;
      d1 = matchCase(d1, ansWord);
      d2 = matchCase(d2, ansWord);
    } else {
      qText = `Which core vocabulary word from Day ${pad2(reviewDayNum)} means "${cleanStr(v.vi)}" (${pos})?`;
      ansWord = word;
    }

    const pKey = normKey(qText);
    if (oddPrompts.has(pKey) || usedPrompts.has(pKey)) continue;

    const opts = deterministicShuffle([ansWord, d1, d2], dayNum * 19 + i);
    if (new Set(opts.map(x => x.toLowerCase())).size !== 3) continue;

    usedPrompts.add(pKey);
    usedVocabIdx.add(vIdx);
    multipleChoice.push({
      q: qText,
      options: opts,
      answer: ansWord,
      explanation: `"${word}" (${cleanStr(v.ipa)}) có nghĩa là "${cleanStr(v.vi)}". Ví dụ: ${cleanStr(v.example)}`
    });
  }

  /* ------------------------------------------------------------------------
   * PART 2: Fill in the Blank (4–5 fresh)
   * - 3 format-flipped single-blank baseMC items (ZERO verbatim answer leak in hint!)
   * - 2 Vocab example cloze items masking target word inside its example sentence
   * ------------------------------------------------------------------------ */
  const fillBlank = [];

  for (let i = 0; i < baseMC.length && fillBlank.length < 3; i++) {
    const mc = baseMC[(i + 1) % baseMC.length];
    const qText = cleanStr(mc.q);
    const ans = cleanStr(mc.answer);
    const blankCount = (qText.match(/___/g) || []).length;
    if (blankCount !== 1 || !ans || ans.includes('rỗng')) continue;

    const sharedLemma = detectSharedVerbLemma(mc.options);
    let sentence;
    let fallbackHint;
    if (sharedLemma) {
      // Insert base verb lemma next to blank — does NOT leak conjugated answer and differs from baseMC.q!
      sentence = qText.replace('___', `___ (${sharedLemma})`);
      fallbackHint = `Chia dạng đúng của động từ trong ngoặc theo ngữ cảnh và chủ điểm Ngày ${pad2(reviewDayNum)}.`;
    } else {
      const shuffledOpts = deterministicShuffle((mc.options || []).map(cleanStr).filter(o => !o.includes('rỗng')), dayNum * 23 + i);
      if (shuffledOpts.length < 2) continue;
      sentence = qText.replace('___', `___ (${shuffledOpts.join(' / ')})`);
      fallbackHint = `Chọn và gõ chính xác phương án phù hợp nhất theo ngữ cảnh Ngày ${pad2(reviewDayNum)}.`;
    }

    const pKey = normKey(sentence);
    if (oddPrompts.has(pKey) || usedPrompts.has(pKey)) continue;

    const safeHint = scrubAnswerFromHint(mc.explanation, ans, fallbackHint);
    usedPrompts.add(pKey);
    fillBlank.push({
      sentence,
      answer: ans,
      hint: safeHint
    });
  }

  // Add 2 Vocab Example Cloze items (from unused vocab of reviewOfDay)
  for (let i = 0; i < baseVocab.length && fillBlank.length < 5; i++) {
    const vIdx = (dayNum + 3 + i) % baseVocab.length;
    if (usedVocabIdx.has(vIdx)) continue;
    const v = baseVocab[vIdx];
    const cloze = findVocabCloze(v);
    if (!cloze) continue;

    const word = cleanStr(v.en);
    const ans = cloze.matched;
    const pos = cleanStr(v.pos || '');
    const vi = cleanStr(v.vi || '');
    const isInflected = ans.toLowerCase() !== word.toLowerCase();

    const sentence = isInflected
      ? `${cloze.maskedSentence} (${word} — chia dạng đúng)`
      : `${cloze.maskedSentence} (${pos}: ${vi})`;

    const pKey = normKey(sentence);
    if (oddPrompts.has(pKey) || usedPrompts.has(pKey)) continue;

    const firstChar = ans.charAt(0).toLowerCase();
    const hint = isInflected
      ? `Chia dạng ngữ pháp phù hợp của từ gốc có nghĩa "${vi}" (${ans.length} ký tự, bắt đầu bằng "${firstChar}").`
      : `Từ vựng lõi Ngày ${pad2(reviewDayNum)} (${pos}, ${ans.length} ký tự, bắt đầu bằng "${firstChar}").`;

    const safeHint = scrubAnswerFromHint(hint, ans, `Điền từ vựng lõi Ngày ${pad2(reviewDayNum)} có nghĩa "${vi}".`);
    usedPrompts.add(pKey);
    usedVocabIdx.add(vIdx);
    fillBlank.push({
      sentence,
      answer: ans,
      hint: safeHint
    });
  }

  /* ------------------------------------------------------------------------
   * PART 3: Sentence Build (3–4 fresh)
   * - Built from baseTrans answers & dialogue lines (or grammar.examples on exam drill)
   * - 100% distinct from baseBuild answers, exact token match, includes vi & explanation
   * ------------------------------------------------------------------------ */
  const sentenceBuild = [];
  const tryAddBuild = (rawAns, viText, seedOffset) => {
    const cleanAns = stripHtml(cleanStr(rawAns)).replace(/\s+/g, ' ').trim();
    const tokens = cleanAns.split(/\s+/).filter(Boolean);
    if (tokens.length < 4 || tokens.length > 18) return false;
    const aKey = normKey(cleanAns);
    if (oddBuildAnswers.has(aKey) || oddPrompts.has(aKey) || usedBuildAnswers.has(aKey) || usedPrompts.has(aKey)) {
      return false;
    }
    usedBuildAnswers.add(aKey);
    usedPrompts.add(aKey);
    const words = deterministicShuffle(tokens, dayNum * 31 + seedOffset);
    sentenceBuild.push({
      words,
      answer: tokens.join(' '),
      vi: cleanStr(viText || `Sắp xếp câu hoàn chỉnh theo cấu trúc Ngày ${pad2(reviewDayNum)}.`),
      explanation: buildSentenceBuildExplanation(tokens.join(' '), baseDayObj)
    });
    return true;
  };

  // Up to 1 from baseTrans answers + 2 from dialogue lines = 3 fresh sentenceBuild items
  // (keeps total Even Day exercises strictly in 16–20: 6 MC + 5 Fill + 3 Build + 2–3 Trans + 3 Review = 19–20)
  for (let i = 0; i < baseTrans.length && sentenceBuild.length < 1; i++) {
    const tr = baseTrans[i];
    tryAddBuild(tr.answer, `Sắp xếp thành câu hoàn chỉnh (${cleanStr(tr.hint)})`, 10 + i);
  }

  // Up to 2 from baseDay dialogue lines (gives natural Vietnamese translation!)
  const dlgLines = (baseDayObj.dialogue && Array.isArray(baseDayObj.dialogue.lines))
    ? baseDayObj.dialogue.lines
    : [];
  for (let i = 0; i < dlgLines.length && sentenceBuild.length < 3; i++) {
    const l = dlgLines[(i + 1) % dlgLines.length];
    tryAddBuild(l.en, l.vi, 30 + i);
  }

  // Fallback for exam days (where dialogue is null): remaining baseTrans answers or vocab examples
  for (let i = 0; i < baseTrans.length && sentenceBuild.length < 3; i++) {
    const tr = baseTrans[i];
    tryAddBuild(tr.answer, `Sắp xếp thành câu chuẩn theo trọng tâm Ngày ${pad2(reviewDayNum)}.`, 50 + i);
  }
  for (let i = 0; i < baseVocab.length && sentenceBuild.length < 3; i++) {
    const v = baseVocab[i];
    tryAddBuild(v.example, `Sắp xếp câu ví dụ chứa từ "${cleanStr(v.en)}" (${cleanStr(v.vi)}).`, 70 + i);
  }

  /* ------------------------------------------------------------------------
   * PART 4: Transformation (2–3 fresh)
   * - Item 1: Error Correction from grammar.commonMistake
   * - Items 2–3: Fresh rewrites from grammar.examples (100% distinct from baseTrans)
   * ------------------------------------------------------------------------ */
  const transformation = [];
  const cm = baseDayObj.grammar && baseDayObj.grammar.commonMistake;
  if (cm && cm.wrong && cm.right) {
    const cleanWrong = stripHtml(cleanStr(cm.wrong));
    const cleanRight = stripHtml(cleanStr(cm.right));
    const prompt = `${cleanWrong} (Correct the mistake)`;
    const pKey = normKey(prompt);
    const aKey = normKey(cleanRight);
    if (cleanWrong && cleanRight && normKey(cleanWrong) !== aKey && !oddPrompts.has(pKey) && !oddTransAnswers.has(aKey)) {
      usedPrompts.add(pKey);
      usedTransAnswers.add(aKey);
      transformation.push({
        sentence: prompt,
        hint: `Sửa lỗi ngữ pháp thường gặp: ${cleanStr(cm.note)}`,
        answer: cleanRight
      });
    }
  }

  const exTrans = buildExampleTransformations(
    baseDayObj,
    dayNum,
    reviewDayNum,
    oddPrompts,
    oddTransAnswers,
    usedPrompts,
    usedTransAnswers,
    3 - transformation.length
  );
  transformation.push(...exTrans);

  /* ------------------------------------------------------------------------
   * PART 5: Spaced-Repetition Review (3–4 fresh)
   * - Drawn strictly from EARLIER days (day < reviewOfDay) in prevDaysPool
   * - For Day 2 (where prevDaysPool is empty), fresh Day 1 vocab-example blanks
   * ------------------------------------------------------------------------ */
  const review = [];
  const targetReview = 3;

  if (Array.isArray(prevDaysPool) && prevDaysPool.length > 0) {
    // Spaced intervals back in base-day units: 1, 3, 7, 15, then scan backwards
    const offsets = [1, 3, 7, 15];
    const candidateDays = [];
    const seenPrevDay = new Set();
    for (const off of offsets) {
      const idx = prevDaysPool.length - off;
      if (idx >= 0) {
        const pd = prevDaysPool[idx];
        if (pd && pd.day < reviewDayNum && !seenPrevDay.has(pd.day)) {
          seenPrevDay.add(pd.day);
          candidateDays.push(pd);
        }
      }
    }
    for (let idx = prevDaysPool.length - 1; idx >= 0; idx--) {
      const pd = prevDaysPool[idx];
      if (pd && pd.day < reviewDayNum && !seenPrevDay.has(pd.day)) {
        seenPrevDay.add(pd.day);
        candidateDays.push(pd);
      }
    }

    for (const prevDay of candidateDays) {
      if (review.length >= targetReview) break;
      const poolItems = [
        ...(prevDay.exercises && prevDay.exercises.fillBlank ? prevDay.exercises.fillBlank : []),
        ...(prevDay.exercises && prevDay.exercises.review ? prevDay.exercises.review : [])
      ];
      for (let qIdx = 0; qIdx < poolItems.length; qIdx++) {
        const cand = poolItems[(dayNum + qIdx * 3) % poolItems.length];
        const sent = cleanStr(cand.sentence);
        const ans = cleanStr(cand.answer);
        const blankCount = (sent.match(/___/g) || []).length;
        const pKey = normKey(sent);
        if (blankCount === 1 && ans && !oddPrompts.has(pKey) && !usedPrompts.has(pKey)) {
          usedPrompts.add(pKey);
          const rawHint = `Ôn tập giãn cách (Ngày ${pad2(prevDay.day)}): ${cleanStr(cand.hint || 'Áp dụng đúng cấu trúc đã học')}`;
          const safeHint = scrubAnswerFromHint(
            rawHint,
            ans,
            `Ôn tập giãn cách kiến thức Ngày ${pad2(prevDay.day)} (${cleanStr(prevDay.title)}).`,
            `Ôn tập giãn cách kiến thức ngữ pháp đã học ở Ngày ${pad2(prevDay.day)}.`
          );
          const item = {
            sentence: sent,
            answer: ans,
            hint: safeHint
          };
          if (Array.isArray(cand.alternatives) && cand.alternatives.length) {
            item.alternatives = cand.alternatives.map(cleanStr);
          }
          review.push(item);
          break;
        }
      }
    }
  } else {
    // Day 2 special case: prevDaysPool is empty -> fresh Day 1 vocab-example blanks from unused Day 1 core vocab
    for (let i = 0; i < baseVocab.length && review.length < targetReview; i++) {
      if (usedVocabIdx.has(i)) continue;
      const v = baseVocab[i];
      const cloze = findVocabCloze(v);
      if (!cloze) continue;
      const word = cleanStr(v.en);
      const ans = cloze.matched;
      const pos = cleanStr(v.pos || '');
      const vi = cleanStr(v.vi || '');
      const isInflected = ans.toLowerCase() !== word.toLowerCase();
      const sentence = isInflected
        ? `${cloze.maskedSentence} (${word} — chia dạng đúng)`
        : `${cloze.maskedSentence} (${pos}: ${vi})`;
      const pKey = normKey(sentence);
      if (oddPrompts.has(pKey) || usedPrompts.has(pKey)) continue;
      const firstChar = ans.charAt(0).toLowerCase();
      const hint = `Ôn từ vựng lõi Ngày 01 (${pos}, ${ans.length} ký tự, bắt đầu bằng "${firstChar}").`;
      usedPrompts.add(pKey);
      usedVocabIdx.add(i);
      review.push({
        sentence,
        answer: ans,
        hint: scrubAnswerFromHint(hint, ans, `Ôn từ vựng lõi Ngày 01 có nghĩa "${vi}".`)
      });
    }
  }

  // Safety: if Day 4 (only 1 earlier day in prevDaysPool) got < 3 review items from Day 1,
  // pull additional distinct single-blank items from earlier days in prevDaysPool!
  if (review.length < targetReview && Array.isArray(prevDaysPool) && prevDaysPool.length > 0) {
    for (let p = prevDaysPool.length - 1; p >= 0 && review.length < targetReview; p--) {
      const prevDay = prevDaysPool[p];
      if (!prevDay || prevDay.day >= reviewDayNum || !prevDay.exercises) continue;
      const poolItems = [
        ...(prevDay.exercises.fillBlank || []),
        ...(prevDay.exercises.review || [])
      ];
      for (const cand of poolItems) {
        if (review.length >= targetReview) break;
        const sent = cleanStr(cand.sentence);
        const ans = cleanStr(cand.answer);
        const blankCount = (sent.match(/___/g) || []).length;
        const pKey = normKey(sent);
        if (blankCount === 1 && ans && !oddPrompts.has(pKey) && !usedPrompts.has(pKey)) {
          usedPrompts.add(pKey);
          const item = {
            sentence: sent,
            answer: ans,
            hint: scrubAnswerFromHint(
              `Ôn tập giãn cách (Ngày ${pad2(prevDay.day)}): ${cleanStr(cand.hint || '')}`,
              ans,
              `Ôn tập giãn cách kiến thức Ngày ${pad2(prevDay.day)} (${cleanStr(prevDay.title)}).`,
              `Ôn tập giãn cách kiến thức ngữ pháp đã học ở Ngày ${pad2(prevDay.day)}.`
            )
          };
          if (Array.isArray(cand.alternatives) && cand.alternatives.length) {
            item.alternatives = cand.alternatives.map(cleanStr);
          }
          review.push(item);
        }
      }
    }
  }

  return {
    multipleChoice,
    fillBlank: fillBlank.map(addMultiBlankSupport),
    sentenceBuild,
    transformation,
    review: review.map(addMultiBlankSupport)
  };
}

function createPracticeDay(baseDayObj, targetDayNumber, stageInfo, prevDaysPool) {
  if (!baseDayObj) {
    throw new Error('createPracticeDay requires baseDayObj');
  }

  const dayNum = typeof targetDayNumber === 'number' ? targetDayNumber : (baseDayObj.day + 1);
  const reviewDayNum = typeof targetDayNumber === 'number' ? (targetDayNumber - 1) : baseDayObj.day;

  const cefr = (stageInfo && stageInfo.cefr) || baseDayObj.cefr;
  const stage = (stageInfo && stageInfo.stage) || baseDayObj.stage;
  const stageName = (stageInfo && stageInfo.stageName) || baseDayObj.stageName;

  const isBaseExam = !!baseDayObj.isExam;
  const title = isBaseExam
    ? `Tổng ôn mở rộng & Chữa đề: ${cleanStr(baseDayObj.title)}`
    : `Thực hành & Ôn tập: ${cleanStr(baseDayObj.title)}`;
  const titleEn = isBaseExam
    ? `Comprehensive Drill: ${cleanStr(baseDayObj.titleEn)}`
    : `Practice & Drill: ${cleanStr(baseDayObj.titleEn)}`;
  const dailyGoal = isBaseExam
    ? `Hệ thống hóa lỗi sai thường gặp, ôn tập SRS từ vựng lõi và rèn phản xạ qua bộ câu hỏi mới 100% của Ngày ${pad2(reviewDayNum)}.`
    : `Ôn tập SRS từ vựng lõi, luyện nghe chép chính tả và củng cố ngữ pháp Ngày ${pad2(reviewDayNum)} qua bộ bài tập thực hành mới 100% không trùng lặp.`;

  const reviewVocabIds = (Array.isArray(baseDayObj.vocab) ? baseDayObj.vocab : [])
    .map(v => v && v.vid)
    .filter(Boolean);

  return {
    day: dayNum,
    id: `day-${dayNum}`,
    cefr,
    stage,
    stageName,
    isExam: false,
    isPractice: true,
    reviewOfDay: reviewDayNum,
    estimatedMinutes: isBaseExam ? 30 : 25,
    title,
    titleEn,
    dailyGoal,
    vocab: [],
    reviewVocabIds,
    grammar: buildPracticeGrammar(baseDayObj, dayNum, reviewDayNum),
    dialogue: buildPracticeDialogue(baseDayObj, dayNum, reviewDayNum),
    exercises: buildPracticeExercises(baseDayObj, dayNum, reviewDayNum, prevDaysPool)
  };
}

function resetPracticeGeneratorState() {
  // No-op in v4 (stateless; core vocab lives strictly on Odd Days)
}

module.exports = createPracticeDay;
module.exports.createPracticeDay = createPracticeDay;
module.exports.resetPracticeGeneratorState = resetPracticeGeneratorState;
module.exports.hintLeaksAnswer = hintLeaksAnswer;
module.exports.cleanStr = cleanStr;
