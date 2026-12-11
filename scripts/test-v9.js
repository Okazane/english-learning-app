/* eslint-disable no-console */
/*
 * English Learning App — v9 Comprehensive Verification Suite (scripts/test-v9.js)
 * Covers all 10 Claude Opus 5.5 P0 Gates, Hydrogen XHigh Design Spec Invariants,
 * Cross-Track DOM/CSS/JS Contracts, and Live VM Interactive Mechanics.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

let passed = 0;
let failed = 0;

function section(title) {
  console.log(`\n=== ${title} ===`);
}

function assert(cond, msg) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`  [FAIL] ${msg}`);
  }
}

/* --------------------------------------------------------------------------
 * Lightweight Self-Contained DOM Implementation for Live VM Boot & Events
 * -------------------------------------------------------------------------- */
const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr', 'use'
]);

function decodeEntities(str) {
  return String(str == null ? '' : str)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function createMiniDom(htmlSource) {
  let activeEl = null;

  class ClassList {
    constructor(node) { this._node = node; }
    _set() {
      const raw = this._node.attributes.get('class') || '';
      return new Set(raw.split(/\s+/).filter(Boolean));
    }
    _save(s) {
      const val = [...s].join(' ');
      if (val) this._node.attributes.set('class', val);
      else this._node.attributes.delete('class');
    }
    add(...tokens) {
      const s = this._set();
      tokens.forEach(t => { if (t) s.add(t); });
      this._save(s);
    }
    remove(...tokens) {
      const s = this._set();
      tokens.forEach(t => s.delete(t));
      this._save(s);
    }
    contains(t) { return this._set().has(t); }
    toggle(t, force) {
      const s = this._set();
      const on = force !== undefined ? !!force : !s.has(t);
      if (on) s.add(t); else s.delete(t);
      this._save(s);
      return on;
    }
  }

  class MiniElement {
    constructor(tagName, ownerDoc) {
      this.nodeType = 1;
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.ownerDocument = ownerDoc;
      this.parentNode = null;
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this._text = '';
      this._value = '';
      this._checked = false;
      this._disabled = false;
      this._readOnly = false;
      this._inert = false;
      this.isConnected = true;
      this.classList = new ClassList(this);
      this.dataset = new Proxy({}, {
        get: (_t, prop) => {
          const attr = 'data-' + String(prop).replace(/[A-Z]/g, m => '-' + m.toLowerCase());
          return this.attributes.get(attr);
        },
        set: (_t, prop, val) => {
          const attr = 'data-' + String(prop).replace(/[A-Z]/g, m => '-' + m.toLowerCase());
          this.setAttribute(attr, val);
          return true;
        }
      });
      this._cssVars = new Map();
      this.style = {
        setProperty: (k, v) => { this._cssVars.set(String(k), String(v)); },
        getPropertyValue: (k) => this._cssVars.get(String(k)) || '',
        removeProperty: (k) => { this._cssVars.delete(String(k)); }
      };
    }

    get id() { return this.attributes.get('id') || ''; }
    set id(v) { this.setAttribute('id', String(v)); }
    get className() { return this.attributes.get('class') || ''; }
    set className(v) { this.setAttribute('class', String(v || '')); }
    get name() { return this.attributes.get('name') || ''; }
    set name(v) { this.setAttribute('name', String(v)); }
    get type() { return this.attributes.get('type') || (this.tagName === 'BUTTON' ? 'submit' : 'text'); }
    set type(v) { this.setAttribute('type', String(v)); }
    get hidden() { return this.attributes.has('hidden'); }
    set hidden(v) { if (v) this.attributes.set('hidden', ''); else this.attributes.delete('hidden'); }
    get inert() { return this._inert || this.attributes.has('inert'); }
    set inert(v) {
      this._inert = !!v;
      if (v) this.attributes.set('inert', '');
      else this.attributes.delete('inert');
    }
    get disabled() { return this._disabled || this.attributes.has('disabled'); }
    set disabled(v) {
      this._disabled = !!v;
      if (v) this.attributes.set('disabled', '');
      else this.attributes.delete('disabled');
    }
    get readOnly() { return this._readOnly || this.attributes.has('readonly'); }
    set readOnly(v) {
      this._readOnly = !!v;
      if (v) this.attributes.set('readonly', '');
      else this.attributes.delete('readonly');
    }
    get open() { return this.attributes.has('open'); }
    set open(v) { if (v) this.attributes.set('open', ''); else this.attributes.delete('open'); }
    get checked() { return this._checked; }
    set checked(v) {
      const next = !!v;
      if (next && this.tagName === 'INPUT' && this.type === 'radio' && this.name && this.ownerDocument) {
        const peers = this.ownerDocument.querySelectorAll(`input[name="${this.name}"]`);
        peers.forEach(p => { if (p !== this) p._checked = false; });
      }
      this._checked = next;
    }
    get value() {
      if (this._value !== '') return this._value;
      if (this.tagName === 'SELECT' && this.children.length) {
        const opt = this.children.find(c => c.attributes.has('selected')) || this.children[0];
        return opt ? opt.value : '';
      }
      return this.attributes.get('value') || '';
    }
    set value(v) { this._value = String(v == null ? '' : v); }

    setAttribute(k, v) {
      const key = String(k).toLowerCase();
      const str = String(v == null ? '' : v);
      this.attributes.set(key, str);
      if (key === 'checked') this._checked = true;
      if (key === 'disabled') this._disabled = true;
      if (key === 'readonly') this._readOnly = true;
      if (key === 'inert') this._inert = true;
      if (key === 'value' && this._value === '') this._value = str;
    }
    getAttribute(k) {
      const key = String(k).toLowerCase();
      return this.attributes.has(key) ? this.attributes.get(key) : null;
    }
    hasAttribute(k) { return this.attributes.has(String(k).toLowerCase()); }
    removeAttribute(k) {
      const key = String(k).toLowerCase();
      this.attributes.delete(key);
      if (key === 'disabled') this._disabled = false;
      if (key === 'readonly') this._readOnly = false;
      if (key === 'inert') this._inert = false;
    }

    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      const idx = this.children.indexOf(refNode);
      newNode.parentNode = this;
      if (idx === -1) this.children.push(newNode);
      else this.children.splice(idx, 0, newNode);
      return newNode;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    get textContent() {
      if (!this.children.length) return this._text;
      return this._text + this.children.map(c => c.textContent).join('');
    }
    set textContent(v) {
      this.children = [];
      this._text = String(v == null ? '' : v);
    }

    get innerHTML() {
      if (!this.children.length) return this._text;
      return this.children.map(c => c.outerHTML).join('');
    }
    set innerHTML(html) {
      this.children = [];
      this._text = '';
      if (!html) return;
      parseFragmentInto(this, String(html), this.ownerDocument);
    }
    get outerHTML() {
      const tag = this.tagName.toLowerCase();
      let attrs = '';
      for (const [k, v] of this.attributes.entries()) {
        attrs += v === '' ? ` ${k}` : ` ${k}="${v.replace(/"/g, '&quot;')}"`;
      }
      if (VOID_HTML_TAGS.has(tag)) return `<${tag}${attrs}>`;
      return `<${tag}${attrs}>${this.innerHTML}</${tag}>`;
    }

    focus() { activeEl = this; }
    blur() { if (activeEl === this) activeEl = null; }
    scrollIntoView() {}
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 48, right: 320, width: 320, height: 48 }; }
    getClientRects() { return [this.getBoundingClientRect()]; }

    addEventListener(type, fn) {
      if (typeof fn !== 'function') return;
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    }
    dispatchEvent(ev) {
      if (!ev.target) ev.target = this;
      ev.defaultPrevented = !!ev.defaultPrevented;
      ev.preventDefault = function () { this.defaultPrevented = true; };
      let stopped = false;
      ev.stopPropagation = function () { stopped = true; };
      let cur = this;
      while (cur) {
        ev.currentTarget = cur;
        const handlers = cur.listeners && cur.listeners.get(ev.type);
        if (handlers) {
          for (const fn of handlers.slice()) {
            fn.call(cur, ev);
          }
        }
        if (stopped || ev.bubbles === false) break;
        cur = cur.parentNode || (cur !== this.ownerDocument ? this.ownerDocument : null);
      }
      return !ev.defaultPrevented;
    }
    click() {
      if (this.disabled) return;
      if (this.tagName === 'LABEL') {
        const inp = this.querySelector('input');
        if (inp && !inp.disabled) {
          if (inp.type === 'radio') inp.checked = true;
          else if (inp.type === 'checkbox') inp.checked = !inp.checked;
          inp.dispatchEvent({ type: 'change', bubbles: true, target: inp });
          inp.dispatchEvent({ type: 'click', bubbles: true, target: inp });
          return;
        }
      }
      if (this.tagName === 'INPUT' && this.type === 'radio' && !this.checked) {
        this.checked = true;
        this.dispatchEvent({ type: 'change', bubbles: true, target: this });
      }
      this.dispatchEvent({ type: 'click', bubbles: true, target: this });
    }

    matches(selector) { return matchesSelectorList(this, selector); }
    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSelectorList(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelector(selector) {
      let found = null;
      walkElements(this, el => {
        if (!found && el !== this && matchesSelectorList(el, selector)) {
          found = el;
          return true;
        }
        return false;
      });
      return found;
    }
    querySelectorAll(selector) {
      const out = [];
      walkElements(this, el => {
        if (el !== this && matchesSelectorList(el, selector)) out.push(el);
        return false;
      });
      return out;
    }
  }

  function walkElements(rootNode, visit) {
    for (const child of rootNode.children) {
      if (visit(child)) return true;
      if (child.children.length && walkElements(child, visit)) return true;
    }
    return false;
  }

  function splitTopCommas(sel) {
    const out = [];
    let depth = 0;
    let quote = '';
    let start = 0;
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (quote) {
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '[' || ch === '(') depth++;
      else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        out.push(sel.slice(start, i).trim());
        start = i + 1;
      }
    }
    if (start < sel.length) out.push(sel.slice(start).trim());
    return out.filter(Boolean);
  }

  function splitCombinators(sel) {
    const parts = [];
    let depth = 0;
    let quote = '';
    let buf = '';
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (quote) {
        buf += ch;
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
      if (ch === '[' || ch === '(') { depth++; buf += ch; continue; }
      if (ch === ']' || ch === ')') { depth = Math.max(0, depth - 1); buf += ch; continue; }
      if (depth === 0 && (ch === '>' || /\s/.test(ch))) {
        if (buf.trim()) { parts.push({ type: 'sel', val: buf.trim() }); buf = ''; }
        let comb = ch === '>' ? '>' : ' ';
        while (i + 1 < sel.length && (sel[i + 1] === '>' || /\s/.test(sel[i + 1]))) {
          if (sel[i + 1] === '>') comb = '>';
          i++;
        }
        parts.push({ type: 'comb', val: comb });
        continue;
      }
      buf += ch;
    }
    if (buf.trim()) parts.push({ type: 'sel', val: buf.trim() });
    return parts;
  }

  function matchesCompound(el, compound) {
    if (!el || el.nodeType !== 1) return false;
    let s = compound.trim();
    if (!s || s === '*') return true;

    // Extract :not(...) pseudo-classes
    while (s.includes(':not(')) {
      const idx = s.indexOf(':not(');
      let depth = 1;
      let end = idx + 5;
      while (end < s.length && depth > 0) {
        if (s[end] === '(') depth++;
        else if (s[end] === ')') depth--;
        end++;
      }
      const inner = s.slice(idx + 5, end - 1);
      if (matchesSelectorList(el, inner)) return false;
      s = s.slice(0, idx) + s.slice(end);
    }

    if (s.includes(':checked')) {
      if (!el.checked) return false;
      s = s.replace(/:checked/g, '');
    }
    if (s.includes(':disabled')) {
      if (!el.disabled) return false;
      s = s.replace(/:disabled/g, '');
    }

    // Extract [attr...] blocks
    const attrRe = /\[([A-Za-z0-9_:-]+)(?:([*^$~|]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
    let am;
    while ((am = attrRe.exec(s)) !== null) {
      const attrName = am[1].toLowerCase();
      const op = am[2];
      const expected = am[3] !== undefined ? am[3] : (am[4] !== undefined ? am[4] : (am[5] || ''));
      if (attrName === 'readonly') {
        if (!el.readOnly) return false;
        continue;
      }
      if (attrName === 'disabled') {
        if (!el.disabled) return false;
        continue;
      }
      if (attrName === 'hidden') {
        if (!el.hidden) return false;
        continue;
      }
      if (!el.hasAttribute(attrName)) return false;
      if (op === '=') {
        if (el.getAttribute(attrName) !== expected) return false;
      } else if (op === '^=') {
        if (!String(el.getAttribute(attrName) || '').startsWith(expected)) return false;
      }
    }
    s = s.replace(attrRe, '').trim();

    const tagMatch = s.match(/^[A-Za-z][A-Za-z0-9-]*/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      s = s.slice(tagMatch[0].length);
    }
    for (const idm of s.matchAll(/#([A-Za-z0-9_-]+)/g)) {
      if (el.id !== idm[1]) return false;
    }
    for (const clm of s.matchAll(/\.([A-Za-z0-9_-]+)/g)) {
      if (!el.classList.contains(clm[1])) return false;
    }
    return true;
  }

  function matchesSingleSelector(el, sel) {
    const tokens = splitCombinators(sel);
    if (!tokens.length) return false;
    let idx = tokens.length - 1;
    if (tokens[idx].type !== 'sel' || !matchesCompound(el, tokens[idx].val)) return false;
    let cur = el;
    idx--;
    while (idx >= 0) {
      const comb = tokens[idx].val;
      const prevSel = tokens[idx - 1].val;
      idx -= 2;
      if (comb === '>') {
        cur = cur.parentNode;
        if (!cur || cur.nodeType !== 1 || !matchesCompound(cur, prevSel)) return false;
      } else {
        cur = cur.parentNode;
        while (cur && cur.nodeType === 1 && !matchesCompound(cur, prevSel)) {
          cur = cur.parentNode;
        }
        if (!cur || cur.nodeType !== 1) return false;
      }
    }
    return true;
  }

  function matchesSelectorList(el, selector) {
    if (!selector) return false;
    const list = splitTopCommas(selector);
    return list.some(s => matchesSingleSelector(el, s));
  }

  function parseAttributes(el, attrText) {
    if (!attrText) return;
    const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(attrText)) !== null) {
      const name = m[1];
      if (name === '/') continue;
      const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
      el.setAttribute(name, decodeEntities(val));
    }
  }

  function parseFragmentInto(parent, html, ownerDoc) {
    const cleaned = html.replace(/<!--[\s\S]*?-->/g, '');
    const tagRe = /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
    const stack = [parent];
    let lastIdx = 0;
    let m;
    while ((m = tagRe.exec(cleaned)) !== null) {
      const textChunk = cleaned.slice(lastIdx, m.index);
      if (textChunk) {
        const top = stack[stack.length - 1];
        top._text += decodeEntities(textChunk);
      }
      lastIdx = tagRe.lastIndex;
      const isClose = m[1] === '/';
      const tag = m[2].toLowerCase();
      const attrStr = m[3] || '';
      const selfClose = /\/\s*$/.test(attrStr) || VOID_HTML_TAGS.has(tag);

      if (isClose) {
        for (let s = stack.length - 1; s >= 1; s--) {
          if (stack[s].tagName.toLowerCase() === tag) {
            stack.length = s;
            break;
          }
        }
      } else {
        const node = new MiniElement(tag, ownerDoc);
        parseAttributes(node, attrStr);
        stack[stack.length - 1].appendChild(node);
        if (!selfClose) stack.push(node);
      }
    }
    const tail = cleaned.slice(lastIdx);
    if (tail) {
      stack[stack.length - 1]._text += decodeEntities(tail);
    }
  }

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    visibilityState: 'visible',
    title: '',
    listeners: new Map(),
    documentElement: null,
    head: null,
    body: null,
    get activeElement() { return activeEl || this.body; },
    createElement(tag) { return new MiniElement(tag, doc); },
    createTextNode(txt) {
      const span = new MiniElement('SPAN', doc);
      span.textContent = String(txt == null ? '' : txt);
      return span;
    },
    getElementById(id) {
      let found = null;
      walkElements(doc.documentElement, el => {
        if (el.id === id) { found = el; return true; }
        return false;
      });
      return found;
    },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    },
    dispatchEvent(ev) {
      if (!ev.target) ev.target = doc.activeElement || doc.body;
      ev.defaultPrevented = !!ev.defaultPrevented;
      ev.preventDefault = function () { this.defaultPrevented = true; };
      ev.stopPropagation = function () {};
      const list = this.listeners.get(ev.type);
      if (list) {
        for (const fn of list.slice()) fn.call(doc, ev);
      }
      return !ev.defaultPrevented;
    }
  };

  const rootHolder = new MiniElement('ROOT', doc);
  const withoutDoctype = String(htmlSource || '')
    .replace(/<!DOCTYPE[^>]*>/i, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  parseFragmentInto(rootHolder, withoutDoctype, doc);

  doc.documentElement = rootHolder.children.find(c => c.tagName === 'HTML') || new MiniElement('HTML', doc);
  doc.head = doc.documentElement.children.find(c => c.tagName === 'HEAD') || new MiniElement('HEAD', doc);
  doc.body = doc.documentElement.children.find(c => c.tagName === 'BODY') || new MiniElement('BODY', doc);
  doc.documentElement.parentNode = doc;
  activeEl = doc.body;

  return doc;
}

