# English Learning App v4.0: A1 → B2 180-Day Offline-First Workbook

A **100% Offline-First Static PWA** 180-day English course (CEFR A1 → B2 across 6 structured stages), deployed on **Cloudflare Workers Static Assets**. Features **1,142 core illustrated vocabulary words** (711 curated open-license WebP photos + 431 Semantic Concept Cards), **72 core grammar topics**, **5,038 unique exercises** with stable content-hashed IDs, an **anti-avalanche Unified SRS engine**, **offline `MediaRecorder` pronunciation comparison**, **Draft Autosave**, and **Dexie v2 IndexedDB** with backward-compatible **`.json` v1/v2 backup**.

## Quick Start & Commands

Requires **Node.js 24+** (see `.node-version`).

```powershell
cd english-learning-app
npm install

# 1. Rebuild & validate the 180-day curriculum (data/curriculum.js + legacy-id-map.json)
npm run build:curriculum
npm run validate

# 2. Build production content-hashed static bundle into dist/
npm run build

# 3. Run full validation + offline PWA, security, SRS & dist/ integrity test suite (409+ assertions)
npm test

# 4. Run locally with Cloudflare Workers Static Assets runtime (serves dist/ + _headers + 404.html)
npm run dev                  # http://127.0.0.1:8787

# 5. Dry-run & deploy to Cloudflare Workers Static Assets
npm run deploy:dry-run
npx wrangler deploy
```

> **Optional — Refresh Vocabulary Illustrations:**
> `node scripts/fetch-vocab-images.js --concurrency=4` (resumable; sources CC0/PD/CC-BY/CC-BY-SA images from Wikimedia Commons & Openverse — plus optional `PEXELS_API_KEY` — strips EXIF, and compresses to `480×320` WebP via `sharp`).

## Key v4.0 Features

### 1. Clean 180-Day Curriculum & Stable Content IDs
- **90 Odd Learning Days** (72 lessons + 18 milestone exams) paired with **90 Even Practice & Review Hub Days** (`vocab: []`, referencing `reviewVocabIds`).
- **1,142 unique core vocabulary words** on Odd Days (zero synthetic prefixed practice words), each identified by deterministic `vid = v_<sha256_8>`.
- **5,038 unique exercises** (zero duplicate exercises between Odd & paired Even days), each identified by deterministic `qid = q_<sha256_8>`, with 100% Vietnamese MC & Sentence Build explanations and `data/legacy-id-map.json` (3,636 v3 → v4 mappings) for seamless Mistake Bank migration.

### 2. Illustrated Core Vocabulary (Dual Coding, 100% Offline)
- **711 curated `480×320` WebP photos** (91.7% photo coverage across Stages 1–4 A1–B1, zero EXIF metadata, ~13.9 MB total) + **431 Semantic Concept Cards** (CSP-safe inline SVG + collocation cues for abstract B1+/B2 concepts).
- **Zero runtime hotlinking:** Every WebP is content-hashed into `dist/assets/vocab-img/<vid>.<hash>.webp`, served from Cloudflare Static Assets, cached lazily in persistent **`ela-media-v1`**, prefetched automatically for the current day + next 3 days (plus per-stage *"Tải trước ảnh Chặng X"*), and gracefully falls back to a Semantic Concept Card if offline and uncached.

