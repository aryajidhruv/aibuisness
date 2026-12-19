# CallIQ codebase guide

Every tracked file in this repo, in the order you should read it. Each entry says:

- **Why it exists**: the problem it solves.
- **What it does**: the behaviour.
- **Connects to**: which files it uses (**Uses**) and which files depend on it (**Used by**).

Paths are relative to the repo root. "Used by" lists the main callers, not every test.

---

## Contents

- [A. Orientation](#part-a-orientation)
- [B. Backend](#part-b-backend-backend)
- [C. Frontend](#part-c-frontend-frontend)
- [D. Tests](#part-d-tests)
- [E. Repository root and deployment](#part-e-repository-root-and-deployment)
- [F. Two end-to-end traces](#part-f-two-end-to-end-traces)
- [G. Environment variables](#part-g-environment-variables-at-a-glance)

---

## Part A. Orientation

### A1. What CallIQ is

A business uploads a customer list. An AI voice agent phones each person. An LLM reads the transcript and returns strict JSON: `score` (0-100), `reason`, `callback_time`, `do_not_call`, `language`. A **rules engine** turns that into the next step (follow-up call, SMS, or never call again) and stores *why*. The same flow can be drawn on a canvas as a **workflow** and run with one button.

### A2. The layers

```
Browser (React app)                      frontend/
   │  REST + httpOnly cookie
Express API                              backend/app.js, routes/, middleware/
   │                │
MongoDB (data)     Redis + BullMQ (jobs) backend/Models/, backend/queue/
   │                │
Services (logic)                         backend/services/   (rules, pipeline, LLM, script, workflow engine)
   │
Providers (the outside world)            backend/services/providers/   Vapi (calls), Twilio (SMS), mocks
```

Rule of thumb: **routes are thin, services hold the logic, models hold the data, providers hide third parties.** That is why most files are small and why tests can replace the outside world with mocks.

### A3. Suggested reading order

1. Part F (two end-to-end traces), to see the whole path once.
2. `backend/services/rulesEngine.js`, the decision table.
3. `backend/services/callPipeline.js`, how a decision is applied safely.
4. `backend/services/workflow/` for the canvas engine.
5. `frontend/src/App.jsx`, then `frontend/src/pages/WorkflowPage.jsx`.

---

## Part B. Backend (`backend/`)

Read in this order: configuration → start-up → data → helpers → HTTP layer → business logic → background jobs.

### B1. Configuration and start-up

#### `backend/config/env.js`

- **Why it exists:** One place for configuration, so a missing secret fails loudly at boot instead of halfway through a call.
- **What it does:** Reads every environment variable, validates it with zod, applies defaults (calling hours 10 to 19, cookie `sameSite`, providers `mock`, LLM defaults to Gemini) and exports a typed `config`. The app refuses to start with a clear message if something required is missing.
- **Used by ←** `app.js`, `index.js`, `worker.js`, `lib/logger.js`, `queue/connection.js`, `queue/index.js`, `queue/worker.js`, `routes/auth.js`, `routes/workflows.js`, `middleware/errorHandler.js`, `middleware/twilioWebhook.js`, `controllers/leadController.js`, `services/providers/index.js`.

#### `backend/.env.example`

- **Why it exists:** New developers need to know what to set.
- **What it does:** Lists every variable with a safe placeholder (no real secrets).
- **Connects:** Copied to `.env` (git-ignored) and read by `config/env.js`.

#### `backend/lib/logger.js`

- **Why it exists:** Structured logs without leaking secrets.
- **What it does:** A pino logger; the authorization, cookie and webhook-secret headers are redacted.
- **Uses →** `config/env.js`.
- **Used by ←** `app.js`, `index.js`, `worker.js`, `queue/index.js`, `services/providers/index.js`.

#### `backend/index.js`

- **Why it exists:** The normal way to run the server.
- **What it does:** Connects MongoDB, builds the providers, starts the HTTP server, and (when `RUN_WORKER=true`) starts the queue worker in the same process. Shuts down gracefully.
- **Uses →** `app.js`, `config/env.js`, `lib/logger.js`, `queue/index.js`, `queue/worker.js`, `services/providers/index.js`.

#### `backend/worker.js`

- **Why it exists:** In production the worker runs as its own service so API load and call dialing don't compete.
- **What it does:** Starts only the queue worker (`npm run worker`).
- **Uses →** `config/env.js`, `lib/logger.js`, `queue/index.js`, `queue/worker.js`, `services/providers/index.js`.

#### `backend/app.js`

- **Why it exists:** Kept separate from `index.js` so tests can load the Express app without opening a port.
- **What it does:** Builds the Express app: request logging, helmet, strict CORS to `CLIENT_URL`, cookie and body parsers (raw body kept for Twilio signatures), rate limits, mounts every route under `/api`, `GET /api/health` (database and queue status), 404 and error handlers.
- **Uses →** `config/env.js`, `config/passport.js`, `lib/logger.js`, `middleware/errorHandler.js`, `middleware/rateLimit.js`, `queue/index.js`, all `routes/*`.
- **Used by ←** `index.js`, `tests/workflowScript.http.test.js`.

#### `backend/config/passport.js`

- **Why it exists:** Google sign-in needs a registered passport strategy.
- **What it does:** Defines the Google OAuth strategy: find or create the `User` for a Google profile.
- **Uses →** `Models/user.js`.
- **Used by ←** `app.js`.

#### `backend/package.json` (+ `package-lock.json`)

- **Why it exists:** Declares the dependencies and scripts.
- **What it does:** Scripts: `start`, `dev` (nodemon), `worker`, `test` (`node --test`). Key packages: express, mongoose, bullmq, ioredis, zod, pino, helmet, libphonenumber-js, multer, csv-parser, jsonwebtoken, passport.
- **Connects:** Read by npm.

#### `backend/.gitignore`

- **Why it exists:** Secrets and installs must never reach git.
- **What it does:** Ignores `node_modules` and `.env`.
- **Connects:** n/a


### B2. Data models (`backend/Models/`, MongoDB collections)

All models carry `userId`, so every query is scoped to the logged-in user (tenant isolation).

#### `user.js`

- **Why it exists:** Accounts.
- **What it stores:** Name, email, bcrypt-hashed password (or Google id).
- **Used by ←** `routes/auth.js`, `config/passport.js`.

#### `lead.js`

- **Why it exists:** The central record: one customer.
- **What it stores:** Phone (E.164, validated by regex), timezone, `status` (`new`, `contacted`, `follow_up`, `sms_sent`, `unreachable`, `not_interested`), score, attempts, follow-up count, `nextCallAt`, the last call's id/state/time, and bookkeeping (`lastProcessedCallId`, which workflow run placed the call) that makes call processing idempotent.
- **Used by ←** `controllers/leadController.js`, `queue/dialProcessor.js`, `queue/sweeper.js`, `routes/dashboard.js`, `routes/sms.js`, `routes/voice.js`, `services/callPipeline.js`, `services/leadService.js`, `services/providers/index.js`, `services/workflow/engine.js`, `services/workflow/nodes.js`.

#### `call.js`

- **Why it exists:** One finished call.
- **What it stores:** Outcome (`connected`, `no_answer`, `busy`, `voicemail`, `failed`), transcript, recording URL, duration, and the validated LLM analysis.
- **Used by ←** `services/callPipeline.js`, `routes/dashboard.js`, `routes/voice.js`, `services/workflow/nodes.js`.

#### `decision.js`

- **Why it exists:** An audit log of what we decided after each call and why.
- **What it stores:** Action, human-readable reason, SMS state. The **unique `callId`** index is the idempotency key: a webhook delivered twice cannot create two decisions.
- **Used by ←** `services/callPipeline.js`, `routes/dashboard.js`, `routes/sms.js`, `routes/voice.js`.

#### `notInterested.js`

- **Why it exists:** The suppression list, kept apart from live leads.
- **What it stores:** Phone, reason, score, do-not-call flag, date. Anyone here is never dialled again.
- **Used by ←** `services/callPipeline.js`, `routes/dashboard.js`, `routes/sms.js`.

#### `campaign.js`

- **Why it exists:** Follow-up calls must reuse the original script.
- **What it stores:** Script template, system prompt, language, max call length.
- **Used by ←** `queue/dialProcessor.js`, `routes/voice.js`, `services/workflow/nodes.js`.

#### `workflow.js`

- **Why it exists:** A saved canvas.
- **What it stores:** Name, nodes, edges, and the call script (`script`).
- **Used by ←** `routes/workflows.js`.

#### `workflowRun.js`

- **Why it exists:** One execution of a workflow.
- **What it stores:** Status, a snapshot of the graph and script that ran (later edits don't rewrite history), a log per step (input, output, errors) and `state.outputs`, so an interrupted run can resume.
- **Used by ←** `routes/workflows.js`, `services/workflow/engine.js`, `queue/worker.js`.


### B3. Helpers (`backend/lib/`)

#### `phone.js`

- **Why it exists:** Phone numbers arrive in every format.
- **What it does:** Parses and normalises to E.164 with libphonenumber, rejecting invalid numbers.
- **Used by ←** `services/csvLeads.js`.

#### `time.js`

- **Why it exists:** "Only call 10:00-19:00 in the lead's timezone" is easy to get wrong around DST.
- **What it does:** Local hour for a timezone, "is this inside calling hours", and moving a time into the next allowed window.
- **Used by ←** `services/callEligibility.js`, `services/rulesEngine.js`.

#### `serializers.js`

- **Why it exists:** Database documents shouldn't leak straight into API responses.
- **What it does:** Shapes a lead for the API.
- **Used by ←** `controllers/leadController.js`, `routes/voice.js`.

#### `twilioSignature.js`

- **Why it exists:** Twilio proves a webhook is genuine with an HMAC-SHA1 signature.
- **What it does:** Computes and checks that signature with a constant-time compare.
- **Used by ←** `middleware/twilioWebhook.js`.


### B4. Middleware (`backend/middleware/`)

#### `auth.js`

- **Why it exists:** Protect private endpoints.
- **What it does:** `requireAuth`: verifies the JWT in the cookie and sets `req.user`.
- **Used by ←** `routes/auth.js` (`/me`), `routes/dashboard.js`, `routes/leads.js`, `routes/voice.js`, `routes/workflows.js`.

#### `errorHandler.js`

- **Why it exists:** One consistent error shape, with no stack traces to clients.
- **What it does:** `AppError`, a 404 handler, and the final error formatter.
- **Uses →** `config/env.js`.
- **Used by ←** `app.js`, `controllers/leadController.js`, `middleware/upload.js`, `routes/voice.js`, `routes/workflows.js`, `services/csvLeads.js`.

#### `rateLimit.js`

- **Why it exists:** Stop abuse and runaway cost.
- **What it does:** Global limiter (not applied to the Vapi webhook), a stricter auth limiter, a campaign-launch limiter.
- **Used by ←** `app.js`, `routes/voice.js`, `routes/workflows.js`.

#### `upload.js`

- **Why it exists:** CSV uploads are a risk.
- **What it does:** Multer in memory, 2 MB max, `.csv` only.
- **Uses →** `middleware/errorHandler.js`.
- **Used by ←** `routes/leads.js`, `routes/voice.js`.

#### `vapiWebhook.js`

- **Why it exists:** Only Vapi may post call results.
- **What it does:** Checks the `x-vapi-secret` header with a constant-time compare.
- **Used by ←** `routes/voice.js`.

#### `twilioWebhook.js`

- **Why it exists:** Only Twilio may post SMS events.
- **What it does:** Rejects requests with an invalid Twilio signature (using `PUBLIC_BASE_URL`).
- **Uses →** `config/env.js`, `lib/twilioSignature.js`.
- **Used by ←** `routes/sms.js`.


### B5. HTTP routes (`backend/routes/`, mounted by `app.js`)

#### `auth.js`

- **Why it exists:** Sign-in.
- **Endpoints and behaviour:** `POST /register`, `/login`, `/google` (verifies the Google token), the Google redirect pair, `GET /me`, `/logout`. Sets the httpOnly JWT cookie. `/me` also re-issues the cookie, so the session slides forward 7 days with each visit.
- **Uses →** `Models/user.js`, `config/env.js`, `middleware/auth.js`.

#### `leads.js`

- **Why it exists:** Import leads.
- **Endpoints and behaviour:** `POST /upload` (CSV), `GET /`.
- **Uses →** `controllers/leadController.js`, `middleware/auth.js`, `middleware/upload.js`.

#### `voice.js`

- **Why it exists:** The older campaign flow and the telephony webhook.
- **Endpoints and behaviour:** `POST /upload`, `GET /leads`, `POST /run-campaign` (enqueues dial jobs), **`POST /vapi-webhook`** (the end-of-call callback), `GET /results`.
- **Uses →** models, `controllers/leadController.js`, `services/providers/*`, `services/callEligibility.js`, `queue/index.js`, the Vapi middleware.

#### `workflows.js`

- **Why it exists:** The workflow builder's API.
- **Endpoints and behaviour:** `GET /catalog`; workflow CRUD; `POST /:id/validate`; **`POST /:id/run`** (refuses with 400 `SCRIPT_REQUIRED` if the script isn't valid, 409 if already running, else queues a run); run status and history; `POST /script/validate`, `/script/generate` (AI draft, rate limited), `/script/test` (mock call).
- **Uses →** `Models/workflow.js`, `Models/workflowRun.js`, `services/script.js`, `services/scriptGenerator.js`, `services/workflow/catalog.js`, `services/workflow/compile.js`, `queue/index.js`.

#### `dashboard.js`

- **Why it exists:** Numbers for the dashboard.
- **Endpoints and behaviour:** `GET /stats`: calls, interested rate, follow-ups, SMS sent, unreachable, average score, upcoming follow-ups, the not-interested list, recent calls with their decision.
- **Uses →** `Models/call.js`, `decision.js`, `lead.js`, `notInterested.js`.

#### `sms.js`

- **Why it exists:** Twilio delivery receipts and replies.
- **Endpoints and behaviour:** `POST /twilio-status` (updates SMS state), `POST /twilio-inbound` (a STOP reply puts the lead on the suppression list).
- **Uses →** `Models/decision.js`, `lead.js`, `notInterested.js`, `middleware/twilioWebhook.js`.

#### `controllers/leadController.js`

- **Why it exists:** Keeps CSV handling out of the route file.
- **Endpoints and behaviour:** Parses the upload, calls the importer and returns the bad-row report.
- **Uses →** `services/csvLeads.js`, `services/leadService.js`, `lib/serializers.js`, `Models/lead.js`.
- **Used by ←** `routes/leads.js`, `routes/voice.js`.


### B6. Business logic (`backend/services/`)

**Decision core**

#### `rulesEngine.js`

- **Why it exists:** The decision table must be correct and testable without a database.
- **What it does:** Pure functions: score bands (≥60 follow-up, 31-59 SMS, ≤30 not interested), follow-up timing (customer's callback time, else +2 days for ≥80 or +3 days), do-not-call, retry-next-day and unreachable after 3 attempts, the follow-up cap.
- **Uses →** `lib/time.js`, `services/smsTemplates.js`.
- **Used by ←** `callEligibility.js`, `callPipeline.js`, `workflow/nodes.js`.

#### `smsTemplates.js`

- **Why it exists:** Default texts in one place.
- **What it does:** Default SMS texts; appends "Reply STOP to opt out." when missing.
- **Used by ←** `rulesEngine.js`, `workflow/nodes.js`.

#### `callEligibility.js`

- **Why it exists:** "May we call this lead right now?" has many conditions.
- **What it does:** Checks suppression, status, scheduled time, calling hours in the lead's timezone, attempt caps and an in-flight call. Numbers in `TEST_PHONE_NUMBERS` skip suppression, schedule and hours checks (never the in-flight check) so a developer can test their own phone repeatedly.
- **Uses →** `lib/time.js`, `rulesEngine.js`.
- **Used by ←** `queue/dialProcessor.js`, `routes/voice.js`, `workflow/nodes.js`.

#### `callPipeline.js`

- **Why it exists:** Applying a decision must never double-text or double-schedule.
- **What it does:** Saves the `Call`, writes the `Decision` with its reason, updates the `Lead`, fills `NotInterested`, and sends the SMS **once** (atomic claim before sending). Safe to run twice for the same call.
- **Uses →** `Models/call.js`, `decision.js`, `lead.js`, `notInterested.js`, `rulesEngine.js`.
- **Used by ←** `providers/index.js`, `workflow/nodes.js`.

#### `callAnalysis.js`

- **Why it exists:** The LLM's answer cannot be trusted.
- **What it does:** Sends the transcript to the configured LLM (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`; Gemini by default), validates the JSON with zod, retries rate-limit and server errors once. Bad output becomes an `analysis_failed` record, never a guess.
- **Used by ←** `providers/index.js`.


**Importing leads**

#### `csvLeads.js`

- **Why it exists:** Customer CSVs are messy.
- **What it does:** Parses the CSV, validates every row (phone, name, timezone), drops duplicates and returns a bad-row report.
- **Uses →** `lib/phone.js`, `middleware/errorHandler.js`.
- **Used by ←** `controllers/leadController.js`.

#### `leadService.js`

- **Why it exists:** Re-uploading must not create duplicates.
- **What it does:** Upserts validated leads per user and phone.
- **Uses →** `Models/lead.js`.
- **Used by ←** `controllers/leadController.js`, `routes/voice.js`, `workflow/nodes.js`.


**Providers (`services/providers/`, the outside world behind one interface)**

#### `index.js`

- **Why it exists:** The rest of the app shouldn't know whether calls are real.
- **What it does:** Picks real or mock providers from config, wires the LLM settings, and exposes **`handleCallCompleted`**, the single function both the webhook and the reconciler call when a call ends. Warns at start-up if Vapi is on but no LLM key is set.
- **Uses →** the four provider files, `callAnalysis.js`, `callPipeline.js`, `queue/index.js`, `config/env.js`.
- **Used by ←** `index.js`, `worker.js`, `routes/voice.js`.

#### `vapiCallProvider.js`

- **Why it exists:** Real phone calls.
- **What it does:** `placeCall` (fills `{{name}}` per lead, overrides only the conversation messages and keeps the assistant's own model, voice and prompt, adds a max duration), `fetchCall` (used to catch lost webhooks), and mapping of Vapi payloads and end reasons to our model.
- **Uses →** `services/script.js`.
- **Used by ←** `providers/index.js`, `queue/sweeper.js`, `routes/voice.js`.

#### `mockCallProvider.js`

- **Why it exists:** Free, offline demos and tests.
- **What it does:** Simulates a call with 8 scenarios (interested, hostile, voicemail, busy and so on).
- **Used by ←** `providers/index.js`, `routes/voice.js`, `workflow/catalog.js`.

#### `twilioSmsProvider.js`

- **Why it exists:** Real SMS.
- **What it does:** Sends through Twilio's REST API and maps errors to friendly codes (for example 21610 "recipient unsubscribed").
- **Used by ←** `providers/index.js`.

#### `mockSmsProvider.js`

- **Why it exists:** Demos without sending texts.
- **What it does:** Logs the SMS instead of sending.
- **Used by ←** `providers/index.js`.


**Call script**

#### `script.js`

- **Why it exists:** The AI needs a structured, safe script.
- **What it does:** The script shape (business info, opening with a **required AI disclosure**, pitch, ordered questions, objection pairs, closing, rules); `validateScript` ("is it complete?"); the allowed placeholders `{{name}} {{firstName}} {{company}} {{agentName}}`; `renderTemplate`; `buildSystemPrompt` (always includes "never pushy" and "stop on don't call me"); `simulateConversation` for the free mock test.
- **Used by ←** `routes/workflows.js`, `providers/vapiCallProvider.js`, `scriptGenerator.js`, `workflow/engine.js`, `workflow/nodes.js`.

#### `scriptGenerator.js`

- **Why it exists:** Writing a script from scratch is the hardest part for a user.
- **What it does:** "Generate with AI": drafts every section from the business info using Claude if `ANTHROPIC_API_KEY` is set, otherwise the configured Gemini-compatible model; forces a standard AI disclosure if the model omits it; sends only the business info.
- **Uses →** `script.js`.
- **Used by ←** `routes/workflows.js`.


**Workflow engine (`services/workflow/`)**

#### `catalog.js`

- **Why it exists:** One source of truth for what each node is.
- **What it does:** Defines every node type: label, category, `ready` or `soon`, output handles, config schema, prerequisites. The frontend palette and the compiler both read it, so they cannot disagree. Includes `interested_filter`.
- **Uses →** `providers/mockCallProvider.js`.
- **Used by ←** `routes/workflows.js`, `compile.js`.

#### `compile.js`

- **Why it exists:** A bad graph must be explained before it runs.
- **What it does:** Validates a canvas graph (unknown or unfinished nodes, cycles, orphans, missing prerequisites, config) and returns a topological order. Pure; never throws on bad input.
- **Uses →** `catalog.js`.
- **Used by ←** `routes/workflows.js`, `engine.js`.

#### `nodes.js`

- **Why it exists:** Each node type needs behaviour.
- **What it does:** One executor per ready node: upload list (keeps `TEST_PHONE_NUMBERS` leads), voice call, score lead, score filter, interested filter, send SMS, schedule follow-up, move to not interested, if/else. Calls placed by a workflow are "record only"; downstream nodes decide.
- **Uses →** models, `callEligibility.js`, `callPipeline.js`, `leadService.js`, `rulesEngine.js`, `script.js`, `smsTemplates.js`.
- **Used by ←** `engine.js`.

#### `engine.js`

- **Why it exists:** Runs a compiled graph.
- **What it does:** Runs nodes in order, routes leads down the right output handle, logs each step's input, output and error, saves progress so a run can resume, and refuses to start without a valid script.
- **Uses →** `compile.js`, `nodes.js`, `script.js`, `Models/lead.js`, `Models/workflowRun.js`.
- **Used by ←** `queue/worker.js`.


### B7. Background jobs (`backend/queue/`)

#### `connection.js`

- **Why it exists:** One shared Redis setup.
- **What it does:** Redis connection options for BullMQ.
- **Uses →** `config/env.js`.
- **Used by ←** `queue/index.js`, `queue/worker.js`.

#### `index.js`

- **Why it exists:** Calls and workflow runs must not block HTTP requests.
- **What it does:** Creates the `calls` and `calls-workflows` queues, enqueue helpers with **deterministic job ids** (a lead can't be queued twice), health check, timeouts.
- **Used by ←** `app.js`, `index.js`, `worker.js`, `routes/voice.js`, `routes/workflows.js`, `queue/worker.js`, `queue/sweeper.js`, `providers/index.js`.

#### `dialProcessor.js`

- **Why it exists:** Handles one "dial this lead" job.
- **What it does:** Re-checks eligibility, loads the campaign script, asks the call provider to place the call, marks the lead in-progress, retries with backoff on provider errors.
- **Uses →** `callEligibility.js`, `Models/campaign.js`, `Models/lead.js`.
- **Used by ←** `queue/worker.js`.

#### `sweeper.js`

- **Why it exists:** MongoDB is the source of truth for "who is due".
- **What it does:** Every 30 s: enqueue leads whose follow-up or retry is due; **reconcile** calls whose webhook never arrived (asks Vapi directly after 45 s); mark calls stuck for 30 minutes as failed.
- **Uses →** `queue/index.js`, `Models/lead.js`, `providers/vapiCallProvider.js`.
- **Used by ←** `queue/worker.js`.

#### `worker.js`

- **Why it exists:** Runs the jobs.
- **What it does:** The BullMQ workers (dial jobs, the sweep job, workflow runs), the repeating sweep, and a handler that marks a crashed workflow run as failed so it never blocks new runs.
- **Uses →** `dialProcessor.js`, `sweeper.js`, `services/workflow/engine.js`, `Models/workflowRun.js`.
- **Used by ←** `index.js`, `worker.js`.


---

## Part C. Frontend (`frontend/`)

A React 18 + Vite single-page app. There is no URL router: `App.jsx` keeps the current page in state and mirrors private pages in the URL hash (`#/workflow`). A refresh restores the page; a fresh visit starts on the landing page. Read in load order.

### C1. Shell and configuration

#### `frontend/index.html`

- **Why it exists:** The page the browser loads first.
- **What it does:** Root element, Google fonts (Inter, Space Grotesk, IBM Plex Mono), title.
- **Connects:** Loads `src/main.jsx`.

#### `frontend/package.json` (+ lock)

- **Why it exists:** Dependencies and scripts.
- **What it does:** React, Vite, Tailwind, framer-motion, `@xyflow/react` (canvas), Three.js and GSAP (landing reel), axios, Google OAuth; scripts `dev`, `build`, `test`.
- **Connects:** npm.

#### `frontend/vite.config.js`

- **Why it exists:** Build and test setup.
- **What it does:** React and Tailwind plugins; vitest with jsdom and `src/test/setup.js`.
- **Connects:** Reads `src/test/setup.js`.

#### `frontend/.env.example`

- **Why it exists:** Documents the two variables.
- **What it does:** `VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`.
- **Connects:** Read by `src/config/env.js`.

#### `frontend/src/config/env.js`

- **Why it exists:** Fail early if a variable is missing.
- **What it does:** Reads and validates the `VITE_*` variables once.
- **Used by ←** `src/main.jsx`, `pages/Login.jsx`, `pages/Signup.jsx`.

#### `frontend/src/main.jsx`

- **Why it exists:** App entry.
- **What it does:** Wraps the app in the Google provider and the theme provider; sends the login cookie **only** to our own API; turns any API 401 into a `calliq:unauthorized` event.
- **Uses →** `App.jsx`, `config/env.js`, `ui/index.jsx`.

#### `frontend/src/App.jsx`

- **Why it exists:** The page switcher.
- **What it does:** Checks `/api/auth/me` on load; restores the page from the hash after a refresh; applies the routing rules (Log in → dashboard if logged in, else login; Get Started → workflow if logged in, else signup); sends a 401 to the login page; draws the route wipe, loader, cursor and site header.
- **Uses →** every page, `ui/Header.jsx`, `ui/Loader.jsx`, `ui/index.jsx`.

#### `frontend/src/index.css`

- **Why it exists:** Global styles.
- **What it does:** Imports Tailwind and the design tokens and exposes them as Tailwind colours.
- **Uses →** `ui/tokens.css`.

#### `frontend/src/App.css`

- **Why it exists:** Tailwind theme leftovers from the Vite template.
- **What it does:** Not imported by the app.
- **Connects:** n/a

#### `frontend/vercel.json`

- **Why it exists:** Single-page apps need every path to serve `index.html`.
- **What it does:** A rewrite rule for Vercel.
- **Connects:** Deployment.

#### `frontend/eslint.config.js`, `frontend/.gitignore`, `frontend/README.md`

- **Why it exists:** Lint rules, ignore rules, Vite's default readme.
- **What it does:** Tooling only.
- **Connects:** n/a

#### `frontend/public/favicon.svg`, `frontend/public/icons.svg`

- **Why it exists:** Tab icon and an icon sprite.
- **What it does:** Static files.
- **Connects:** `favicon.svg` is referenced by the HTML shell.

#### `frontend/src/assets/hero.png`, `react.svg`, `vite.svg`

- **Why it exists:** Leftover Vite template images.
- **What it does:** Not used by the current pages.
- **Connects:** n/a


### C2. Design system (`frontend/src/ui/`)

Built so every page shares one editorial look (near-black, mono micro-text, hairline rules, corner brackets) instead of each page styling itself.

#### `tokens.css`

- **Why it exists:** One definition of colours, easings, grid and fonts.
- **What it does:** CSS variables (`--bg`, `--accent`, `--expo` and so on), the paper "Lights on" palette, and shared CSS for brackets, pills, underline links, the cursor, the route wipe and auth fields.
- **Used by ←** `src/index.css`; every component uses its classes.

#### `theme.jsx`

- **Why it exists:** Lights and Sound toggles need shared state.
- **What it does:** Theme provider (dark or paper, saved in localStorage), the Sound toggle with soft UI ticks, and the reduced-motion and test-environment checks.
- **Used by ←** `ui/index.jsx` (re-exports), `main.jsx`.

#### `index.jsx`

- **Why it exists:** Reusable pieces, so pages stay short.
- **What it does:** `MonoLabel`, `Bracket`, `Counter`, `LiveClock`, `SplitText` (line-masked reveal), `Pill`, `UnderlineLink`, `CountUp`, `CustomCursor`, `useRouteWipe`.
- **Uses →** `theme.jsx`.
- **Used by ←** `App.jsx`, `main.jsx`, all pages, `Auth.jsx`, `Header.jsx`, `Loader.jsx`, `webgl/LandingStage.jsx`.

#### `Header.jsx`

- **Why it exists:** One navigation for every page.
- **What it does:** `SiteHeader` (four columns on a 24px rhythm; menu overlay on phones; hides on scroll down; Log in always highlighted), `AppBar` (48px bar inside the app) and `AppNav` (page links).
- **Uses →** `ui/index.jsx`.
- **Used by ←** `App.jsx`, `pages/DashboardPage.jsx`, `DialerPage.jsx`, `ResultsPage.jsx`.

#### `Loader.jsx`

- **Why it exists:** A branded first impression.
- **What it does:** The once-per-session `000 / 100` loader with expanding viewfinder brackets; waits for fonts.
- **Uses →** `ui/index.jsx`.
- **Used by ←** `App.jsx`.

#### `Auth.jsx`

- **Why it exists:** Login and signup look identical.
- **What it does:** `AuthShell` (420px bracketed column, drifting dots) and `Field` (underline input with an accent line on focus and a mono error).
- **Used by ←** `pages/Login.jsx`, `pages/Signup.jsx`.


### C3. Landing reel (`frontend/src/webgl/`, loaded only on the landing page)

#### `features.js`

- **Why it exists:** The 7 cards need copy in one place.
- **What it does:** Name, tag, description and card type for each card.
- **Used by ←** `Reel.js`, `LandingStage.jsx`.

#### `textures.js`

- **Why it exists:** The cards are mock product screens, with no stock images.
- **What it does:** Draws each card on a canvas: call transcript, waveform, score gauge, workflow, script, SMS thread, analytics.
- **Used by ←** `Reel.js`.

#### `shaders.js`

- **Why it exists:** The look of the reel.
- **What it does:** Vertex shader (edge bend) and fragment shader (RGB split and stretch on fast scroll, dimming off-centre cards).
- **Used by ←** `Reel.js`.

#### `Reel.js`

- **Why it exists:** The Three.js scene.
- **What it does:** A vertical reel driven by wheel, touch and arrow keys with one smoothed progress value, GSAP snapping, drifting particles, mouse parallax; pauses on a hidden tab; hands wheel scrolling back to the page after the last card.
- **Uses →** `features.js`, `shaders.js`, `textures.js`.
- **Used by ←** `LandingStage.jsx`.

#### `LandingStage.jsx`

- **Why it exists:** The page-facing part.
- **What it does:** Ghost title, HUD (counter, date, index list, description), hero headline and buttons, the full-screen card view (Close / Esc), and a plain-list fallback when WebGL or motion is unavailable.
- **Uses →** `Reel.js`, `features.js`, `ui/index.jsx`.
- **Used by ←** `pages/LandingPage.jsx`.


### C4. Pages (`frontend/src/pages/`)

#### `LandingPage.jsx`

- **Why it exists:** The public front door.
- **What it does:** Lazy-loads the WebGL stage, then the dashboard preview, features tabs, how it works, pricing, FAQ and footer.
- **Uses →** `webgl/LandingStage.jsx`, `ui/index.jsx`.

#### `Login.jsx`, `Signup.jsx`

- **Why it exists:** Authentication.
- **What it does:** Email and Google sign-in and sign-up, inline mono errors; sends users to the dashboard (login) or workflow builder (signup).
- **Uses →** `ui/Auth.jsx`, `config/env.js`. Calls `/api/auth/*`.

#### `DashboardPage.jsx`

- **Why it exists:** See results at a glance.
- **What it does:** Stat tiles with count-ups, recent calls with score and decision, follow-up queue, not-interested list, skeleton loaders.
- **Uses →** `ui/Header.jsx`. Calls `GET /api/dashboard/stats`.

#### `WorkflowPage.jsx`

- **Why it exists:** The workflow builder (the main screen).
- **What it does:** Loads the node catalog, edits and saves graphs, holds the script and validates it live, enables Run only for a valid script, runs the workflow and follows the run. Responsive: node library strip, bottom sheet and single-column script editor on phones.
- **Uses →** all of `src/workflow/*`. Calls `/api/workflows/*`.

#### `DialerPage.jsx`

- **Why it exists:** The simple auto-dialer.
- **What it does:** Upload a CSV, set the opening line and instructions, fire a campaign, watch lead statuses refresh every 3 s.
- **Connects:** Calls `/api/voice/*`.

#### `ResultsPage.jsx`

- **Why it exists:** Saved call results.
- **What it does:** Stat tiles and a call list with a detail panel (summary, transcript, recording).
- **Connects:** Calls `GET /api/voice/results`.

#### `OnboardingPage.jsx`, `CampaignPage.jsx`

- **Why it exists:** The older campaign wizard.
- **What it does:** Still reachable from the dashboard's "New campaign" buttons; largely replaced by the workflow builder and not yet restyled.
- **Connects:** Used by `App.jsx`.


### C5. Workflow builder pieces (`frontend/src/workflow/`)

#### `api.js`

- **Why it exists:** Keep API calls out of components.
- **What it does:** Workflow CRUD, run start and status, script validate, generate and test, lead upload.
- **Used by ←** `WorkflowPage.jsx`, `ConfigPanel.jsx`, `ScriptModal.jsx`.

#### `graph.js`

- **Why it exists:** The canvas and the saved graph differ in shape.
- **What it does:** Converts between canvas state and the stored graph; checks whether a connection is allowed.
- **Used by ←** `WorkflowPage.jsx`.

#### `presentation.js`

- **Why it exists:** Look and form fields per node type.
- **What it does:** Icons, category colours and tags, handle labels, and each node's settings form. Facts like outputs come from the backend catalog.
- **Used by ←** `CalliqNode.jsx`, `ConfigPanel.jsx`, `Palette.jsx`.

#### `CalliqNode.jsx`

- **Why it exists:** One renderer for all nodes.
- **What it does:** Hairline box with corner ticks, mono header, run status glyph and per-step counts, square handles.
- **Uses →** `presentation.js`.
- **Used by ←** `WorkflowPage.jsx`.

#### `Palette.jsx`

- **Why it exists:** Add nodes to the canvas.
- **What it does:** The node library: drag or tap to add; "coming soon" nodes are disabled.
- **Uses →** `presentation.js`.

#### `ConfigPanel.jsx`

- **Why it exists:** Configure a node.
- **What it does:** The settings form for the selected node (right drawer on desktop, bottom sheet on phones), including CSV upload for the Upload List node.
- **Uses →** `api.js`, `presentation.js`.

#### `RunPanel.jsx`

- **Why it exists:** See what a run did.
- **What it does:** The run log: each step's status, counts, errors.
- **Used by ←** `WorkflowPage.jsx`.

#### `ScriptModal.jsx`

- **Why it exists:** The script editor.
- **What it does:** Seven sections with a left index; Generate with AI; live preview with unknown `{{placeholders}}` in red; "Test with mock call".
- **Uses →** `api.js`, `script.js`.

#### `script.js`

- **Why it exists:** Editor helpers.
- **What it does:** The empty-script shape and the preview helpers.
- **Used by ←** `WorkflowPage.jsx`, `ScriptModal.jsx`.

#### `workflow.css`

- **Why it exists:** The builder's look and phone layout.
- **What it does:** Mono controls, hairline nodes, live edges, drawer animation and the phone rules, scoped to `.wf-root`.
- **Connects:** Imported by `WorkflowPage.jsx`.

#### `__fixtures__/catalog.json`

- **Why it exists:** Tests need a catalog without the server.
- **What it does:** A saved copy of the backend node catalog.
- **Connects:** Used by frontend tests.


---

## Part D. Tests

Run backend tests with `TEST_MONGO_URI` and `TEST_REDIS_URL` set (database and Redis tests are skipped otherwise); run frontend tests with `npm test` in `frontend/`.

### D1. Backend (`backend/tests/`)

#### `rulesEngine.test.js`

- **What it protects:** The decision table and its edge cases.

#### `callAnalysis.test.js`

- **What it protects:** LLM output validation and retries.

#### `callEligibility.test.js`

- **What it protects:** Calling hours, suppression, attempt caps, `TEST_PHONE_NUMBERS`.

#### `time.test.js`, `phone.test.js`, `csvLeads.test.js`

- **What it protects:** Timezone and DST, phone parsing, CSV validation.

#### `callPipeline.integration.test.js`

- **What it protects:** End-to-end decisions on a real database, including 10 concurrent deliveries (no double SMS).

#### `queue.integration.test.js`

- **What it protects:** Real Redis: dialing, the sweeper, de-duplication, retries.

#### `workflowCompile.test.js`, `workflowEngine.integration.test.js`

- **What it protects:** Graph validation and real workflow execution.

#### `twilio.test.js`, `sms.integration.test.js`

- **What it protects:** Signature check against Twilio's own library, SMS requests, delivery callbacks, STOP.

#### `script.test.js`, `scriptGenerator.test.js`, `workflowScript.http.test.js`, `vapiProvider.test.js`

- **What it protects:** Script validation and prompt, AI drafting with fake models, the HTTP rule that Run is refused without a valid script, per-lead filling for Vapi.

#### `phase5.test.js`

- **What it protects:** Vapi payload shapes, end reasons, LLM retry, the reconciler.

#### `dashboard.integration.test.js`

- **What it protects:** Dashboard numbers and per-user isolation.

#### `helpers/db.js`

- **What it protects:** Gives each test file its own database so files can run in parallel.

#### `helpers/script.js`

- **What it protects:** A ready-made valid script for tests.


### D2. Frontend

#### `src/test/setup.js`

- **What it protects:** Fills in browser features jsdom lacks (ResizeObserver, element sizes) so the canvas mounts in tests.

#### `src/pages/WorkflowPage.test.jsx`

- **What it protects:** Run, run log, saved workflows, the script chip, the script editor, Run disabled without a script.

#### `src/pages/DashboardPage.test.jsx`

- **What it protects:** Metrics, decisions, follow-ups, the suppression list, failed requests.

#### `src/workflow/ConfigPanel.test.jsx`, `src/workflow/graph.test.js`

- **What it protects:** Node settings forms and graph conversion and connection rules.

#### `src/ui/ui.test.jsx`

- **What it protects:** Counter, brackets, split text, count-up, clock, the Lights toggle.

#### `src/webgl/stage.test.jsx`

- **What it protects:** The plain-list fallback and the Get Started and Log in callbacks.


---

## Part E. Repository root and deployment

#### `README.md`

- **Why it exists:** The front page of the repo.
- **What it does:** What it does, architecture diagram, setup, going live, security, compliance.

#### `docs/CODEBASE_GUIDE.md`

- **Why it exists:** This file.
- **What it does:** Explains every file and how they connect.

#### `render.yaml`

- **Why it exists:** Reproducible deployment.
- **What it does:** Render blueprint: the API service, a separate worker service, managed Redis. Secrets are entered in the Render dashboard.

#### `.gitignore`

- **Why it exists:** Keeps secrets and installs out of git.
- **What it does:** Ignores `node_modules`, `.env`, build output.


---

## Part F. Two end-to-end traces

### F1. One call, from CSV to decision

1. **Upload.** `frontend/.../ConfigPanel.jsx` (Upload List) → `POST /api/leads/upload` → `routes/leads.js` → `controllers/leadController.js` → `services/csvLeads.js` (uses `lib/phone.js`) → `services/leadService.js` → `Models/lead.js`.
2. **Run.** `WorkflowPage.jsx` → `POST /api/workflows/:id/run` → `routes/workflows.js` (checks the script with `services/script.js`) → `queue/index.js` enqueues a run → `queue/worker.js` → `services/workflow/engine.js`.
3. **Call.** The engine runs the `voice_call` node in `services/workflow/nodes.js` → `services/callEligibility.js` (hours, suppression) → `queue/dialProcessor.js` → `services/providers/vapiCallProvider.js` places the call, filling the script per lead.
4. **Result arrives.** Vapi posts to `POST /api/voice/vapi-webhook` (`routes/voice.js`, guarded by `middleware/vapiWebhook.js`). If the webhook is lost, `queue/sweeper.js` asks Vapi after 45 s. Both end in `handleCallCompleted` (`services/providers/index.js`).
5. **Score.** `services/callAnalysis.js` sends the transcript to the LLM and validates the JSON.
6. **Decide and record.** In a campaign, `services/rulesEngine.js` picks the action and `services/callPipeline.js` stores the `Call` and `Decision`, updates the `Lead`, suppresses if needed, and sends one SMS. In a workflow the downstream nodes (`score_filter`, `interested_filter`, `send_sms`, `schedule_follow_up`) make the same decision.
7. **Follow up.** `queue/sweeper.js` finds leads whose `nextCallAt` is due and queues new calls.
8. **See it.** `routes/dashboard.js` → `DashboardPage.jsx`.

### F2. Opening the site

`index.html` → `main.jsx` (providers, cookie rule) → `App.jsx` calls `GET /api/auth/me` → the loader (`ui/Loader.jsx`) plays once → the landing page loads `webgl/LandingStage.jsx` lazily. Log in and Get Started go through the routing rules in `App.jsx`; a private page is stored in the URL hash so a refresh keeps it, and any API 401 sends the user to the login page.

---

## Part G. Environment variables at a glance

**Backend** (`backend/.env`, see `backend/.env.example`):
- Database and auth: `MONGO_URI`, `JWT_SECRET`, `CLIENT_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `COOKIE_SAMESITE`.
- Queue: `REDIS_URL`, `RUN_WORKER`.
- Providers: `TELEPHONY_PROVIDER` (`mock` or `vapi`), `SMS_PROVIDER` (`mock` or `twilio`), `VAPI_API_KEY`, `VAPI_ASSISTANT_ID`, `VAPI_PHONE_NUMBER_ID`, `VAPI_WEBHOOK_SECRET`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `PUBLIC_BASE_URL`.
- AI: `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` (scoring; `OPENAI_API_KEY` is a fallback), `ANTHROPIC_API_KEY` (optional, script drafting).
- Calling rules: `CALLING_START_HOUR`, `CALLING_END_HOUR`.
- Testing: `TEST_PHONE_NUMBERS`.

**Frontend** (`frontend/.env`): `VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`.