/* --------------------------------------------------------------------------
 * WCAG 2.1 Luminance & Contrast Helpers (Opus P0-6)
 * -------------------------------------------------------------------------- */
function hexToRgb(hex) {
  const clean = String(hex).trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/* --------------------------------------------------------------------------
 * Isolated EngDB Factory & Live Lesson VM Booter
 * -------------------------------------------------------------------------- */
const dbSrc = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');
const dataLoaderSrc = fs.readFileSync(path.join(ROOT, 'assets/data-loader.js'), 'utf8');
const themeInitSrc = fs.readFileSync(path.join(ROOT, 'assets/theme-init.js'), 'utf8');
const swipeDeckSrc = fs.readFileSync(path.join(ROOT, 'assets/swipe-deck.js'), 'utf8');
const vocabConceptsSrc = fs.readFileSync(path.join(ROOT, 'assets/vocab-concepts.js'), 'utf8');
const lessonJsSrc = fs.readFileSync(path.join(ROOT, 'assets/lesson.js'), 'utf8');
const lessonHtmlSrc = fs.readFileSync(path.join(ROOT, 'lesson.html'), 'utf8');
const indexHtmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const styleCssSrc = fs.readFileSync(path.join(ROOT, 'assets/style.css'), 'utf8');
const fontsCssSrc = fs.readFileSync(path.join(ROOT, 'assets/fonts.css'), 'utf8');
const EngTerrarium = require(path.join(ROOT, 'assets/terrarium.js'));
const EngSwipeDeck = require(path.join(ROOT, 'assets/swipe-deck.js'));

function loadCurriculum() {
  return require(path.join(ROOT, 'data/curriculum.js'));
}

function makeIsolatedDb(initialStore) {
  const store = Object.assign({}, initialStore || {});
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    URL,
    URLSearchParams,
    TextEncoder,
    document: { documentElement: { setAttribute() {}, getAttribute() { return 'light'; } } },
    navigator: {},
    location: { protocol: 'https:', search: '', hash: '' },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    }
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(dbSrc, ctx);
  const parseInVm = obj => vm.runInContext(`(${JSON.stringify(obj)})`, ctx);
  return { db: ctx.EngDB, store, ctx, parseInVm };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

async function bootLessonVm(curriculum, qidRevisions, opts) {
  const o = opts || {};
  const search = o.search || '?day=1';
  const hash = o.hash || '';
  const doc = createMiniDom(lessonHtmlSrc);
  const store = Object.assign({}, o.localStorage || {});
  const timers = new Set();

  const ctx = {
    console,
    URL,
    URLSearchParams,
    TextEncoder,
    queueMicrotask,
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => { timers.delete(id); fn(); }, Math.min(ms || 0, 20));
      if (id && typeof id.unref === 'function') id.unref();
      timers.add(id);
      return id;
    },
    clearTimeout: id => { timers.delete(id); clearTimeout(id); },
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
    requestAnimationFrame: fn => setTimeout(fn, 0),
    cancelAnimationFrame: id => clearTimeout(id),
    document: doc,
    navigator: { onLine: true, userActivation: { hasBeenActive: true } },
    location: { protocol: 'https:', pathname: '/lesson.html', search, hash, href: `https://app.local/lesson.html${search}${hash}`, reload() {} },
    history: { replaceState(_s, _t, url) { if (typeof url === 'string' && url.includes('#')) ctx.location.hash = '#' + url.split('#')[1]; } },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    scrollTo: () => {},
    scrollY: 0,
    innerWidth: o.innerWidth || 1440,
    innerHeight: o.innerHeight || 900,
    confirm: o.onConfirm || (() => true),
    alert: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    EngAudio: {
      isSupported: () => true,
      getRate: () => 1,
      setRate: () => {},
      speak: (_txt, spOpts) => { if (spOpts && typeof spOpts.onEnd === 'function') spOpts.onEnd(); },
      stop: () => {},
      onVoicesChanged: () => {}
    },
    EngRecorder: {
      isSupported: () => true,
      isRecording: () => false,
      cleanup: () => {}
    }
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  ctx.ENGLISH_CURRICULUM = vm.runInContext(`(${JSON.stringify(curriculum)})`, ctx);

  vm.runInContext(themeInitSrc, ctx);
  vm.runInContext(dataLoaderSrc, ctx);
  vm.runInContext(dbSrc, ctx);
  await ctx.EngDB.ready;
  if (typeof o.setupDb === 'function') {
    await o.setupDb(ctx.EngDB);
  }
  vm.runInContext(vocabConceptsSrc, ctx);
  vm.runInContext(swipeDeckSrc, ctx);
  vm.runInContext(lessonJsSrc, ctx);
  await flushMicrotasks(14);

  return {
    ctx,
    doc,
    db: ctx.EngDB,
    cleanup() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    }
  };
}