### 3. Anti-Avalanche Learning Loop (~25–30 min/day)
- **4-Tab Notion + Brilliant Editorial UI (`WCAG 2.2 AA+` Warm Ivory Light & Evening Library Dark, self-hosted `Lora` Serif + `Be Vietnam Pro` + `JetBrains Mono`):** `#/today` (2-column Magazine Cover Hero with SVG Circular Progress Ring & Featured Vocab Illustration Spotlight, compact SRS strip, Stage Progress & Stage Skip Challenge), `#/roadmap` (6 Book-Chapter Stage Accordions with 2-page spread Unit Pairs, debounced search, 72-topic Grammar Dictionary), `#/review` (Unified SRS Queue, paginated 1,142 Core Vocab Bank, Custom Drill), `#/profile` (12-week Heatmap, 5 exercise-type accuracy, Bookmarks/Notes, Preferences & Backup).
- **Focused Lesson Workbench (`lesson.html`):** Bottom bar hidden on mobile; Sticky 4-step Stepper; Slide-over Grammar Cheat Sheet (auto-disabled in Exam Mode); **Quick Concept Check** from `commonMistake`; **Dictation Cloze** + **Shadowing/Roleplay** + offline **`MediaRecorder` Record & Compare**; **Guided Practice** (first-attempt scoring, hidden `H` hints, contraction-aware Word-level Diff, 500ms **Draft Autosave**) & **Exam Mode** (Question Palette, Flagging, optional Timer, Stage Skip `>= 80%`).
- **Unified Anti-Avalanche SRS:** Local-date (`YYYY-MM-DD`) scheduling, 4 ratings (`Quên / Khó / Tốt / Dễ`), ±10% fuzz, hard cap **`<= 40 cards / <= 10 min p95`** (15 cards for Odd-day warmup), automatic Catch-up mode after breaks, and humane Streak + Streak Freeze shields.

