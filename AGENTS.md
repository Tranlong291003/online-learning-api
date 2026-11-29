# AGENTS.md

Guidelines for AI coding agents working in `online-learning-api`.

## Project Overview

Express 5 REST API for an Online Learning Platform. Supports two runtimes:
- **Production / Edge:** Cloudflare Workers + D1 (`src/worker.mjs`, `wrangler.jsonc`, `cloudflare/d1-schema.sql`).
- **Local Development:** Node.js (`>=22`) + PostgreSQL (`src/index.js`, `database_postgres.sql`).

## Essential Commands

```bash
npm start            # Run Express server (Node.js)
npm run dev          # Run with nodemon
npm test             # Run unit & route contract tests (node --test test/api/*.test.js)
npm run cf:dev       # Run local Cloudflare Worker + local D1 via Wrangler
npm run cf:deploy    # Deploy Worker to Cloudflare
```

## Architecture & Directory Layout

- `src/app.js` — Express app setup, CORS, static `/uploads`, Swagger (`/api-docs`), and router mounting.
- `src/index.js` — Node.js HTTP entrypoint.
- `src/worker.mjs` — Cloudflare Worker entrypoint; forwards `env` bindings to `process.env` and registers D1 binding.
- `src/config/` — Configuration modules:
  - `db.config.js` — Dual PostgreSQL (`pg`) / Cloudflare D1 query adapter (`pool.query`). Handles D1 parameter normalization (`undefined` -> `null`, booleans -> `0/1`, ISO dates) and row normalization.
  - `ai.config.js` — Centralized AI client (`getAiClient`, `askAi`) using the `openai` SDK with `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` (configured for DeepSeek API: `https://api.deepseek.com/v1`, `deepseek-flash`).
  - `auth.config.js` — JWT, bcrypt, and lockout settings.
- `src/routes/` — Express routers mounted under `/api/*`.
- `src/controllers/` — Feature-grouped controllers (`auth/`, `courses/`, `lessons/`, `quizzes/`, `questions/`, `quizResults/`, `enrollments/`, `bookmarks/`, `reviews/`, `notifications/`, `users/`, etc.).
- `src/middleware/` — `auth.middleware.js` (JWT verification + active user check), `authorize.middleware.js` (RBAC), `actor.js` (`resolveActorUid`), `devKey.middleware.js` (non-prod bypass).
- `src/services/` — Shared business logic (`tokenService.js`, `passwordService.js`, `fileStorage.js`, `notificationService.js`, `youtube.js`).
- `src/utils/` — `access.js` (ownership/permission helpers), `parseId.js`, `errorResponse.js`, `dbErrors.js`, `constants.js`.
- `test/api/` — Automated test suite using `node:test` and `test/helpers/apiTestUtils.js` (mocked DB pool & external SDKs).

## Coding & Runtime Conventions

1. **Cloudflare Worker Compatibility:** All request-handling code in `src/` must run in both Node.js and Cloudflare Workers (`nodejs_compat`). Do not use `worker_threads`, local disk writes in request paths (use `src/services/fileStorage.js`), or Node-only native addons.
2. **Database Queries:** Always use parameterized queries (`$1`, `$2`, ...) via `pool.query(...)` from `src/config/db.config.js` so the D1 SQL translator works seamlessly. Validate route/body integer IDs with `src/utils/parseId.js`.
3. **Auth & Access Control:**
   - Never trust `uid` or `role` from `req.body` for authorization; use `resolveActorUid(req, res, req.body.uid)` and `req.user.role` (fetched from DB by `authMiddleware`).
   - Enforce resource ownership via `src/utils/access.js` (e.g., `canManageQuiz`, `canManageQuestion`).
4. **AI Endpoints:**
   - Always go through `src/config/ai.config.js` (`askAi`, `isAiConfigured`, `notConfiguredMessage`). Never hardcode API keys or model names in controllers.
   - AI features are optional/secondary: return `503` with `notConfiguredMessage()` if unconfigured on generation endpoints (`createQuestionFromAi`), and fall back gracefully on auxiliary features (`getQuizResultById`).
   - Always pass `stream: false` when calling `chat.completions.create`.
5. **Language & Error Handling:** Keep API error messages and existing comments in Vietnamese to match the rest of the codebase. Use `sendServerError` from `src/utils/errorResponse.js` for unexpected 500 errors.

## Testing & Verification

- Run `npm test` after any code change. Tests mock PostgreSQL and `openai` via `test/helpers/apiTestUtils.js` and bind an ephemeral `127.0.0.1` port.
- Add or update regression tests in `test/api/` when fixing bugs or changing route behavior.

## Security & Secrets

- Never commit `.env`, `.dev.vars`, or `src/firebaseServiceAccountKey.json`.
- For Cloudflare Workers, manage secrets via `npx wrangler secret put <KEY>` (`JWT_SECRET`, `AI_API_KEY`, etc.), never in `wrangler.jsonc` or `.env.example`.
