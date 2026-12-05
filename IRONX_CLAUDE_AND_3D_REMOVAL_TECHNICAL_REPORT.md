# IRONX – Claude AI & Home 3D Removal + Technical Analysis

Date: 2026-12-05 · Base commit: `6dbd4ec` (main) · Changes are uncommitted in the working tree so you can review them with `git diff` / `git status` before committing.

---

## 1. Summary

| Item | Result |
|---|---|
| Claude AI Personal Fitness Coach (`api/ai/*`, Cardio card, `/api/ai-coach/*`) | **Removed** – it was still present and live (commits `aaba6ce`, `6dbd4ec`) |
| Claude parts of the older, already-disabled Coach (`api/coach`) | **Removed** (Claude adapter, Claude Agent SDK, setup-token flow). Codex + fixture providers kept as-is |
| Home page 3D muscle/anatomy design | **Removed** (Three.js canvas, 2D anatomy fallback, front/back viewer, `three` dependency) |
| Muscle Training Balance card (2D, same component) | **Kept** on the Home page |
| Frontend build | Pass |
| Frontend tests (Vitest) | 476/476 pass (baseline 483/483; 7 removed tests belonged to deleted code) |
| Backend tests (node:test) | 175/175 pass (baseline 181/181; 6 removed tests belonged to `ai_fitness_coach.test.js`) |
| Backend startup + endpoint smoke test | Pass |
| Home + Cardio rendered in a real browser (mobile 390px, desktop 1366px) | Pass – no 3D canvas, no Claude coach, no horizontal overflow, no JS errors |
| Database data | **Not touched.** No collections, documents or schemas were changed |

---

## 2. Files modified or removed

### Removed (15)
| File | Why |
|---|---|
| `api/ai/claudeService.js`, `coachController.js`, `contextBuilder.js`, `routes.js`, `storage.js`, `tools.js` | Claude AI Personal Fitness Coach backend (Anthropic SDK calls, tool loop, `/api/ai-coach/*`) |
| `api/test/ai_fitness_coach.test.js` | Tests for the above |
| `frontend/src/components/IronxAiCoachDashboard.jsx` + `.test.jsx` | Claude coach UI card in Cardio |
| `frontend/src/lib/aiCoachClient.js` | Frontend client for `/api/ai-coach/*` |
| `api/coach/adapters/claude.js`, `frontend/api/_lib/coach/adapters/claude.js` | Claude Agent SDK adapter of the old Coach |
| `Claude-setup-instructions.md` | Claude-only setup guide |
| `frontend/src/components/Anatomy3DCanvas.jsx` | Three.js mannequin renderer (only user of `three`) |
| `frontend/src/components/MuscleAnatomyFallback.jsx` | 2D anatomy fallback for the 3D viewer (only other user was the Claude coach card) |

### Modified (25)
| File | Change |
|---|---|
| `api/server.js` | Removed `aiCoachRoutes` / `getClaudeConfig` imports, the `claude` block in `GET /api/health`, the AI-coach route spread, and `/api/ai-coach/health` from the health-check bypass list |
| `frontend/src/views/Cardio.jsx` | Removed `IronxAiCoachDashboard` import and render. AI Camera Coach, 30-Day Fat-Loss Coach and GPS sections unchanged |
| `frontend/src/components/HomeMuscleDashboard.jsx` | Reduced from 651 to 125 lines: only the Muscle Training Balance card remains (7-day stats for today). 3D stage, date switcher, front/back toggle, muscle chips and inspector removed |
| `frontend/src/components/HomeMuscleDashboard.test.jsx`, `frontend/src/views/Home.test.jsx` | Updated to assert the balance card is present and the 3D viewer is absent |
| `api/coach/config.js`, `oauth.js`, `routes.js`, `adapters/index.js` (and the identical copies in `frontend/api/_lib/coach/`) | Removed `claude` provider row, Claude env injection, `setSetupToken`, `POST /api/admin/coach/auth/setup-token`, `replace-required` state. Default provider is now `codex`. Any stored `provider: 'claude'` config is reset automatically by the existing retired-provider logic in `load()` |
| `api/test/config.test.js` | Claude-specific tests replaced with provider-neutral job-env test and a migration test (stored Claude config resets and drops its credential) |
| `package.json` | Removed `@anthropic-ai/claude-agent-sdk`, `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk` (MCP SDK was only a peer dependency of the Claude Agent SDK) |
| `frontend/package.json` | Removed `@anthropic-ai/claude-agent-sdk` and `three` |
| `package-lock.json`, `frontend/package-lock.json` | Regenerated with `npm install --package-lock-only`. Only the removed packages and their transitive deps dropped out (92 entries in root). `frontend/package-lock.json` was already out of sync (it lacked `three` and `@mediapipe/tasks-vision`); it now matches its package.json |
| `render.yaml` | Removed `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` env vars |
| `.env.example` | Removed both duplicated "Claude AI Personal Fitness Coach" blocks and Claude instructions in the Coach section |
| `api/Dockerfile` | Removed the Claude Agent SDK import check; Codex check kept |
| `.github/workflows/test.yml`, `NOTICE.md`, `docs/AI_COACH.md`, `docs/SELF_HOSTING.md` | Claude references updated to the remaining Codex provider |

