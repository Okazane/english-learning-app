# English Learning App: A1 to B2 180-Day Offline-First Workbook

A **100% Offline-First, Zero-Build Static PWA** 180-day English course (90 base lessons & milestone exams interleaved with 90 dedicated practice/review days). Each day is a four-step workbook (vocabulary, grammar, dialogue, five-part practice) climbing from CEFR A1 to B2 across 6 structured stages, backed by a durable local **IndexedDB database (`Dexie.js`)**, **Mistake Bank Spaced Repetition (SRS)**, and **`.json` Export/Import backup**.

No bundler, build step, or runtime server is required: serve `.` on any static host or Vercel.

## Run Locally

```powershell
cd english-learning-app
npx serve .          # or: python -m http.server 8080
```

Open `http://localhost:3000` (or `:8080`). Opening `index.html` directly from disk also works (Service Worker and PWA installation activate when served over `http(s)`).

## Validation & Security Test Suites

```powershell
node scripts/validate-curriculum.js
node scripts/test-offline-and-security.js
```

## Architecture & Key Files

| File | Role |
| --- | --- |
| `index.html` | Study desk: today's lesson, 180-day roadmap, vocabulary bank, **Mistake Bank SRS (`#mistake-modal`)**, and **Offline Profile & `.json` Backup (`#account-modal`)** |
| `lesson.html` | Four-step daily workbench (`lesson.html?day=1` to `?day=180`) |
| `assets/theme-init.js` | External synchronous `<head>` theme loader (zero inline scripts for strict CSP) |
| `assets/fonts.css` & `assets/fonts/*.woff2` | 39 self-hosted `.woff2` font subsets (`Be Vietnam Pro`, `Inter`, `JetBrains Mono` in Latin, Latin-Ext & Vietnamese) — zero external Google Fonts requests |
| `assets/icons/icon-192.png`, `icon-512.png` | Installable PWA & iOS `apple-touch-icon` PNG icons |
| `assets/vendor/dexie.min.js` | Vendored official `Dexie.js` IndexedDB wrapper |
| `assets/db.js` | `window.EngDB`: `EnglishWorkbookDB` IndexedDB engine, `localStorage` migration & write-through, Mistake Bank SRS, `.json` backup schema validator, strict HTML sanitizer (`sanitizeCurriculumHtml`), and hardened sync engine |
| `assets/app.js` | Study desk, roadmap, vocabulary bank, Mistake Bank SRS drawer & backup controller |
| `assets/lesson.js` | Lesson workbench, practice grading & automatic SRS mistake capture |
| `assets/style.css` | Editorial workbook design system (light & dark themes) |
| `data/curriculum.js` | `window.ENGLISH_CURRICULUM`: `meta`, `stages`, `days` (180 lessons, 2,222 unique words, 6,480 exercises) |
| `sw.js`, `manifest.json`, `vercel.json` | Offline Service Worker (`v7`), PWA manifest, and strict CSP/security headers |

## Local IndexedDB Schema (`EnglishWorkbookDB`)

`assets/db.js` initializes `EnglishWorkbookDB` via Dexie (requesting `navigator.storage.persist()` safely), automatically migrates existing `eng:*` `localStorage` data on first run, and maintains write-through sync across tabs:

| Table | Primary Key & Indexes | Stored Fields |
| --- | --- | --- |
| `profile` | `id` (`'main'`) | `{ id, name, theme, streak: { count, last }, lastDay, syncUrl, migratedAt, updatedAt }` |
| `dayScores` | `day, completed, updatedAt` | `{ day, score, total, pct, completed, updatedAt }` |
| `vocabSrs` | `word, day, cefr, mastered, box, nextReviewAt, updatedAt` | `{ word, day, cefr, mastered, box, nextReviewAt, updatedAt }` |
| `mistakes` | `id, day, cefr, part, resolved, nextReviewAt, updatedAt` | `{ id, day, cefr, part, prompt, userAnswer, answer, hint, options?, wrongCount, box, nextReviewAt, resolved, updatedAt }` |