### 4. Cloudflare Workers Static Assets & Atomic Offline PWA
- **Content-Hashed Split Data:** `scripts/build-dist.js` splits the curriculum into `dist/data/index.<hash>.json`, `search-vocab.<hash>.json`, `grammar.<hash>.json`, `legacy-id-map.<hash>.json`, and 180 daily chunks (`dist/data/days/001..180.<hash>.json`, 8–19 KB each), plus hashed JS/CSS (`~966` total files in `dist/`, < 5% of Cloudflare's 20,000 Free limit).
- **Two-Tier Service Worker (`dist/sw.js`):**
  1. **`ela-core-<BUILD_ID>`:** Fail-fast `install` (`cache: 'reload'`) precaching all ~251 core files (HTML, hashed JS/CSS, 51 self-hosted `.woff2` fonts including `Lora` serif, index & all 180 day JSON chunks). Updates hold in `waiting` state and display an in-app update banner (`SKIP_WAITING`) instead of interrupting active lessons.
  2. **`ela-media-v1`:** Persistent Cache-First storage for content-hashed vocab WebPs surviving app code deploys.
- **Strict Security Headers (`dist/_headers`):** Explicit `! Cache-Control` overrides on `/assets/*`, `/data/*`, and `/sw.js` (zero duplicate header concatenation); strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'` with **zero `'unsafe-inline'`** and zero inline `style=`/`on*=` attributes); `X-Content-Type-Options: nosniff`; `Referrer-Policy: strict-origin-when-cross-origin`; `Cross-Origin-Opener-Policy: same-origin`; `Permissions-Policy: ..., microphone=(self)` (requested only on click).
- **Clean Routing (`wrangler.jsonc`):** `html_handling: "auto-trailing-slash"`, `not_found_handling: "404-page"` (`404.html` served with HTTP 404).

## Architecture & Key Files

| File / Directory | Role |
| --- | --- |
| `wrangler.jsonc`, `.node-version` | Cloudflare Workers Static Assets config (`./dist`, `404-page`, `auto-trailing-slash`) & pinned Node 24 |
| `scripts/build-dist.js` | Builds content-hashed `dist/`, splits 180 daily JSON chunks, hashes WebP media, generates `dist/sw.js`, `dist/_headers`, `dist/.assetsignore` |
| `scripts/build-curriculum.js`, `scripts/generate-practice-days.js`, `scripts/validate-curriculum.js` | Curriculum compiler, deduplicated Even-day generator, deterministic `vid`/`qid` + legacy map emitter, and Content Lint |
| `scripts/fetch-vocab-images.js` | Resumable build-time Wikimedia/Openverse/(optional Pexels) image pipeline + `sharp` `480×320` WebP optimizer |
| `scripts/test-offline-and-security.js` | Automated v4 test suite (HTML sanitizer, strict CSP, `dist/` 180-day round-trip parity, `_headers` & `sw.js`, Dexie v2 / Backup v1+v2 / 60-day SRS simulation, WebP manifest integrity) |
| `index.html`, `lesson.html`, `404.html` | 4-tab Study Portal, focused 4-step Lesson Workbench, and custom 404 page |
| `assets/theme-init.js` | Synchronous `<head>` theme & font-size initializer (zero inline script) |
| `assets/data-loader.js` | `window.EngData`: async hashed chunk loader (`getIndex`, `getDay`, `getVocabIndex`, `getGrammarIndex`, `getLegacyIdMap`, `prefetchDayMedia`, `prefetchStageMedia`) |
| `assets/db.js` | `window.EngDB`: Dexie v2 IndexedDB engine (`8` tables), anti-avalanche SRS, `wordDiff`, `sanitizeCurriculumHtml`, Backup v1/v2 validator & multi-tab `versionchange` safety |
| `assets/audio.js`, `assets/recorder.js` | Offline-first `speechSynthesis` (`localService` priority) & client-only `MediaRecorder` wrapper |
| `assets/vocab-concepts.js` | `window.EngVocabVisual`: lazy WebP card renderer with attribution popover, CSP-safe SVG Concept Card & capturing `error` offline fallback |
| `assets/app.js`, `assets/lesson.js`, `assets/style.css` | 4-tab Study Portal controller, Dual Guided/Exam Lesson Workbench, and Warm Academic Studio WCAG AA+ CSS |
| `data/curriculum.js`, `data/legacy-id-map.json`, `data/vocab-images-manifest.json`, `media/vocab/*.webp` | Compiled curriculum, v3→v4 migration map, and curated vocabulary media |

## Local IndexedDB Schema (`EnglishWorkbookDB` v2)

Only 4 lightweight instant-paint keys (`theme`, `name`, `lastDay`, `fontSize`) mirror to `localStorage`; all learning data lives durably in IndexedDB (Dexie 4.4.7):

| Table | Primary Key & Indexes | Purpose |
| --- | --- | --- |
| `profile` | `id` (`'main'`) | Learner name, theme, streak & freeze shields, `lastDay`, `skippedStages`, optional `syncUrl` |
| `dayScores` | `day, completed, updatedAt` | Best score, completion state & timestamp per day (`1..180`) |
| `vocabSrs` | `word, vid, day, cefr, mastered, box, dueDate, nextReviewAt, updatedAt` | Local-date SRS state, interval, lapses & priority for core vocabulary |
| `mistakes` | `id, qid, day, cefr, part, resolved, box, dueDate, nextReviewAt, updatedAt` | First-attempt captured mistakes & SRS progression |
| `drafts` | `day, contentVersion, updatedAt` | 500ms debounced practice answers, first-attempt records, flags & mode |
| `studyLogs` | `date` (`YYYY-MM-DD`) | Active minutes, sessions, reviewed cards & per-part accuracy (`mc/fill/build/trans/review`) |
| `settings` | `key` | `fontSize`, `dailyGoalMinutes`, `ttsRate`, `ttsAccent`, `showVocabImages`, `flashcardVisualClue`, `lastBackupPromptDate` |
| `annotations` | `id, kind, refId, bookmarked, updatedAt` | Personal bookmarks & notes (`<= 2,000` chars) on days and vocabulary |

## Course Structure

| Stage | CEFR | Days | Core Vocab | Name |
| --- | --- | --- | --- | --- |
| 1 | A1 | 1–14 | 100 | Chặng 1 · Nền tảng A1 (A1 Foundation) |
| 2 | A2 | 15–30 | 110 | Chặng 2 · Xây dựng câu A2 (A2 Building Blocks) |
| 3 | A2+ | 31–46 | 112 | Chặng 3 · Cầu nối Trung cấp A2+ (A2+ Bridge) |
| 4 | B1 | 47–60 | 100 | Chặng 4 · Làm chủ B1 (B1 Mastery) |
| 5 | B1+ | 61–120 | 360 | Chặng 5 · Bứt phá Trung cấp B1+ (B1+ Upper-Intermediate) |
| 6 | B2 | 121–180 | 360 | Chặng 6 · Tinh thông Học thuật B2 (B2 Academic Mastery) |