**Action for you on Render:** delete the `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` values from the ironx-backend service's environment settings (removing them from `render.yaml` doesn't delete values already stored in the dashboard). Your local `.env` contains no Anthropic key, only two comment lines about the old Coach (left untouched).

---

## 3. Claude integration cleanup – confirmation

`git grep -i "anthropic|claude"` over code and config now returns only:
- `.gitignore` (`.claude/`, `CLAUDE.md` – editor folders, harmless)
- `api/test/config.test.js` – the migration test that proves an old Claude config is reset
- `docs/AI_COACH.md` – one line noting the adapter was retired
- Historical reports and generator scripts (`IRONX_*.md`, `*.pdf`, `ai-enablement/*`, `CHANGELOG.md`, `scripts/generate_*_report.cjs`). These are records of past work and were left as-is.

Live checks against the running backend: `/api/ai-coach/status`, `/api/ai-coach/health`, `POST /api/ai-coach/chat` → **404**. `/api/health` no longer reports a `claude` field. No `@anthropic-ai/*` package is installed after `npm ci`.

## 4. Home 3D design removal – confirmation

- No `three` import anywhere; no `three` chunk in the build output; `Anatomy3DCanvas` / `MuscleAnatomyFallback` are not referenced.
- In the browser test, `/home` had **0 `<canvas>` elements** and no `.ironx-3d-muscle-dashboard` on mobile and desktop.
- Kept on Home: hero workout card, Muscle Training Balance, Target Today, Bio-Metrics/Calories, Quick Actions, Meal Tracker, Weekly Activity, Your Progress chart, This Week Plan.
- The decorative dotted circles that the 3D commit removed were not re-added (they weren't part of the request).
- `frontend/src/lib/homeMuscleDashboard.js` was kept: it's pure data logic and `computeMuscleBalanceSummary` still powers the balance card. `computeHomeMuscleDashboard()` / `resolveScheduledDayWorkout()` in that file are now unused by the UI (see §17).

---

## 5. Build and test results (actually run)

All runs were done in a clean Linux checkout (`npm ci`) because the `node_modules` in your folder contains Windows-only native binaries.

| Check | Command | Result |
|---|---|---|
| Baseline build (before changes) | `npm run build` | ✓ built |
| Baseline frontend tests | `vitest run` | 53 files, 483 tests passed |
| Baseline backend tests | `node --test api/test/*.test.js` | 181 passed |
| Build after changes | `npm run build` | ✓ built (chunk-size warnings only, pre-existing) |
| Frontend tests after | `vitest run` | 52 files, **476 passed, 0 failed** |
| Backend tests after | `node --test api/test/*.test.js` | **175 passed, 0 failed** |
| Backend startup | `node api/server.js` (file storage, no Mongo) | Started; `/api/health` 200, `/api/config` 200, `/api/me` 401 unauthenticated (expected), `/api/nutrition/goals` 401 (expected) |
| Module import check | dynamic import of `api/coach/*`, `api/index.js`, `api/[...path].js` | OK |
| Browser render (demo build) | Playwright, 390×844 and 1366×900 | Home + Cardio render, no page errors, no horizontal scroll, GPS section present on Cardio |

**Not run:** Google sign-in against real Google, MongoDB Atlas connectivity (no credentials used, and production data was deliberately not touched), real GPS on a device, iOS/Android Capacitor builds, Docker image build. Authentication code was not modified; its unit tests (`google_auth.test.js`) pass.

---

## 6. Project architecture

```
Browser / PWA / Capacitor app (React 19 + Vite 8, Zustand)
   │  fetch /api/*  (cookie `gymsid` or Bearer token)
   ▼
Node 22 HTTP server – api/server.js (no framework, one routes map)
   ├─ auth: Google OAuth (api/auth/google.js) + passkeys (@simplewebauthn/server)
   ├─ per-user app state: JSON files in DATA_DIR  ⇄  MongoDB `states`
   ├─ users/credentials/invites: db.json in memory  ⇄  MongoDB
   ├─ nutrition engine: api/nutrition/* (node:sqlite locally, MongoDB when MONGODB_URI)
   ├─ web push (web-push, VAPID in data/vapid.json)
   └─ Coach (api/coach) – present but not mounted ("disabled & removed")
```

Deployment targets present in the repo: **Render** (`render.yaml`: backend web service + static frontend), **Vercel** (`vercel.json`, serverless wrappers in `api/*.js` and `frontend/api/*`), **Docker** (`docker-compose.yml`, `api/Dockerfile`, `web/Dockerfile` with nginx), **GitHub Pages** demo (`.github/workflows/pages.yml`, `VITE_DEMO=1`), **Capacitor** iOS/Android (`frontend/ios`, `frontend/android`).

## 7. Frontend stack
React 19, React Router 7 (BrowserRouter; HashRouter in the demo build), Zustand 5 (`store/useStore.js` app state, `useUI.js` UI state), Vite 8 (rolldown), Vitest 4, jsPDF + autotable (PDF reports), `@mediapipe/tasks-vision` (on-device pose/rep counting, model self-hosted in `public/mediapipe`), Capacitor 7 (filesystem, notifications, share), custom i18n (`lib/i18n.js`, 11 locale files), custom CSS (`index.css`, liquid-glass/monochrome themes).

## 8. Backend stack
Node 22 ESM, plain `node:http`, `@simplewebauthn/server` (passkeys), `mongodb` 7 driver, `node:sqlite` (nutrition DB `data/nutrition.db`), `web-push`, `pdf-parse` + `tesseract.js` (diet-plan PDF/OCR import in `api/nutrition/pdf_importer.js`), `@openai/codex` (old Coach only).

## 9. Database architecture
- **MongoDB Atlas** (when `MONGODB_URI` set, DB `opengym`): `users`, `credentials`, `invites`, `states` (whole per-user app state blob), `user_settings`, `workout_templates`, `user_templates`, plus nutrition collections managed in `api/nutrition/db.js` (food/water/cardio/strength logs, targets, plans, weight logs, AI workout sessions, fat-loss program).
- **Local fallback:** `DATA_DIR/db.json` (users/credentials/invites), `DATA_DIR/state-<uid>.json` (per-user state), `data/nutrition.db` (SQLite), `data/secret`, `data/vapid.json`.
- At boot the server loads **all** users/credentials/invites from Mongo into memory (`api/server.js` ~L163) and writes back with bulk upserts.

## 10. Authentication flow
1. `GET /api/auth/google` → signed `state` (`signOAuthState`) → Google consent.
2. `GET /api/auth/google/callback` → `exchangeCodeForTokens` → `verifyGoogleIdToken` → find user by `googleSub`, else link by email, else create user + default settings + empty state in Mongo.
3. Server issues HMAC-signed session `uid:exp:sessionVersion` as cookie `gymsid` (HttpOnly; `SameSite=None; Secure; Partitioned` on HTTPS) and also accepts it as `Authorization: Bearer`.
4. `readSession()` verifies HMAC, expiry, disabled flag and session version (`POST /api/logout/all` bumps the version).
5. Passkey register/login routes (`/api/register/*`, `/api/login/*`) still exist alongside Google.
6. `POST /api/auth/import-guest` merges guest (local) state after sign-in.

## 11. API routes (backend `api/server.js` + `api/nutrition/routes.js`)
- Health/info: `GET /`, `/api/health`, `/api/health/db`, `/api/config`, `/.well-known/ard.json`
- Auth/session: `/api/auth/google`, `/api/auth/google/callback`, `/api/register/options|verify`, `/api/login/options|verify`, `/api/logout`, `/api/logout/all`, `/api/me`, `/api/auth/import-guest`
- Profile & settings: `GET|PUT|POST /api/profile`, `GET|PUT /api/settings`, `POST /api/user/reset`
- Workout data: `GET|PUT /api/data` (full state sync), `GET|PUT|DELETE /api/workout/active`, `POST /api/workout/reset`, `GET /api/muscle-history`, `GET|PUT /api/templates`, `GET|PUT|POST /api/schedule`
- Cardio/AI camera: `POST /api/activity`, `POST /api/ai-workouts/save|delete`, `GET /api/ai-workouts/history`, `GET|POST /api/fat-loss/program`, `POST /api/fat-loss/reset`
- Push: `/api/push/public-key|subscribe|unsubscribe|test|rest-timer|rest-timer/cancel`
- Admin: `/api/admin/users|user|user/disable|invites|invites/new|invites/revoke`
- Nutrition & health logs (~70 routes under `/api/nutrition/*`): food search/log, water, cardio history/save/delete, strength, health log & settings, targets/goals/canonical goal, weight logs, meal plans, recipes, templates, PDF diet-plan import, weekly review, notifications.

## 12. Main frontend pages
`views/`: Home, Workout, Plan, WeeklyPlanner, DayPlanner, RoutineEdit, Library, ExerciseLibrary, Cardio, Nutrition (+ NutritionModals, DietPlanModals, AdaptiveNutritionComponents), History, Stats, Settings, ProfileSetup, Login, AuthCallback, Admin. Shell, routing and swipe navigation live in `App.jsx` + `lib/mainTabs.js`; header in `components/AppHeader.jsx`, nav in `TabBar.jsx` / `Sidebar.jsx`.

## 13. User data flow
UI → Zustand store (`useStore.js`) → debounced `PUT /api/data` (whole state) with an offline queue (`lib/offlineQueue.js`) → server writes `state-<uid>.json` and upserts Mongo `states`. Nutrition/health logs go through dedicated `/api/nutrition/*` endpoints straight to SQLite/Mongo. Active workout is persisted separately (`/api/workout/active`) so a refresh doesn't lose it.

## 14. Workout tracking
Templates + weekly/rotation schedule (`lib/workoutSchedule.js`, `customPlanner.js`) decide today's session → `Workout.jsx` runs sets with rest timer (`RestTimer.jsx`, push rest-timer notifications, wake lock) → completed workout appended to `S.workouts` → progression/1RM/overload/PR logic in `lib/progression*.js`, `onerm.js`, `overload.js` → History/Stats/Home read from `S.workouts`.

## 15. Cardio & GPS
`components/CardioTracker.jsx` uses `navigator.geolocation.watchPosition` only while a session is active; each point is checked by `lib/cardioEngine.js` (`assessGpsPoint`: rejects accuracy > 30 m and impossible speeds per activity), distance by haversine, route split into segments on pauses. Active sessions persist to `localStorage` for refresh recovery. Finished sessions save via `/api/nutrition/cardio/save` with route, MET-based calories and `distance_method: 'gps_haversine'`. Manual cardio uses `CardioModal.jsx`. AI camera workouts (`AiCameraWorkout.jsx`, `lib/poseEngine.js`) run MediaPipe on-device.

## 16. Dependencies (root `package.json`, used by backend)
`@simplewebauthn/server` passkeys · `mongodb` Atlas · `web-push` push · `pdf-parse`, `tesseract.js` diet-plan import · `@openai/codex` old Coach (disabled) · `zod` (**now unused** in backend – see §17). Frontend: react/react-dom/react-router-dom, zustand, jspdf(+autotable), @mediapipe/tasks-vision, @capacitor/*, plus `mongodb`, `@simplewebauthn/server`, `web-push`, `zod` which exist only for the Vercel copy in `frontend/api/_lib`.

---

## 17. Current bugs and potential problems

| # | Issue | Evidence |
|---|---|---|
| B1 | **Vercel API copy is broken** – importing `frontend/api/index.js` fails: `Cannot find module frontend/api/_lib/nutrition/knowledge.js` | `frontend/api/_lib/nutrition/routes.js` L78 imports `./knowledge.js`, which doesn't exist in `frontend/api/_lib/nutrition/`. Pre-existing (not caused by these changes) |
| B2 | **Two drifted backend copies** | `api/server.js` (2593 lines) ≠ `frontend/api/_lib/server.js` (2546); `nutrition/db.js` and `nutrition/routes.js` also differ. Fixes land in one copy only |
| B3 | Stale HealthKit endpoints after HealthKit removal | `frontend/api/healthkit/*.js` still route to `/api/healthkit/*`, which no longer exists in the server; `frontend/ios/App/App/HealthKitBridge.swift` still present |
| B4 | Render data dir is ephemeral | `render.yaml` sets `DATA_DIR=/tmp/opengym-data`; without Mongo, all users/state vanish on restart. With Mongo it depends on the boot sync |
| B5 | Old Coach frontend still calls unmounted routes | `frontend/src/lib/coach-api.js` calls `/api/coach/*`, which returns 404 (backend routes are not mounted). Harmless while `/api/config` has no `coach` key, but it's dead code |
| B6 | `frontend/package-lock.json` was out of sync with `frontend/package.json` (now regenerated) | It lacked `three` and `@mediapipe/tasks-vision` before this change |

## 18. Security vulnerabilities & configuration risks

| # | Severity | Issue | Evidence / fix |
|---|---|---|---|
| S1 | **High** | **CORS reflects any Origin with credentials** | `handleRequest` sets `Access-Control-Allow-Origin` to the request's `Origin` and `Allow-Credentials: true`, combined with `SameSite=None` cookies. Any website can make authenticated requests and read responses (e.g. `GET /api/data`, `/api/profile`) for a signed-in user. Fix: allow-list `FRONTEND_ORIGIN`/`ORIGIN` only |
| S2 | **High** | **Hard-coded fallback session secret** | `api/server.js` L141: `SECRET = env.SECRET || secret file || 'opengym-default-secret-key-prod'`. On Vercel (tmp dir, no file) without `SECRET`, anyone can forge session cookies. Fix: refuse to start without a secret in production |
| S3 | Medium | Bearer token = session token | `readSession` accepts the cookie value as `Authorization: Bearer`. If tokens are ever stored in `localStorage` they become XSS-stealable for 30+ days |
| S4 | Medium | `data/nutrition.db` (9.9 MB) is committed | `git ls-files data` shows it. Check it contains no user logs before the repo is public |
| S5 | Medium | Real `.env`, `data/secret`, `data/vapid.json` exist in the project folder | They're git-ignored (verified with `git check-ignore`) and `.dockerignore` excludes `data`, but they still leave with the folder if it's zipped or shared. Note `api/Dockerfile` has `COPY data/ ./data/`, which therefore copies nothing useful |
| S6 | Low | Health endpoint discloses user count and DB error text | `GET /api/health` returns `users` and `details.error` unauthenticated |
| S7 | Low | Hard-coded default frontend origin | `FRONTEND_ORIGIN` falls back to `https://opengym-frontend-229c.onrender.com` (L66) |

## 19. Performance & loading
- Large chunks: `exercise-db` 862 kB, `Nutrition` 659 kB, locale chunks up to 1.58 MB (`hi`) – build warnings each run.
- Removing the 3D viewer drops Three.js from the bundle entirely and no WebGL context is created on Home.
- Whole-state `PUT /api/data` sync grows with workout history; consider per-collection writes.
- Server loads every user from Mongo into memory at boot (`api/server.js` ~L163) – fine now, won't scale.
- Repo/project weight: `.git` 86 MB, `openGym_AI_Strategy.pdf` 20 MB, three 1.1–1.4 MB CSVs and ~25 report PDFs in the root.

## 20. Mobile & PWA
- `public/manifest.json` + `public/sw.js` (v5.0: network-first HTML, cache-first hashed assets, never caches `/api/*` or MediaPipe binaries, handles push). Registered in `main.jsx` only on secure origins and not in Capacitor builds.
- Verified in this run: no horizontal overflow at 390 px on Home and Cardio; bottom tab bar and desktop sidebar render.
- Browser geolocation generally pauses when a mobile screen locks or the PWA is backgrounded; long GPS sessions are more reliable in the Capacitor app. Not tested on a device in this run.

## 21. Unused files, dependencies, duplicate code
- `zod` in root `package.json` – no backend import left.
- `computeHomeMuscleDashboard`, `resolveScheduledDayWorkout`, `DASHBOARD_MUSCLE_MAP` in `frontend/src/lib/homeMuscleDashboard.js` – only used by the lib's own test now.
- Entire `api/coach/` + `frontend/api/_lib/coach/` + `frontend/src/lib/coach*.js` – not mounted (kept per your choice).
- `frontend/api/_lib/*` duplicates `api/*` (B2). `frontend/package.json` carries backend deps (`mongodb`, `@simplewebauthn/server`, `web-push`, `zod`) for it.
- HealthKit leftovers (B3). `scratch/`, root-level report PDFs and generator scripts in `scripts/generate_*_report.cjs`.

## 22. Recommendations
1. Fix S1 (CORS allow-list) and S2 (no fallback secret) first – both are small changes with high impact.
2. Pick one deployment for the API (Render **or** Vercel) and delete the other copy, or generate `frontend/api/_lib` from `api/` in a build step. This also fixes B1/B2.
3. Remove HealthKit leftovers and, if the old Coach isn't coming back, the `coach` modules and `@openai/codex` (large dependency).
4. Move report PDFs/CSVs out of the repo root (e.g. `docs/reports/`, or releases).
5. Split the locale and Nutrition chunks further; lazy-load locales on language change.
6. Add a CI job that imports every serverless entry point, which would have caught B1.

---

## 23. Files inspected
Full tree walked (excluding `node_modules`, `.git`, binary assets). Execution flow traced through: `api/server.js`, `api/auth/google.js`, `api/db/mongo.js`, `api/nutrition/{routes,db}.js` (route map and storage), `api/ai/*` (all six), `api/coach/{config,oauth,routes,jobs}.js`, `api/coach/adapters/*`, `api/Dockerfile`, `api/test/config.test.js`, `frontend/api/_lib/*` (diffed against `api/`), `frontend/api/*` wrappers, `frontend/src/App.jsx`, `main.jsx`, `views/Home.jsx`, `views/Cardio.jsx`, `components/HomeMuscleDashboard.jsx`, `Anatomy3DCanvas.jsx`, `MuscleAnatomyFallback.jsx`, `IronxAiCoachDashboard.jsx`, `CardioTracker.jsx`, `lib/homeMuscleDashboard.js`, `cardioEngine.js`, `coach-api.js`, `aiCoachClient.js`, `mainTabs.js`, `demo.js`, `public/sw.js`, `vite.config.js`, `package.json` ×2, lockfiles, `render.yaml`, `vercel.json` ×2, `.env.example`, `.env` (key names only – no values were read out), `.gitignore`, `.github/workflows/test.yml`, `NOTICE.md`, `docs/AI_COACH.md`, `docs/SELF_HOSTING.md`, and git history for the commits that added the 3D dashboard and Claude coach. Other views/components/libs were covered by searches and the full test suites rather than line-by-line reading.