## Mistake Bank & Spaced Repetition (`#mistake-modal`)

* **Automatic Capture:** Every wrong answer submitted in `lesson.html` Step 4 is automatically saved into `mistakes` (`box = 1`, `resolved = false`, `wrongCount++`).
* **SRS Progression:** Retrying and answering right inside a lesson promotes the question's Leitner SRS box (`box 1 → 2 → 3`). Answering right inside **Sổ tay câu sai** (`#mistake-modal` on `index.html`) using contraction-aware matching (`won't` = `will not`, `I've` = `I have`, etc.) promotes its SRS box, schedules `nextReviewAt`, and marks it **Đã khắc phục (`resolved = true`)**.

## `.json` Backup Export / Import

Open **Học viên** (`#account-modal` — *Hồ sơ & Dữ liệu Offline*) on `index.html`:

* **Xuất file sao lưu (`.json`):** Downloads `english-workbook-backup-YYYY-MM-DD.json` containing all 4 IndexedDB tables and immediately revokes the temporary `ObjectURL`.
* **Nhập file sao lưu (`.json`):** Enforces a `<= 5 MB` size cap, blocks `__proto__`, `constructor`, and `prototype` keys at every nesting level, validates day bounds (`1..180`), score bounds (`0 <= score <= total`), CEFR enums, string lengths, and `syncUrl` format before writing to IndexedDB.
* **Xoá dữ liệu trên máy:** Clears IndexedDB and `localStorage` after user confirmation.

## Security & Offline Hardening

1. **100% Self-Hosted Offline PWA (`sw.js` `english-learning-app-v7`):** Precaches the HTML shell, JS/CSS, Dexie, all 39 `.woff2` font files, icons, and `data/curriculum.js`. Uses **Network-First** (with synchronous `res.clone()`) for HTML navigation and **Stale-While-Revalidate** (with `Response.error()` fallback) for static assets and curriculum data.
2. **Strict Content-Security-Policy (`vercel.json`):** Zero inline scripts (`assets/theme-init.js` handles `<head>` theme setup), enforcing `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://script.google.com https://script.googleusercontent.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`.
3. **Allowlist HTML Sanitizer (`sanitizeCurriculumHtml`):** Strips `<script>`, `<iframe>`, `<object>`, `<svg>`, `style` attributes, `on*` handlers, and `javascript:`/`data:` URLs before any `innerHTML` rendering of curriculum grammar explanations or examples, preserving only allowlisted formatting tags and validated `class` tokens.
4. **Optional Google Sheets Sync Hardening:** Only accepts empty string (offline-only default) or valid HTTPS URLs matching `^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$`. Uses `navigator.sendBeacon` on `visibilitychange` (`hidden`) with `fetch(..., { mode: 'no-cors', keepalive: true })` fallback so tab-close sync is never dropped.

## Course Structure

| Stage | CEFR | Days | Base Days | Name |
| --- | --- | --- | --- | --- |
| 1 | A1 | 1 to 14 | 1 to 7 | Chặng 1 · Nền tảng A1 (A1 Foundation) |
| 2 | A2 | 15 to 30 | 8 to 15 | Chặng 2 · Xây dựng câu A2 (A2 Building Blocks) |
| 3 | A2+ | 31 to 46 | 16 to 23 | Chặng 3 · Cầu nối Trung cấp A2+ (A2+ Bridge) |
| 4 | B1 | 47 to 60 | 24 to 30 | Chặng 4 · Làm chủ B1 (B1 Mastery) |
| 5 | B1+ | 61 to 120 | 31 to 60 | Chặng 5 · Bứt phá Trung cấp B1+ (B1+ Upper-Intermediate) |
| 6 | B2 | 121 to 180 | 61 to 90 | Chặng 6 · Tinh thông Học thuật B2 (B2 Academic Mastery) |