/* ==========================================================================
 * Execute All v9 Gates
 * ========================================================================== */
(async () => {
  const curriculum = loadCurriculum();
  const allCoreVocab = [];
  curriculum.days.forEach(d => {
    (d.vocab || []).forEach(v => {
      allCoreVocab.push(Object.assign({}, v, { day: d.day, stage: d.stage, cefr: d.cefr }));
    });
  });

  /* ------------------------------------------------------------------------
   * 1. Opus P0-1: qid-revisions.json, dist Forwarding & DB.reconcileQidRevisions
   * ------------------------------------------------------------------------ */
  section('1. Opus P0-1: qid-revisions.json, dist Embedding & DB.reconcileQidRevisions()');

  const qidRevPath = path.join(ROOT, 'data/qid-revisions.json');
  assert(fs.existsSync(qidRevPath), 'data/qid-revisions.json exists on disk');
  const qidRevisions = JSON.parse(fs.readFileSync(qidRevPath, 'utf8'));
  const expectedRevisedQids = [
    ['q_758efcbd', 1], ['q_60815602', 1], ['q_7c989a21', 1], ['q_e12f08ac', 1], ['q_ca2d4793', 1],
    ['q_1b2d1c9b', 11], ['q_10d16585', 17], ['q_08791fea', 126]
  ];
  for (const [qid, expectedDay] of expectedRevisedQids) {
    const entry = qidRevisions[qid];
    assert(
      entry && entry.rev >= 2 && entry.day === expectedDay,
      `data/qid-revisions.json registers ${qid} on Day ${expectedDay} with rev >= 2`
    );
  }

  // Check dist/data/index.<hash>.json & dist/data/qid-revisions.<hash>.json + dist/data/days/{001,011,017,126}.json
  const distDataFiles = fs.existsSync(path.join(DIST, 'data')) ? fs.readdirSync(path.join(DIST, 'data')) : [];
  const distIndexName = distDataFiles.find(f => /^index\.[a-f0-9]{8}\.json$/.test(f));
  const distQidRevName = distDataFiles.find(f => /^qid-revisions\.[a-f0-9]{8}\.json$/.test(f));
  assert(!!distIndexName, 'dist/data/index.<hash>.json exists');
  assert(!!distQidRevName, 'dist/data/qid-revisions.<hash>.json exists');

  if (distIndexName) {
    const distIdx = JSON.parse(fs.readFileSync(path.join(DIST, 'data', distIndexName), 'utf8'));
    assert(
      distIdx.qidRevisions && Object.keys(distIdx.qidRevisions).length === Object.keys(qidRevisions).length,
      `dist/data/${distIndexName} embeds complete index.qidRevisions (${Object.keys(distIdx.qidRevisions || {}).length} entries)`
    );
    assert(
      distIdx.days.every(d => typeof d.titleShort === 'string' && d.titleShort.length > 0 && d.titleShort.length <= 48),
      'dist/data/index.<hash>.json forwards titleShort <= 48 chars for all 180 days'
    );
  }

  const distDayDir = path.join(DIST, 'data/days');
  const distDayFiles = fs.existsSync(distDayDir) ? fs.readdirSync(distDayDir) : [];
  for (const revDay of [1, 11, 17, 126]) {
    const prefix = String(revDay).padStart(3, '0') + '.';
    const dayFile = distDayFiles.find(f => f.startsWith(prefix) && f.endsWith('.json'));
    assert(!!dayFile, `dist/data/days/${prefix}<hash>.json exists`);
    if (dayFile) {
      const dayJson = JSON.parse(fs.readFileSync(path.join(distDayDir, dayFile), 'utf8'));
      assert(dayJson.qidRev && typeof dayJson.qidRev === 'object', `Day ${revDay} chunk stamps d.qidRev`);
    }
  }

  // Functional reconciliation test across Days 1, 11, 17, 126 + unaffected control items
  {
    const { db, parseInVm } = makeIsolatedDb();
    await db.ready;
    const vmQidRevisions = parseInVm(qidRevisions);
    const controlQidD1 = curriculum.days[0].exercises.multipleChoice[0].qid;
    const controlQidD2 = curriculum.days[1].exercises.multipleChoice[0].qid;

    await db.saveDraft(1, parseInVm({
      answers: { q_758efcbd: 'old-past-ans', q_ca2d4793: 'old-ans-5', [controlQidD1]: 'kept-d1-mc' },
      firstAttempt: {
        q_758efcbd: { ok: false, given: 'old-past-ans' },
        [controlQidD1]: { ok: true, given: 'kept-d1-mc' }
      },
      steps: { vocab: true }
    }));
    await db.saveDraft(11, parseInVm({
      answers: { q_1b2d1c9b: 'will have finished' },
      firstAttempt: { q_1b2d1c9b: { ok: false, given: 'will have finished' } }
    }));
    await db.saveDraft(17, parseInVm({
      answers: { q_10d16585: 'a' },
      firstAttempt: { q_10d16585: { ok: false, given: 'a' } }
    }));
    await db.saveDraft(126, parseInVm({
      answers: { q_08791fea: 'the' },
      firstAttempt: { q_08791fea: { ok: false, given: 'the' } }
    }));
    await db.saveDraft(2, parseInVm({
      answers: { [controlQidD2]: 'untouched-d2' },
      firstAttempt: { [controlQidD2]: { ok: true, given: 'untouched-d2' } }
    }));

    db.recordMistake(parseInVm({ qid: 'q_758efcbd', day: 1, cefr: 'A1', part: 'review', prompt: 'Old D1', answer: 'went' }));
    db.recordMistake(parseInVm({ qid: 'q_1b2d1c9b', day: 11, cefr: 'A1', part: 'review', prompt: 'Old D11', answer: 'will have' }));
    db.recordMistake(parseInVm({ qid: 'q_10d16585', day: 17, cefr: 'A2', part: 'review', prompt: 'Old D17', answer: 'an' }));
    db.recordMistake(parseInVm({ qid: 'q_08791fea', day: 126, cefr: 'B2', part: 'fill', prompt: 'Old D126', answer: '-' }));
    db.recordMistake(parseInVm({ qid: controlQidD2, day: 2, cefr: 'A1', part: 'mc', prompt: 'Valid D2 mistake', answer: 'B' }));

    const res1 = db.reconcileQidRevisions(vmQidRevisions);
    assert(
      res1.reconciled === 8 && res1.draftsCleaned >= 4 && res1.mistakesCleared === 4,
      `DB.reconcileQidRevisions reconciles 8 qids, cleans Days 1/11/17/126 drafts & 4 stale mistakes (got ${JSON.stringify(res1)})`
    );

    const d1After = db.getDraft(1);
    assert(
      !('q_758efcbd' in d1After.answers) && !('q_ca2d4793' in d1After.answers) &&
      !('q_758efcbd' in d1After.firstAttempt) &&
      d1After.answers[controlQidD1] === 'kept-d1-mc' &&
      d1After.firstAttempt[controlQidD1].ok === true &&
      d1After.steps.vocab === true,
      'Day 1 revised qids cleared from draft.answers & firstAttempt while unaffected MC answer & steps.vocab remain intact'
    );
    assert(!('q_1b2d1c9b' in db.getDraft(11).answers), 'Day 11 q_1b2d1c9b cleared from draft');
    assert(!('q_10d16585' in db.getDraft(17).answers), 'Day 17 q_10d16585 cleared from draft');
    assert(!('q_08791fea' in db.getDraft(126).answers), 'Day 126 q_08791fea cleared from draft');
    assert(db.getDraft(2).answers[controlQidD2] === 'untouched-d2', 'Day 2 unaffected draft stays 100% untouched');

    const remainingMistakes = db.getMistakes();
    assert(
      remainingMistakes.length === 1 && remainingMistakes[0].qid === controlQidD2,
      `Only unaffected mistake (${controlQidD2}) remains in Mistake Bank (count=${remainingMistakes.length})`
    );

    const res2 = db.reconcileQidRevisions(vmQidRevisions);
    assert(res2.reconciled === 0 && res2.draftsCleaned === 0 && res2.mistakesCleared === 0, 'DB.reconcileQidRevisions is idempotent on subsequent boot');
  }

  /* ------------------------------------------------------------------------
   * 2. Opus P0-2 & P0-8: Frozen 5,038 QIDs, 1,142 VIDs, Pure EN TTS & Remap
   * ------------------------------------------------------------------------ */
  section('2. Opus P0-2 & P0-8: 5,038 Frozen QIDs, 1,142 VIDs, Pure EN TTS & Citation Remap');

  const freezeMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/qid-freeze-map.json'), 'utf8'));
  const freezeSlots = freezeMap.slots || freezeMap;
  const partShort = { multipleChoice: 'mc', fillBlank: 'fill', sentenceBuild: 'build', transformation: 'trans', review: 'review' };

  let qidCount = 0;
  let slotMismatches = 0;
  const seenVids = new Set();
  let coreTierCount = 0;
  let extTierCount = 0;
  let viInEnExamples = 0;
  let buildWithVi = 0;
  let buildTotal = 0;
  let badTitleShort = 0;
  let badOddCoreQids = 0;
  let badExamCoreQids = 0;
  let badCitations = 0;

  const VI_DIACRITIC_RE = /[À-ỹĂăĐđĨĩŨũƠơƯưẠ-ỹ]/;

  for (const d of curriculum.days) {
    if (typeof d.titleShort !== 'string' || d.titleShort.length === 0 || d.titleShort.length > 48) {
      badTitleShort++;
    }
    for (const v of (d.vocab || [])) {
      seenVids.add(v.vid);
      if (v.tier === 'core') coreTierCount++;
      else if (v.tier === 'extended') extTierCount++;
    }
    for (const ex of ((d.grammar && d.grammar.examples) || [])) {
      const enRaw = typeof ex === 'string' ? ex : (ex && ex.en) || '';
      const enClean = enRaw.replace(/<[^>]+>/g, '');
      if (!enClean || VI_DIACRITIC_RE.test(enClean)) viInEnExamples++;
    }
    const dayQids = new Set();
    for (const [field, shortKey] of Object.entries(partShort)) {
      const arr = (d.exercises && d.exercises[field]) || [];
      arr.forEach((q, idx) => {
        qidCount++;
        dayQids.add(q.qid);
        const slotKey = `${d.day}:${shortKey}:${idx}`;
        if (freezeSlots[slotKey] !== q.qid) slotMismatches++;
        if (field === 'sentenceBuild') {
          buildTotal++;
          if (typeof q.vi === 'string' && q.vi.trim().length > 0) buildWithVi++;
        }
        if (d.day >= 61) {
          for (const txt of [q.hint, q.explanation]) {
            if (!txt) continue;
            for (const cm of String(txt).matchAll(/\b(?:Ngày|Day)\s+(\d{1,3})\b/g)) {
              const refDay = parseInt(cm[1], 10);
              if (!(refDay >= 1 && refDay <= d.day)) badCitations++;
            }
          }
        }
      });
    }
    if (!d.isPractice && !d.isExam) {
      if (!Array.isArray(d.practiceCoreQids) || d.practiceCoreQids.length !== 14 || !d.practiceCoreQids.every(q => dayQids.has(q))) {
        badOddCoreQids++;
      }
    }
    if (d.isExam) {
      const expectedExamCore = d.stage <= 4 ? 32 : 34;
      if (!Array.isArray(d.examCoreQids) || d.examCoreQids.length !== expectedExamCore || !d.examCoreQids.every(q => dayQids.has(q))) {
        badExamCoreQids++;
      }
    }
  }

  assert(qidCount === 5038 && slotMismatches === 0, `All 5,038 frozen qids match data/qid-freeze-map.json 100% (count=${qidCount}, mismatches=${slotMismatches})`);
  assert(seenVids.size === 1142 && coreTierCount + extTierCount === 1142, `All 1,142 unique vids preserved and Set A/B tiered (core=${coreTierCount}, extended=${extTierCount})`);
  assert(viInEnExamples === 0, `0 Vietnamese diacritics in English TTS grammar examples across 180 days (got ${viInEnExamples})`);
  assert(buildTotal === 870 && buildWithVi === 870, `100% of sentenceBuild items (870/870) carry Vietnamese cues (got ${buildWithVi}/${buildTotal})`);
  assert(badTitleShort === 0, `All 180 days provide titleShort <= 48 chars (violations=${badTitleShort})`);
  assert(badOddCoreQids === 0, `All 72 Odd lessons precompute 14 valid practiceCoreQids (violations=${badOddCoreQids})`);
  assert(badExamCoreQids === 0, `All 18 Milestone Exams precompute 32/34 valid examCoreQids (violations=${badExamCoreQids})`);
  assert(badCitations === 0, `All S5-S6 Day citations resolve to valid days <= current day (violations=${badCitations})`);

  // synthDaySummary & theme-init STAGE_RANGES parity
  {
    const { db } = makeIsolatedDb();
    let examSynthCount = 0;
    let practiceSynthCount = 0;
    for (let d = 1; d <= 180; d++) {
      const s = db.synthDaySummary(d);
      if (s.isExam) examSynthCount++;
      if (s.isPractice) practiceSynthCount++;
    }
    assert(examSynthCount === 18 && practiceSynthCount === 90, `DB.synthDaySummary identifies all 18 exams and 90 practice days (exams=${examSynthCount}, practice=${practiceSynthCount})`);

    for (const [dayNum, expectedStage] of [[1, 1], [14, 1], [15, 2], [19, 2], [30, 2], [31, 3], [46, 3], [47, 4], [60, 4], [61, 5], [114, 5], [120, 5], [121, 6], [180, 6]]) {
      const doc = createMiniDom(lessonHtmlSrc);
      const tCtx = {
        document: doc,
        window: null,
        localStorage: { getItem: () => null },
        matchMedia: () => ({ matches: false }),
        URLSearchParams
      };
      tCtx.window = Object.assign(tCtx, { location: { search: `?day=${dayNum}` } });
      vm.runInNewContext(themeInitSrc, tCtx);
      assert(
        doc.documentElement.getAttribute('data-stage') === String(expectedStage) &&
        doc.body.getAttribute('data-stage') === String(expectedStage),
        `theme-init.js synchronously maps ?day=${dayNum} -> data-stage="${expectedStage}" matching DB.STAGE_RANGES`
      );
    }
  }

  /* ------------------------------------------------------------------------
   * 3. Opus P0-3: Exam Day (day=19) & Debrief Day (day=20) Live VM Flow
   * ------------------------------------------------------------------------ */
  section('3. Opus P0-3: Exam Day (day=19) Intro Scope Lock & Debrief Day (day=20) Intro Deck');

  {
    const examVm = await bootLessonVm(curriculum, qidRevisions, { search: '?day=19', hash: '#practice' });
    const { doc, db } = examVm;

    const tabVocabBtn = doc.getElementById('tabbtn-vocab');
    const tabDlgBtn = doc.getElementById('tabbtn-dialogue');
    const examIntroCard = doc.getElementById('exam-intro-card');
    const scopeOpts = doc.getElementById('exam-scope-options');
    const startBtn = doc.getElementById('exam-start-btn');

    assert(tabVocabBtn && tabVocabBtn.hidden === true, 'Exam Day 19 hides Step 1 (#tabbtn-vocab)');
    assert(tabDlgBtn && tabDlgBtn.hidden === true, 'Exam Day 19 hides Step 3 (#tabbtn-dialogue)');
    assert(examIntroCard && examIntroCard.hidden === false, 'Exam Day 19 opens #exam-intro-card before starting timer');
    assert(
      scopeOpts && /32 câu\s*·\s*25 phút/.test(scopeOpts.textContent) && /60 câu\s*·\s*40 phút/.test(scopeOpts.textContent),
      `Exam Day 19 offers Standard "32 câu · 25 phút" vs Full "60 câu · 40 phút" (got "${scopeOpts && scopeOpts.textContent}")`
    );

    const day19Words = curriculum.days.find(d => d.day === 19).vocab;
    const seededOnExam = day19Words.filter(v => db.getVocabSrsRecord(v.en) !== null);
    assert(seededOnExam.length === 0, `Exam Day 19 seeds ZERO exam-day vocab words into SRS (seeded=${seededOnExam.length})`);

    // Start exam -> intro hides, 32 questions active, data-layout="exam", combo bar stays hidden
    startBtn.click();
    await flushMicrotasks(4);
    assert(examIntroCard.hidden === true, 'Clicking #exam-start-btn closes #exam-intro-card and enters Exam Workbench');
    const wb = doc.getElementById('practice-workbench');
    assert(wb && wb.getAttribute('data-layout') === 'exam', 'Exam Day 19 sets #practice-workbench[data-layout="exam"]');
    const visibleQs = doc.querySelectorAll('#tab-practice .q-item').filter(el => !el.hidden);
    assert(visibleQs.length === 32, `Standard scope renders exact 32 exam questions on Day 19 (got ${visibleQs.length})`);
    assert(
      doc.getElementById('practice-combo-status').hidden === true &&
      doc.getElementById('focus-combo-status').hidden === true,
      'Exam layout keeps both combo indicators strictly hidden'
    );
    examVm.cleanup();
  }

  {
    const debriefVm = await bootLessonVm(curriculum, qidRevisions, { search: '?day=20', hash: '#vocab' });
    const { doc, db } = debriefVm;
    const day19Words = curriculum.days.find(d => d.day === 19).vocab;
    const firstWordEl = doc.querySelector('#vocab-deck .swipe-face-front .srs-word');
    assert(
      firstWordEl && firstWordEl.textContent.trim() === day19Words[0].en,
      `Debrief Day 20 surfaces Day 19's words as mandatory Intro Deck on Intro Face (first="${firstWordEl && firstWordEl.textContent.trim()}", expected="${day19Words[0].en}")`
    );
    const firstSeededRec = db.getVocabSrsRecord(day19Words[0].en);
    assert(
      firstSeededRec && firstSeededRec.reviewCount === 0,
      'Debrief Day 20 seeds exposed card on first exposure with reviewCount === 0'
    );
    debriefVm.cleanup();
  }

  /* ------------------------------------------------------------------------
   * 4. Opus P0-4: Seed-on-Exposure & Universal reviewCount === 0 Intro Rule
   * ------------------------------------------------------------------------ */
  section('4. Opus P0-4: Seed-on-Exposure & reviewCount === 0 Excluded from Due/WARMUP');

  {
    const { db } = makeIsolatedDb();
    await db.ready;
    db.registerCoreVocab(allCoreVocab);

    const day1 = curriculum.days[0];
    const setAWords = day1.vocab.filter(v => v.tier !== 'extended');
    const setBWords = day1.vocab.filter(v => v.tier === 'extended');
    assert(setAWords.length >= 7 && setBWords.length >= 4, `Day 1 has Set A (${setAWords.length}) and Set B (${setBWords.length})`);

    const today = '2026-12-11';
    const tomorrow = db.addLocalDays(today, 1);

    // Seed Set B passively as unseen (reviewCount: 0) and review Set A actively
    setBWords.forEach(v => db.seedVocabItem(v, 1, 'A1', { today, seen: false }));
    assert(
      setBWords.every(v => {
        const r = db.getVocabSrsRecord(v.en);
        return r && r.reviewCount === 0;
      }),
      'DB.seedVocabItem({ seen: false }) creates records with reviewCount === 0'
    );

    // Unseen Set B words MUST NOT appear in due counts, review queue, box distribution, or WARMUP tomorrow!
    db.recordDayScore(1, 12, 14, { today });
    assert(db.getDueVocabCount(tomorrow) === 0, 'Unseen reviewCount === 0 words are excluded from getDueVocabCount tomorrow');
    assert(db.getDueSummary(tomorrow).totalDue === 0, 'Unseen reviewCount === 0 words are excluded from getDueSummary tomorrow');
    assert(db.getUnifiedReviewQueue({ today: tomorrow }).totalDue === 0, 'Unseen reviewCount === 0 words are excluded from getUnifiedReviewQueue');
    assert(db.getVocabBoxDistribution().totalTracked === 0, 'Unseen reviewCount === 0 words are excluded from 5-box vault counts');
    const stateTomorrowUnseen = db.resolveTodayState(curriculum.days, curriculum.stages, tomorrow);
    assert(
      stateTomorrowUnseen.state === 'READY',
      `Unseen reviewCount === 0 Set B words do NOT trigger WARMUP tomorrow (got ${stateTomorrowUnseen.state})`
    );

    // Universal swipe-deck safeguard: reviewCount === 0 card forced to Intro Face & 0 DB write on left swipe
    const revZeroCard = Object.assign({}, setBWords[0], { reviewCount: 0 });
    const swipeLeftDecision = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: false, isNewWord: false, card: revZeroCard, leftCountThisSession: 0 });
    assert(
      swipeLeftDecision.rating === null && swipeLeftDecision.requeue === true && swipeLeftDecision.shouldLogCard === false,
      `EngSwipeDeck.mapSwipe forces intro semantics (0 DB rating write) when card.reviewCount === 0 (got ${JSON.stringify(swipeLeftDecision)})`
    );

    const hostDoc = createMiniDom('<html lang="vi"><body><div id="mount"></div></body></html>');
    const mount = hostDoc.getElementById('mount');
    const ctrl = EngSwipeDeck.createController({
      container: mount,
      items: [revZeroCard],
      isIntro: false,
      animate: false,
      // Deliberately simulate a hidden-word recall renderFront that omits .srs-word!
      renderFront: () => '<div class="srs-card-front"><p>Hidden recall front</p></div>',
      renderBack: (c) => `<div class="srs-card-back"><p class="srs-vi">${c.vi}</p></div>`
    });
    const swipeCardEl = mount.querySelector('.swipe-card');
    const forcedWordEl = mount.querySelector('.swipe-face-front .srs-word');
    assert(
      swipeCardEl && swipeCardEl.getAttribute('data-card-mode') === 'intro' &&
      forcedWordEl && forcedWordEl.textContent === revZeroCard.en,
      'EngSwipeDeck universal P0-4 safeguard forces Intro Face showing headword whenever reviewCount === 0'
    );
    ctrl.destroy();

    // Regression guard: already-reviewed card (reviewCount >= 1) inside an odd-day deck (isIntro: true) MUST NOT leak headword onto recall front
    const reviewedCard = Object.assign({}, setAWords[0], { reviewCount: 2, isIntro: false });
    const ctrlRecall = EngSwipeDeck.createController({
      container: mount,
      items: [{ __swipeEntry: true, card: reviewedCard, id: reviewedCard.vid, isNewWord: false, box: 2 }],
      isIntro: true,
      animate: false,
      renderFront: () => '<div class="srs-card-front"><p>Photo recall only</p></div>',
      renderBack: (c) => `<div class="srs-card-back"><p class="srs-word">${c.en}</p><p class="srs-vi">${c.vi}</p></div>`
    });
    const recallCardEl = mount.querySelector('.swipe-card');
    const leakedFrontWord = mount.querySelector('.swipe-face-front .srs-word');
    assert(
      recallCardEl && recallCardEl.getAttribute('data-card-mode') === 'review' && !leakedFrontWord,
      'EngSwipeDeck preserves clean recall front (zero headword leak) for reviewCount >= 1 cards inside odd-day decks'
    );
    ctrlRecall.destroy();
  }

  /* ------------------------------------------------------------------------
   * 5. Opus P0-6: 6 Re-Hued CEFR Stage Palettes, Contrast & Neutral Selection
   * ------------------------------------------------------------------------ */
  section('5. Opus P0-6: Re-Hued CEFR Stage Palettes, WCAG AA+ Contrast & Neutral Selection');

  {
    const styleClean = styleCssSrc.replace(/\/\*[\s\S]*?\*\//g, '');
    const lightSemantic = ['#0B7A5C', '#B45309', '#C8332B']; // --success, --warn, --danger
    const darkSemantic = ['#34D399', '#FBBF24', '#FB7185'];
    const lightStages = [
      { s: 1, accent: '#0A668C', panelBg: '#0E314A', panelAcc: '#A3E6FF' },
      { s: 2, accent: '#1B4FD8', panelBg: '#132B5E', panelAcc: '#B8D4FF' },
      { s: 3, accent: '#4338CA', panelBg: '#241F5E', panelAcc: '#CFD2FF' },
      { s: 4, accent: '#7E22CE', panelBg: '#3B165C', panelAcc: '#EACBFF' },
      { s: 5, accent: '#596100', panelBg: '#2E3409', panelAcc: '#EAEF94' },
      { s: 6, accent: '#9D175E', panelBg: '#4F0F33', panelAcc: '#FFCCE6' }
    ];
    const darkStages = [
      { s: 1, accent: '#59C1EA', panelBg: '#123954', panelAcc: '#B5EBFF' },
      { s: 2, accent: '#7AA8FF', panelBg: '#17326B', panelAcc: '#C4DCFF' },
      { s: 3, accent: '#A5ADFF', panelBg: '#29236B', panelAcc: '#D8DAFF' },
      { s: 4, accent: '#CA8CFF', panelBg: '#421A66', panelAcc: '#EED6FF' },
      { s: 5, accent: '#C2CB4E', panelBg: '#343B0B', panelAcc: '#EFF4A4' },
      { s: 6, accent: '#F48CC2', panelBg: '#59123A', panelAcc: '#FFD6EB' }
    ];

    for (const st of lightStages) {
      assert(!lightSemantic.includes(st.accent), `Light S${st.s} accent ${st.accent} is distinct from semantic status colors`);
      assert(new RegExp(`--stage-${st.s}\\s*:\\s*${st.accent}\\b`, 'i').test(styleClean), `style.css defines Light --stage-${st.s}: ${st.accent}`);
      const crBg = contrastRatio(st.accent, '#F6F4EC');
      const crElev = contrastRatio(st.accent, '#FFFFFF');
      const crPanelText = contrastRatio('#FFFFFF', st.panelBg);
      const crPanelAcc = contrastRatio(st.panelAcc, st.panelBg);
      assert(crBg >= 5.2 && crElev >= 5.5, `Light S${st.s} accent contrast >= 5.2:1 on paper & card (bg=${crBg.toFixed(2)}, card=${crElev.toFixed(2)})`);
      assert(crPanelText >= 12.0 && crPanelAcc >= 8.8, `Light S${st.s} panel contrast >= 8.8:1 (white=${crPanelText.toFixed(2)}, panelAcc=${crPanelAcc.toFixed(2)})`);
    }

    for (const st of darkStages) {
      assert(!darkSemantic.includes(st.accent), `Dark S${st.s} accent ${st.accent} is distinct from semantic status colors`);
      assert(new RegExp(`--stage-${st.s}\\s*:\\s*${st.accent}\\b`, 'i').test(styleClean), `style.css defines Dark --stage-${st.s}: ${st.accent}`);
      const crBg = contrastRatio(st.accent, '#111521');
      const crElev = contrastRatio(st.accent, '#20283C');
      const crPanelText = contrastRatio('#FFFFFF', st.panelBg);
      const crPanelAcc = contrastRatio(st.panelAcc, st.panelBg);
      assert(crBg >= 7.0 && crElev >= 6.0, `Dark S${st.s} accent contrast >= 6.0:1 on twilight & card (bg=${crBg.toFixed(2)}, card=${crElev.toFixed(2)})`);
      assert(crPanelText >= 11.5 && crPanelAcc >= 8.5, `Dark S${st.s} panel contrast >= 8.5:1 (white=${crPanelText.toFixed(2)}, panelAcc=${crPanelAcc.toFixed(2)})`);
    }

    // Neutral ungraded selection state check
    const optCheckedRule = styleClean.match(/\.opt:has\(input:checked\)[\s\S]*?\{([\s\S]*?)\}/);
    const optBody = optCheckedRule ? optCheckedRule[1] : '';
    assert(
      /border-color\s*:\s*var\(--ink\)/.test(optBody) &&
      /background-color\s*:\s*var\(--surface\)/.test(optBody) &&
      !/var\(--(?:accent|success|warn|danger)/.test(optBody),
      'Ungraded selected .opt / .opt-tile uses neutral var(--ink) border & var(--surface) fill (0 semantic/stage collision)'
    );

    const palAnsRule = styleClean.match(/\.pal-btn\.is-answered\s*\{([\s\S]*?)\}/);
    const palBody = palAnsRule ? palAnsRule[1] : '';
    assert(
      /border-color\s*:\s*var\(--ink\)/.test(palBody) && !/var\(--(?:accent|success|warn|danger)/.test(palBody),
      'Ungraded .pal-btn.is-answered uses neutral var(--ink) border'
    );
  }

  /* ------------------------------------------------------------------------
   * 6. Opus P0-7: Unified WARMUP_CAP = 6, WARMUP_MIN_DUE = 3 & warmupDoneDate
   * ------------------------------------------------------------------------ */
  section('6. Opus P0-7: Unified WARMUP_CAP = 6, WARMUP_MIN_DUE = 3 & warmupDoneDate');

  {
    const { db } = makeIsolatedDb();
    await db.ready;
    db.registerCoreVocab(allCoreVocab);

    assert(db.WARMUP_CAP === 6, `DB.WARMUP_CAP === 6 (got ${db.WARMUP_CAP})`);
    assert(db.WARMUP_MIN_DUE === 3, `DB.WARMUP_MIN_DUE === 3 (got ${db.WARMUP_MIN_DUE})`);
    assert(db.DEFAULT_SETTINGS.dailyGoalMinutes === 20, `DEFAULT_SETTINGS.dailyGoalMinutes === 20 (got ${db.DEFAULT_SETTINGS.dailyGoalMinutes})`);

    const day1Date = '2026-12-10';
    const day2Date = '2026-12-11';
    const day3Date = '2026-12-12';
    db.recordDayScore(1, 12, 14, { today: day1Date });

    const words = curriculum.days[0].vocab;
    db.reviewVocabCard(words[0], 3, { today: day1Date });
    db.reviewVocabCard(words[1], 3, { today: day1Date });
    assert(
      db.resolveTodayState(curriculum.days, curriculum.stages, day2Date).state === 'READY',
      '2 due cards (< WARMUP_MIN_DUE=3) stay in READY state without forcing Warmup'
    );

    db.reviewVocabCard(words[2], 3, { today: day1Date });
    assert(
      db.resolveTodayState(curriculum.days, curriculum.stages, day2Date).state === 'WARMUP',
      '3 due cards (>= WARMUP_MIN_DUE=3) enter WARMUP state'
    );

    db.markWarmupDone(day2Date);
    assert(db.isWarmupDoneToday(day2Date) === true, 'DB.isWarmupDoneToday(day2Date) is true after markWarmupDone');
    assert(
      db.resolveTodayState(curriculum.days, curriculum.stages, day2Date).state === 'READY',
      'warmupDoneDate prevents WARMUP from re-firing a second time on the same calendar day'
    );
    assert(
      db.resolveTodayState(curriculum.days, curriculum.stages, day3Date).state === 'WARMUP',
      'WARMUP fires normally again on the next calendar day'
    );

    const backup = db.buildBackupObject();
    const valBk = db.validateBackupObject(backup);
    assert(valBk && valBk.ok, `Backup v2 validator accepts settings.warmupDoneDate (${valBk && valBk.error || 'ok'})`);
    const syncEnv = db.buildCompactSyncEnvelope();
    assert(!syncEnv.settings || !('warmupDoneDate' in syncEnv.settings), 'Cloud Sync v3 compact envelope excludes device-local warmupDoneDate');
  }

  /* ------------------------------------------------------------------------
   * 7. Opus P0-10: Focus Mode Single-DOM hidden+inert, Keyboard & Skip Loop
   * ------------------------------------------------------------------------ */
  section('7. Opus P0-10: Focus Mode hidden+inert, Keyboard Guards, Combo & Skip Loop-Back');

  {
    const focusVm = await bootLessonVm(curriculum, qidRevisions, { search: '?day=1', hash: '#practice' });
    const { doc } = focusVm;

    const tabPrac = doc.getElementById('tab-practice');
    const wb = doc.getElementById('practice-workbench');
    const allItems = doc.querySelectorAll('#tab-practice .q-item');
    assert(tabPrac.classList.contains('is-focus-mode') && wb.getAttribute('data-layout') === 'focus', 'Day 1 Step 4 boots in 1-by-1 Focus Mode');
    assert(allItems.length === 14, `Odd Day 1 Focus Mode renders 14 curated practiceCoreQids (got ${allItems.length})`);

    const activeItems = allItems.filter(el => !el.hidden && !el.inert);
    const inactiveItems = allItems.filter(el => el.hidden && el.inert && el.hasAttribute('inert'));
    assert(
      activeItems.length === 1 && inactiveItems.length === 13 && activeItems[0] === allItems[0],
      `Exact 1 active .q-item visible and 13 inactive .q-items have BOTH hidden AND inert (active=${activeItems.length}, inactive=${inactiveItems.length})`
    );

    const inactiveBlocks = ['ex-block-fill', 'ex-block-build', 'ex-block-transform', 'ex-block-review'].map(id => doc.getElementById(id));
    assert(
      inactiveBlocks.every(b => b && b.hidden && b.inert && b.hasAttribute('inert')),
      'All 4 non-current .ex-block sections have BOTH hidden AND inert'
    );

    // Guard 1: Enter on a <button> (e.g., #focus-skip-btn) MUST NOT be intercepted by global Enter check handler
    const skipBtn = doc.getElementById('focus-skip-btn');
    const enterOnBtnEv = { type: 'keydown', key: 'Enter', target: skipBtn, bubbles: true };
    doc.dispatchEvent(enterOnBtnEv);
    assert(
      !enterOnBtnEv.defaultPrevented && !doc.getElementById('focus-check-btn').hidden,
      'Global Enter handler ignores <button> targets (native button activation wins, question stays unchecked)'
    );

    // Helper to pick correct answer on current active item
    const d1 = curriculum.days[0];
    const qByQid = new Map();
    for (const arr of Object.values(d1.exercises)) arr.forEach(q => qByQid.set(q.qid, q));

    function solveQuestionDom(qEl) {
      const qid = qEl.getAttribute('data-qid');
      const type = qEl.getAttribute('data-type');
      const qObj = qByQid.get(qid);
      if (type === 'mc') {
        const ansIdx = typeof qObj.answer === 'number' ? qObj.answer : qObj.options.indexOf(qObj.answer);
        const keyEv = { type: 'keydown', key: String(ansIdx + 1), target: qEl, bubbles: true };
        doc.dispatchEvent(keyEv);
      } else if (type === 'fill' || type === 'trans' || type === 'review') {
        const inps = qEl.querySelectorAll('input[type="text"]');
        const rawAns = Array.isArray(qObj.answer) ? qObj.answer[0] : String(qObj.answer).split(/\s*\|\s*/)[0];
        if (inps.length > 1 && rawAns.includes('/')) {
          const parts = rawAns.split('/').map(s => s.trim());
          inps.forEach((inp, idx) => { inp.value = parts[idx] || parts[0]; });
        } else if (inps[0]) {
          inps[0].value = rawAns;
        }
      } else if (type === 'build') {
        const words = String(qObj.answer).replace(/[.?!]+$/, '').trim().split(/\s+/);
        for (const w of words) {
          const poolChips = qEl.querySelectorAll('.build-pool .word-chip').filter(c => !c.disabled);
          const matchChip = poolChips.find(c => c.textContent.trim().replace(/[.?!]+$/, '').toLowerCase() === w.toLowerCase()) || poolChips[0];
          if (matchChip) matchChip.click();
        }
        qEl.querySelectorAll('.build-pool .word-chip').filter(c => !c.disabled).forEach(c => c.click());
      }
    }

    // Answer Q1 (MC) via keyboard 1..4 + Enter on card -> check -> Next
    solveQuestionDom(allItems[0]);
    const enterCheck1 = { type: 'keydown', key: 'Enter', target: allItems[0], bubbles: true };
    doc.dispatchEvent(enterCheck1);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert(enterCheck1.defaultPrevented && !doc.getElementById('focus-next-btn').hidden, 'Enter on MC card checks Q1 and reveals #focus-next-btn');
    assert(doc.activeElement === doc.getElementById('focus-next-btn'), 'Focus moves cleanly to #focus-next-btn after checking Q1');
    doc.getElementById('focus-next-btn').click();
    assert(!allItems[1].hidden && allItems[0].hidden && allItems[0].inert, 'Advancing moves to Q2 and sets Q1 hidden + inert');

    // Answer Q2 (MC) -> live Combo Streak x2 appears!
    solveQuestionDom(allItems[1]);
    doc.getElementById('focus-check-btn').click();
    const focusCombo = doc.getElementById('focus-combo-status');
    const headerCombo = doc.getElementById('practice-combo-status');
    assert(
      !focusCombo.hidden && !headerCombo.hidden && /Combo ×2/.test(doc.getElementById('focus-combo-text').textContent),
      `Answering 2 questions right on first try activates live Combo ×2 (got "${doc.getElementById('focus-combo-text').textContent}")`
    );
    doc.getElementById('focus-next-btn').click();

    // Skip Q3 -> loops back before Victory Card!
    doc.getElementById('focus-skip-btn').click();
    assert(!allItems[3].hidden && allItems[2].hidden, 'Clicking #focus-skip-btn defers Q3 and advances to Q4');

    // Solve Q4..Q14 (indices 3..13), verifying 1..4 guard inside text input on first fill item
    let testedDigitInInput = false;
    for (let idx = 3; idx < allItems.length; idx++) {
      const itemEl = allItems[idx];
      if (!testedDigitInInput && itemEl.getAttribute('data-type') === 'fill') {
        const textInp = itemEl.querySelector('input[type="text"]');
        if (textInp) {
          const digitEv = { type: 'keydown', key: '2', target: textInp, bubbles: true };
          doc.dispatchEvent(digitEv);
          assert(!digitEv.defaultPrevented, 'Digit keys 1..4 are NOT intercepted inside editable text inputs');
          testedDigitInInput = true;
        }
      }
      solveQuestionDom(itemEl);
      doc.getElementById('focus-check-btn').click();
      if (itemEl.getAttribute('data-type') === 'fill') {
        const textInp = itemEl.querySelector('input[type="text"]');
        assert(textInp && textInp.readOnly === true && textInp.disabled === false, 'Checked fill input stays readable with readOnly=true (not disabled)');
      }
      doc.getElementById('focus-next-btn').click();
    }
    assert(testedDigitInInput, 'Verified 1..4 keyboard guard on live fill input');

    // After Q14 Next, Victory Card MUST NOT open yet — must loop back to skipped Q3 (allItems[2])!
    const victoryCard = doc.getElementById('focus-victory-card');
    assert(
      victoryCard.hidden === true && allItems[2].hidden === false && allItems[2].inert === false,
      'Skipped Q3 loops back into Focus Card before Victory Card can appear'
    );

    // Now answer Q3 and click Next -> Victory Card opens!
    solveQuestionDom(allItems[2]);
    doc.getElementById('focus-check-btn').click();
    doc.getElementById('focus-next-btn').click();
    assert(
      victoryCard.hidden === false && /Hoàn thành bài tập Ngày 01/.test(victoryCard.textContent),
      'Completing final deferred question opens #focus-victory-card and submits practice'
    );

    focusVm.cleanup();
  }

  /* ------------------------------------------------------------------------
   * 8. Opus P0-5, P0-9, Hallmark, DeepMind & Living Terrarium Invariants
   * ------------------------------------------------------------------------ */
  section('8. Opus P0-5/P0-9, Hallmark + DeepMind Typography/CSS & Interactive Terrarium');

  {
    const styleClean = styleCssSrc.replace(/\/\*[\s\S]*?\*\//g, '');

    // Zero duplicate IDs in index.html & lesson.html
    for (const [name, html] of [['index.html', indexHtmlSrc], ['lesson.html', lessonHtmlSrc]]) {
      const cleanHtml = html.replace(/<!--[\s\S]*?-->/g, '');
      const seen = new Set();
      const dups = [];
      for (const m of cleanHtml.matchAll(/\bid="([^"]+)"/g)) {
        if (seen.has(m[1])) dups.push(m[1]);
        seen.add(m[1]);
      }
      assert(dups.length === 0, `${name} has 0 duplicate IDs (${seen.size} unique IDs, dups=${dups.join(',') || 'none'})`);
    }

    // P0-9: .banner-stack inside <main id="main"> in index.html & --topbar-h / --rail-w redefined in rail media queries
    const mainPos = indexHtmlSrc.indexOf('<main id="main"');
    const bannerPos = indexHtmlSrc.indexOf('<div class="banner-stack">');
    assert(mainPos !== -1 && bannerPos > mainPos, 'index.html places .banner-stack inside <main id="main"> so banners never push sticky Left Rail');
    assert(/@media\s*\(min-width:\s*900px\)[\s\S]*?--rail-w\s*:\s*76px[\s\S]*?--topbar-h\s*:\s*0px/.test(styleClean), 'style.css redefines --rail-w: 76px & --topbar-h: 0px at >= 900px');
    assert(/@media\s*\(min-width:\s*1280px\)[\s\S]*?--rail-w\s*:\s*228px/.test(styleClean), 'style.css expands Left Rail to --rail-w: 228px at >= 1280px');
    assert(/@media\s*\(max-width:\s*899px\)[\s\S]*?--topbar-h\s*:\s*52px/.test(styleClean), 'style.css sets mobile --topbar-h: 52px at < 900px');

    // Hallmark & DeepMind Typography / Anti-Slop Checks
    assert(/Be Vietnam Pro/.test(fontsCssSrc) && /Inter/.test(fontsCssSrc) && !/Lora/i.test(fontsCssSrc), 'fonts.css activates Be Vietnam Pro + Inter only (0 Lora)');
    const weight800Hits = styleClean.match(/font-weight\s*:\s*(?:800|900|extrabold|black)\b/gi) || [];
    assert(weight800Hits.length === 0, `style.css has 0 synthetic font-weight: 800/900 declarations (found ${weight800Hits.length})`);

    // 0 italic headings
    let italicHeadings = [];
    for (const block of styleClean.split('}')) {
      const [sel, body] = block.split('{');
      if (!sel || !body) continue;
      if (/font-style\s*:\s*italic\b/i.test(body) && /\b(?:h[1-6]|page-title|stage-title|panel-title|section-heading|brand-name)\b/i.test(sel)) {
        italicHeadings.push(sel.trim());
      }
    }
    assert(italicHeadings.length === 0, `style.css has 0 italic headings (violations=${italicHeadings.join(' | ') || 'none'})`);

    // 0 undefined CSS custom properties without fallbacks
    const definedVars = new Set([...styleClean.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)].map(m => m[1]));
    definedVars.add('--p');
    const undefVars = [];
    for (const m of styleClean.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^)]+))?\)/g)) {
      if (!definedVars.has(m[1]) && !m[2]) undefVars.push(m[1]);
    }
    assert(undefVars.length === 0, `style.css has 0 undefined CSS custom properties without fallback (undef=${undefVars.join(',') || 'none'})`);

    // Balanced braces in style.css
    let braceDepth = 0;
    for (const ch of styleClean) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
    }
    assert(braceDepth === 0, `assets/style.css has balanced {} braces (depth=${braceDepth})`);

    // Interactive Living Botanical Terrarium: Tap-to-React + 6-Stage Preview & Reset
    const tDoc = createMiniDom('<html lang="vi"><body><div id="today-terrarium"></div></body></html>');
    const terrEl = tDoc.getElementById('today-terrarium');
    EngTerrarium.mount(terrEl, {
      cumulativeDays: 2, // Stage 1: Mầm non
      streak: 2,
      freezes: 0,
      lapsedDays: 0,
      sky: 'day',
      weather: { ok: true, condition: 'clear', tempC: 26, isDay: true },
      skipWeatherFetch: true
    });

    assert(terrEl.getAttribute('data-stage') === '1', 'Terrarium mounts at real Stage 1 (Mầm non) for 2 cumulative study days');
    const sceneEl = terrEl.querySelector('.terrarium-scene');
    const hintEl = terrEl.querySelector('.terrarium-hint');
    const initialHint = hintEl.textContent;
    sceneEl.click();
    assert(
      terrEl.classList.contains('is-tapped') &&
      terrEl.getAttribute('data-react') === 'pulse' &&
      hintEl.textContent.length > 0 &&
      hintEl.textContent !== initialHint,
      `Tapping Terrarium dome triggers .is-tapped + data-react="pulse" and updates botanical cue ("${hintEl.textContent}")`
    );

    const toggleBtn = terrEl.querySelector('.terrarium-stages-toggle');
    const drawerEl = terrEl.querySelector('.terrarium-journey-drawer');
    assert(toggleBtn && drawerEl && drawerEl.hidden === true, 'Terrarium 6-stage drawer starts collapsed');
    toggleBtn.click();
    const previewChips = drawerEl.querySelectorAll('[data-preview-stage]');
    assert(
      drawerEl.hidden === false && toggleBtn.getAttribute('aria-expanded') === 'true' && previewChips.length === 6,
      `Clicking .terrarium-stages-toggle opens 6-stage preview drawer (${previewChips.length} chips)`
    );

    const stage5Chip = drawerEl.querySelector('[data-preview-stage="5"]');
    stage5Chip.click();
    assert(
      terrEl.getAttribute('data-stage') === '5' && terrEl.getAttribute('data-previewing') === '1',
      'Clicking Stage 5 chip previews Stage 5 (Cổ thụ rực rỡ) live inside the dome'
    );

    const resetBtn = terrEl.querySelector('.terrarium-preview-reset');
    assert(!!resetBtn, 'Previewing non-current stage renders .terrarium-preview-reset button');
    resetBtn.click();
    assert(
      terrEl.getAttribute('data-stage') === '1' && !terrEl.hasAttribute('data-previewing'),
      'Clicking .terrarium-preview-reset restores learner real Stage 1 cleanly'
    );
  }

  console.log('\n==================================================');
  console.log(`v9 Test Summary: ${passed} passed, ${failed} failed`);
  console.log('==================================================');
  process.exit(failed > 0 ? 1 : 0);
})().catch(err => {
  console.error('Unhandled v9 test error:', err);
  process.exit(1);
});
