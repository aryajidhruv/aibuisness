# CallIQ codebase guide

Every tracked file in this repo, in the order you should read it. Each entry says:

- **Why it exists**: the problem it solves.
- **What it does**: the behaviour.
- **Connects to**: which files it uses (**Uses**) and which files depend on it (**Used by**).

Paths are relative to the repo root. "Used by" lists the main callers, not every test.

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

| # | File | Why it exists | What it does | Connects to |
|---|---|---|---|---|
| 1 | `backend/config/env.js` | One place for configuration, so a missing secret fails loudly at boot instead of halfway through a call. | Reads every environment variable, validates it with zod, applies defaults (calling hours 10 to 19, cookie `sameSite`, providers `mock`, LLM defaults to Gemini) and exports a typed `config`. The app refuses to start with a clear message if something required is missing. | **Used by:** `app.js`, `index.js`, `worker.js`, `lib/logger.js`, `queue/connection.js`, `queue/index.js`, `queue/worker.js`, `routes/auth.js`, `routes/workflows.js`, `middleware/errorHandler.js`, `middleware/twilioWebhook.js`, `controllers/leadController.js`, `services/providers/index.js`. |
| 2 | `backend/.env.example` | New developers need to know what to set. | Lists every variable with a safe placeholder (no real secrets). | Copied to `.env` (git-ignored) and read by `config/env.js`. |
| 3 | `backend/lib/logger.js` | Structured logs without leaking secrets. | A pino logger; the authorization, cookie and webhook-secret headers are redacted. | **Uses:** `config/env.js`. **Used by:** `app.js`, `index.js`, `worker.js`, `queue/index.js`, `services/providers/index.js`. |
| 4 | `backend/index.js` | The normal way to run the server. | Connects MongoDB, builds the providers, starts the HTTP server, and (when `RUN_WORKER=true`) starts the queue worker in the same process. Shuts down gracefully. | **Uses:** `app.js`, `config/env.js`, `lib/logger.js`, `queue/index.js`, `queue/worker.js`, `services/providers/index.js`. |
| 5 | `backend/worker.js` | In production the worker runs as its own service so API load and call dialing don't compete. | Starts only the queue worker (`npm run worker`). | **Uses:** `config/env.js`, `lib/logger.js`, `queue/index.js`, `queue/worker.js`, `services/providers/index.js`. |
| 6 | `backend/app.js` | Kept separate from `index.js` so tests can load the Express app without opening a port. | Builds the Express app: request logging, helmet, strict CORS to `CLIENT_URL`, cookie and body parsers (raw body kept for Twilio signatures), rate limits, mounts every route under `/api`, `GET /api/health` (database and queue status), 404 and error handlers. | **Uses:** `config/env.js`, `config/passport.js`, `lib/logger.js`, `middleware/errorHandler.js`, `middleware/rateLimit.js`, `queue/index.js`, all `routes/*`. **Used by:** `index.js`, `tests/workflowScript.http.test.js`. |
| 7 | `backend/config/passport.js` | Google sign-in needs a registered passport strategy. | Defines the Google OAuth strategy: find or create the `User` for a Google profile. | **Uses:** `Models/user.js`. **Used by:** `app.js`. |
| 8 | `backend/package.json` (+ `package-lock.json`) | Declares the dependencies and scripts. | Scripts: `start`, `dev` (nodemon), `worker`, `test` (`node --test`). Key packages: express, mongoose, bullmq, ioredis, zod, pino, helmet, libphonenumber-js, multer, csv-parser, jsonwebtoken, passport. | Read by npm. |
| 9 | `backend/.gitignore` | Secrets and installs must never reach git. | Ignores `node_modules` and `.env`. | n/a |

### B2. Data models (`backend/Models/`, MongoDB collections)

All models carry `userId`, so every query is scoped to the logged-in user (tenant isolation).

| File | Why it exists | What it stores | Connects to |
|---|---|---|---|
| `user.js` | Accounts. | Name, email, bcrypt-hashed password (or Google id). | **Used by:** `routes/auth.js`, `config/passport.js`. |
| `lead.js` | The central record: one customer. | Phone (E.164, validated by regex), timezone, `status` (`new`, `contacted`, `follow_up`, `sms_sent`, `unreachable`, `not_interested`), score, attempts, follow-up count, `nextCallAt`, the last call's id/state/time, and bookkeeping (`lastProcessedCallId`, which workflow run placed the call) that makes call processing idempotent. | **Used by:** `controllers/leadController.js`, `queue/dialProcessor.js`, `queue/sweeper.js`, `routes/dashboard.js`, `routes/sms.js`, `routes/voice.js`, `services/callPipeline.js`, `services/leadService.js`, `services/providers/index.js`, `services/workflow/engine.js`, `services/workflow/nodes.js`. |
| `call.js` | One finished call. | Outcome (`connected`, `no_answer`, `busy`, `voicemail`, `failed`), transcript, recording URL, duration, and the validated LLM analysis. | **Used by:** `services/callPipeline.js`, `routes/dashboard.js`, `routes/voice.js`, `services/workflow/nodes.js`. |
| `decision.js` | An audit log of what we decided after each call and why. | Action, human-readable reason, SMS state. The **unique `callId`** index is the idempotency key: a webhook delivered twice cannot create two decisions. | **Used by:** `services/callPipeline.js`, `routes/dashboard.js`, `routes/sms.js`, `routes/voice.js`. |
| `notInterested.js` | The suppression list, kept apart from live leads. | Phone, reason, score, do-not-call flag, date. Anyone here is never dialled again. | **Used by:** `services/callPipeline.js`, `routes/dashboard.js`, `routes/sms.js`. |
| `campaign.js` | Follow-up calls must reuse the original script. | Script template, system prompt, language, max call length. | **Used by:** `queue/dialProcessor.js`, `routes/voice.js`, `services/workflow/nodes.js`. |
| `workflow.js` | A saved canvas. | Name, nodes, edges, and the call script (`script`). | **Used by:** `routes/workflows.js`. |
| `workflowRun.js` | One execution of a workflow. | Status, a snapshot of the graph and script that ran (later edits don't rewrite history), a log per step (input, output, errors) and `state.outputs`, so an interrupted run can resume. | **Used by:** `routes/workflows.js`, `services/workflow/engine.js`, `queue/worker.js`. |

### B3. Helpers (`backend/lib/`)

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `phone.js` | Phone numbers arrive in every format. | Parses and normalises to E.164 with libphonenumber, rejecting invalid numbers. | **Used by:** `services/csvLeads.js`. |
| `time.js` | "Only call 10:00-19:00 in the lead's timezone" is easy to get wrong around DST. | Local hour for a timezone, "is this inside calling hours", and moving a time into the next allowed window. | **Used by:** `services/callEligibility.js`, `services/rulesEngine.js`. |
| `serializers.js` | Database documents shouldn't leak straight into API responses. | Shapes a lead for the API. | **Used by:** `controllers/leadController.js`, `routes/voice.js`. |
| `twilioSignature.js` | Twilio proves a webhook is genuine with an HMAC-SHA1 signature. | Computes and checks that signature with a constant-time compare. | **Used by:** `middleware/twilioWebhook.js`. |

### B4. Middleware (`backend/middleware/`)

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `auth.js` | Protect private endpoints. | `requireAuth`: verifies the JWT in the cookie and sets `req.user`. | **Used by:** `routes/auth.js` (`/me`), `routes/dashboard.js`, `routes/leads.js`, `routes/voice.js`, `routes/workflows.js`. |
| `errorHandler.js` | One consistent error shape, with no stack traces to clients. | `AppError`, a 404 handler, and the final error formatter. | **Uses:** `config/env.js`. **Used by:** `app.js`, `controllers/leadController.js`, `middleware/upload.js`, `routes/voice.js`, `routes/workflows.js`, `services/csvLeads.js`. |
| `rateLimit.js` | Stop abuse and runaway cost. | Global limiter (not applied to the Vapi webhook), a stricter auth limiter, a campaign-launch limiter. | **Used by:** `app.js`, `routes/voice.js`, `routes/workflows.js`. |
| `upload.js` | CSV uploads are a risk. | Multer in memory, 2 MB max, `.csv` only. | **Uses:** `middleware/errorHandler.js`. **Used by:** `routes/leads.js`, `routes/voice.js`. |
| `vapiWebhook.js` | Only Vapi may post call results. | Checks the `x-vapi-secret` header with a constant-time compare. | **Used by:** `routes/voice.js`. |
| `twilioWebhook.js` | Only Twilio may post SMS events. | Rejects requests with an invalid Twilio signature (using `PUBLIC_BASE_URL`). | **Uses:** `config/env.js`, `lib/twilioSignature.js`. **Used by:** `routes/sms.js`. |

### B5. HTTP routes (`backend/routes/`, mounted by `app.js`)

| File | Why it exists | Endpoints and behaviour | Connects to |
|---|---|---|---|
| `auth.js` | Sign-in. | `POST /register`, `/login`, `/google` (verifies the Google token), the Google redirect pair, `GET /me`, `/logout`. Sets the httpOnly JWT cookie. `/me` also re-issues the cookie, so the session slides forward 7 days with each visit. | **Uses:** `Models/user.js`, `config/env.js`, `middleware/auth.js`. |
| `leads.js` | Import leads. | `POST /upload` (CSV), `GET /`. | **Uses:** `controllers/leadController.js`, `middleware/auth.js`, `middleware/upload.js`. |
| `voice.js` | The older campaign flow and the telephony webhook. | `POST /upload`, `GET /leads`, `POST /run-campaign` (enqueues dial jobs), **`POST /vapi-webhook`** (the end-of-call callback), `GET /results`. | **Uses:** models, `controllers/leadController.js`, `services/providers/*`, `services/callEligibility.js`, `queue/index.js`, the Vapi middleware. |
| `workflows.js` | The workflow builder's API. | `GET /catalog`; workflow CRUD; `POST /:id/validate`; **`POST /:id/run`** (refuses with 400 `SCRIPT_REQUIRED` if the script isn't valid, 409 if already running, else queues a run); run status and history; `POST /script/validate`, `/script/generate` (AI draft, rate limited), `/script/test` (mock call). | **Uses:** `Models/workflow.js`, `Models/workflowRun.js`, `services/script.js`, `services/scriptGenerator.js`, `services/workflow/catalog.js`, `services/workflow/compile.js`, `queue/index.js`. |
| `dashboard.js` | Numbers for the dashboard. | `GET /stats`: calls, interested rate, follow-ups, SMS sent, unreachable, average score, upcoming follow-ups, the not-interested list, recent calls with their decision. | **Uses:** `Models/call.js`, `decision.js`, `lead.js`, `notInterested.js`. |
| `sms.js` | Twilio delivery receipts and replies. | `POST /twilio-status` (updates SMS state), `POST /twilio-inbound` (a STOP reply puts the lead on the suppression list). | **Uses:** `Models/decision.js`, `lead.js`, `notInterested.js`, `middleware/twilioWebhook.js`. |
| `controllers/leadController.js` | Keeps CSV handling out of the route file. | Parses the upload, calls the importer and returns the bad-row report. | **Uses:** `services/csvLeads.js`, `services/leadService.js`, `lib/serializers.js`, `Models/lead.js`. **Used by:** `routes/leads.js`, `routes/voice.js`. |

### B6. Business logic (`backend/services/`)

**Decision core**

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `rulesEngine.js` | The decision table must be correct and testable without a database. | Pure functions: score bands (≥60 follow-up, 31-59 SMS, ≤30 not interested), follow-up timing (customer's callback time, else +2 days for ≥80 or +3 days), do-not-call, retry-next-day and unreachable after 3 attempts, the follow-up cap. | **Uses:** `lib/time.js`, `services/smsTemplates.js`. **Used by:** `callEligibility.js`, `callPipeline.js`, `workflow/nodes.js`. |
| `smsTemplates.js` | Default texts in one place. | Default SMS texts; appends "Reply STOP to opt out." when missing. | **Used by:** `rulesEngine.js`, `workflow/nodes.js`. |
| `callEligibility.js` | "May we call this lead right now?" has many conditions. | Checks suppression, status, scheduled time, calling hours in the lead's timezone, attempt caps and an in-flight call. Numbers in `TEST_PHONE_NUMBERS` skip suppression, schedule and hours checks (never the in-flight check) so a developer can test their own phone repeatedly. | **Uses:** `lib/time.js`, `rulesEngine.js`. **Used by:** `queue/dialProcessor.js`, `routes/voice.js`, `workflow/nodes.js`. |
| `callPipeline.js` | Applying a decision must never double-text or double-schedule. | Saves the `Call`, writes the `Decision` with its reason, updates the `Lead`, fills `NotInterested`, and sends the SMS **once** (atomic claim before sending). Safe to run twice for the same call. | **Uses:** `Models/call.js`, `decision.js`, `lead.js`, `notInterested.js`, `rulesEngine.js`. **Used by:** `providers/index.js`, `workflow/nodes.js`. |
| `callAnalysis.js` | The LLM's answer cannot be trusted. | Sends the transcript to the configured LLM (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`; Gemini by default), validates the JSON with zod, retries rate-limit and server errors once. Bad output becomes an `analysis_failed` record, never a guess. | **Used by:** `providers/index.js`. |

**Importing leads**

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `csvLeads.js` | Customer CSVs are messy. | Parses the CSV, validates every row (phone, name, timezone), drops duplicates and returns a bad-row report. | **Uses:** `lib/phone.js`, `middleware/errorHandler.js`. **Used by:** `controllers/leadController.js`. |
| `leadService.js` | Re-uploading must not create duplicates. | Upserts validated leads per user and phone. | **Uses:** `Models/lead.js`. **Used by:** `controllers/leadController.js`, `routes/voice.js`, `workflow/nodes.js`. |

**Providers (`services/providers/`, the outside world behind one interface)**

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `index.js` | The rest of the app shouldn't know whether calls are real. | Picks real or mock providers from config, wires the LLM settings, and exposes **`handleCallCompleted`**, the single function both the webhook and the reconciler call when a call ends. Warns at start-up if Vapi is on but no LLM key is set. | **Uses:** the four provider files, `callAnalysis.js`, `callPipeline.js`, `queue/index.js`, `config/env.js`. **Used by:** `index.js`, `worker.js`, `routes/voice.js`. |
| `vapiCallProvider.js` | Real phone calls. | `placeCall` (fills `{{name}}` per lead, overrides only the conversation messages and keeps the assistant's own model, voice and prompt, adds a max duration), `fetchCall` (used to catch lost webhooks), and mapping of Vapi payloads and end reasons to our model. | **Uses:** `services/script.js`. **Used by:** `providers/index.js`, `queue/sweeper.js`, `routes/voice.js`. |
| `mockCallProvider.js` | Free, offline demos and tests. | Simulates a call with 8 scenarios (interested, hostile, voicemail, busy and so on). | **Used by:** `providers/index.js`, `routes/voice.js`, `workflow/catalog.js`. |
| `twilioSmsProvider.js` | Real SMS. | Sends through Twilio's REST API and maps errors to friendly codes (for example 21610 "recipient unsubscribed"). | **Used by:** `providers/index.js`. |
| `mockSmsProvider.js` | Demos without sending texts. | Logs the SMS instead of sending. | **Used by:** `providers/index.js`. |

**Call script**

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `script.js` | The AI needs a structured, safe script. | The script shape (business info, opening with a **required AI disclosure**, pitch, ordered questions, objection pairs, closing, rules); `validateScript` ("is it complete?"); the allowed placeholders `{{name}} {{firstName}} {{company}} {{agentName}}`; `renderTemplate`; `buildSystemPrompt` (always includes "never pushy" and "stop on don't call me"); `simulateConversation` for the free mock test. | **Used by:** `routes/workflows.js`, `providers/vapiCallProvider.js`, `scriptGenerator.js`, `workflow/engine.js`, `workflow/nodes.js`. |
| `scriptGenerator.js` | Writing a script from scratch is the hardest part for a user. | "Generate with AI": drafts every section from the business info using Claude if `ANTHROPIC_API_KEY` is set, otherwise the configured Gemini-compatible model; forces a standard AI disclosure if the model omits it; sends only the business info. | **Uses:** `script.js`. **Used by:** `routes/workflows.js`. |

**Workflow engine (`services/workflow/`)**

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `catalog.js` | One source of truth for what each node is. | Defines every node type: label, category, `ready` or `soon`, output handles, config schema, prerequisites. The frontend palette and the compiler both read it, so they cannot disagree. Includes `interested_filter`. | **Uses:** `providers/mockCallProvider.js`. **Used by:** `routes/workflows.js`, `compile.js`. |
| `compile.js` | A bad graph must be explained before it runs. | Validates a canvas graph (unknown or unfinished nodes, cycles, orphans, missing prerequisites, config) and returns a topological order. Pure; never throws on bad input. | **Uses:** `catalog.js`. **Used by:** `routes/workflows.js`, `engine.js`. |
| `nodes.js` | Each node type needs behaviour. | One executor per ready node: upload list (keeps `TEST_PHONE_NUMBERS` leads), voice call, score lead, score filter, interested filter, send SMS, schedule follow-up, move to not interested, if/else. Calls placed by a workflow are "record only"; downstream nodes decide. | **Uses:** models, `callEligibility.js`, `callPipeline.js`, `leadService.js`, `rulesEngine.js`, `script.js`, `smsTemplates.js`. **Used by:** `engine.js`. |
| `engine.js` | Runs a compiled graph. | Runs nodes in order, routes leads down the right output handle, logs each step's input, output and error, saves progress so a run can resume, and refuses to start without a valid script. | **Uses:** `compile.js`, `nodes.js`, `script.js`, `Models/lead.js`, `Models/workflowRun.js`. **Used by:** `queue/worker.js`. |

### B7. Background jobs (`backend/queue/`)

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `connection.js` | One shared Redis setup. | Redis connection options for BullMQ. | **Uses:** `config/env.js`. **Used by:** `queue/index.js`, `queue/worker.js`. |
| `index.js` | Calls and workflow runs must not block HTTP requests. | Creates the `calls` and `calls-workflows` queues, enqueue helpers with **deterministic job ids** (a lead can't be queued twice), health check, timeouts. | **Used by:** `app.js`, `index.js`, `worker.js`, `routes/voice.js`, `routes/workflows.js`, `queue/worker.js`, `queue/sweeper.js`, `providers/index.js`. |
| `dialProcessor.js` | Handles one "dial this lead" job. | Re-checks eligibility, loads the campaign script, asks the call provider to place the call, marks the lead in-progress, retries with backoff on provider errors. | **Uses:** `callEligibility.js`, `Models/campaign.js`, `Models/lead.js`. **Used by:** `queue/worker.js`. |
| `sweeper.js` | MongoDB is the source of truth for "who is due". | Every 30 s: enqueue leads whose follow-up or retry is due; **reconcile** calls whose webhook never arrived (asks Vapi directly after 45 s); mark calls stuck for 30 minutes as failed. | **Uses:** `queue/index.js`, `Models/lead.js`, `providers/vapiCallProvider.js`. **Used by:** `queue/worker.js`. |
| `worker.js` | Runs the jobs. | The BullMQ workers (dial jobs, the sweep job, workflow runs), the repeating sweep, and a handler that marks a crashed workflow run as failed so it never blocks new runs. | **Uses:** `dialProcessor.js`, `sweeper.js`, `services/workflow/engine.js`, `Models/workflowRun.js`. **Used by:** `index.js`, `worker.js`. |

---

## Part C. Frontend (`frontend/`)

A React 18 + Vite single-page app. There is no URL router: `App.jsx` keeps the current page in state and mirrors private pages in the URL hash (`#/workflow`). A refresh restores the page; a fresh visit starts on the landing page. Read in load order.

### C1. Shell and configuration

| # | File | Why it exists | What it does | Connects to |
|---|---|---|---|---|
| 1 | `frontend/index.html` | The page the browser loads first. | Root element, Google fonts (Inter, Space Grotesk, IBM Plex Mono), title. | Loads `src/main.jsx`. |
| 2 | `frontend/package.json` (+ lock) | Dependencies and scripts. | React, Vite, Tailwind, framer-motion, `@xyflow/react` (canvas), Three.js and GSAP (landing reel), axios, Google OAuth; scripts `dev`, `build`, `test`. | npm. |
| 3 | `frontend/vite.config.js` | Build and test setup. | React and Tailwind plugins; vitest with jsdom and `src/test/setup.js`. | Reads `src/test/setup.js`. |
| 4 | `frontend/.env.example` | Documents the two variables. | `VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`. | Read by `src/config/env.js`. |
| 5 | `frontend/src/config/env.js` | Fail early if a variable is missing. | Reads and validates the `VITE_*` variables once. | **Used by:** `src/main.jsx`, `pages/Login.jsx`, `pages/Signup.jsx`. |
| 6 | `frontend/src/main.jsx` | App entry. | Wraps the app in the Google provider and the theme provider; sends the login cookie **only** to our own API; turns any API 401 into a `calliq:unauthorized` event. | **Uses:** `App.jsx`, `config/env.js`, `ui/index.jsx`. |
| 7 | `frontend/src/App.jsx` | The page switcher. | Checks `/api/auth/me` on load; restores the page from the hash after a refresh; applies the routing rules (Log in → dashboard if logged in, else login; Get Started → workflow if logged in, else signup); sends a 401 to the login page; draws the route wipe, loader, cursor and site header. | **Uses:** every page, `ui/Header.jsx`, `ui/Loader.jsx`, `ui/index.jsx`. |
| 8 | `frontend/src/index.css` | Global styles. | Imports Tailwind and the design tokens and exposes them as Tailwind colours. | **Uses:** `ui/tokens.css`. |
| 9 | `frontend/src/App.css` | Tailwind theme leftovers from the Vite template. | Not imported by the app. | n/a |
| 10 | `frontend/vercel.json` | Single-page apps need every path to serve `index.html`. | A rewrite rule for Vercel. | Deployment. |
| 11 | `frontend/eslint.config.js`, `frontend/.gitignore`, `frontend/README.md` | Lint rules, ignore rules, Vite's default readme. | Tooling only. | n/a |
| 12 | `frontend/public/favicon.svg`, `frontend/public/icons.svg` | Tab icon and an icon sprite. | Static files. | `favicon.svg` is referenced by the HTML shell. |
| 13 | `frontend/src/assets/hero.png`, `react.svg`, `vite.svg` | Leftover Vite template images. | Not used by the current pages. | n/a |

### C2. Design system (`frontend/src/ui/`)

Built so every page shares one editorial look (near-black, mono micro-text, hairline rules, corner brackets) instead of each page styling itself.

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `tokens.css` | One definition of colours, easings, grid and fonts. | CSS variables (`--bg`, `--accent`, `--expo` and so on), the paper "Lights on" palette, and shared CSS for brackets, pills, underline links, the cursor, the route wipe and auth fields. | **Used by:** `src/index.css`; every component uses its classes. |
| `theme.jsx` | Lights and Sound toggles need shared state. | Theme provider (dark or paper, saved in localStorage), the Sound toggle with soft UI ticks, and the reduced-motion and test-environment checks. | **Used by:** `ui/index.jsx` (re-exports), `main.jsx`. |
| `index.jsx` | Reusable pieces, so pages stay short. | `MonoLabel`, `Bracket`, `Counter`, `LiveClock`, `SplitText` (line-masked reveal), `Pill`, `UnderlineLink`, `CountUp`, `CustomCursor`, `useRouteWipe`. | **Uses:** `theme.jsx`. **Used by:** `App.jsx`, `main.jsx`, all pages, `Auth.jsx`, `Header.jsx`, `Loader.jsx`, `webgl/LandingStage.jsx`. |
| `Header.jsx` | One navigation for every page. | `SiteHeader` (four columns on a 24px rhythm; menu overlay on phones; hides on scroll down; Log in always highlighted), `AppBar` (48px bar inside the app) and `AppNav` (page links). | **Uses:** `ui/index.jsx`. **Used by:** `App.jsx`, `pages/DashboardPage.jsx`, `DialerPage.jsx`, `ResultsPage.jsx`. |
| `Loader.jsx` | A branded first impression. | The once-per-session `000 / 100` loader with expanding viewfinder brackets; waits for fonts. | **Uses:** `ui/index.jsx`. **Used by:** `App.jsx`. |
| `Auth.jsx` | Login and signup look identical. | `AuthShell` (420px bracketed column, drifting dots) and `Field` (underline input with an accent line on focus and a mono error). | **Used by:** `pages/Login.jsx`, `pages/Signup.jsx`. |

### C3. Landing reel (`frontend/src/webgl/`, loaded only on the landing page)

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `features.js` | The 7 cards need copy in one place. | Name, tag, description and card type for each card. | **Used by:** `Reel.js`, `LandingStage.jsx`. |
| `textures.js` | The cards are mock product screens, with no stock images. | Draws each card on a canvas: call transcript, waveform, score gauge, workflow, script, SMS thread, analytics. | **Used by:** `Reel.js`. |
| `shaders.js` | The look of the reel. | Vertex shader (edge bend) and fragment shader (RGB split and stretch on fast scroll, dimming off-centre cards). | **Used by:** `Reel.js`. |
| `Reel.js` | The Three.js scene. | A vertical reel driven by wheel, touch and arrow keys with one smoothed progress value, GSAP snapping, drifting particles, mouse parallax; pauses on a hidden tab; hands wheel scrolling back to the page after the last card. | **Uses:** `features.js`, `shaders.js`, `textures.js`. **Used by:** `LandingStage.jsx`. |
| `LandingStage.jsx` | The page-facing part. | Ghost title, HUD (counter, date, index list, description), hero headline and buttons, the full-screen card view (Close / Esc), and a plain-list fallback when WebGL or motion is unavailable. | **Uses:** `Reel.js`, `features.js`, `ui/index.jsx`. **Used by:** `pages/LandingPage.jsx`. |

### C4. Pages (`frontend/src/pages/`)

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `LandingPage.jsx` | The public front door. | Lazy-loads the WebGL stage, then the dashboard preview, features tabs, how it works, pricing, FAQ and footer. | **Uses:** `webgl/LandingStage.jsx`, `ui/index.jsx`. |
| `Login.jsx`, `Signup.jsx` | Authentication. | Email and Google sign-in and sign-up, inline mono errors; sends users to the dashboard (login) or workflow builder (signup). | **Uses:** `ui/Auth.jsx`, `config/env.js`. Calls `/api/auth/*`. |
| `DashboardPage.jsx` | See results at a glance. | Stat tiles with count-ups, recent calls with score and decision, follow-up queue, not-interested list, skeleton loaders. | **Uses:** `ui/Header.jsx`. Calls `GET /api/dashboard/stats`. |
| `WorkflowPage.jsx` | The workflow builder (the main screen). | Loads the node catalog, edits and saves graphs, holds the script and validates it live, enables Run only for a valid script, runs the workflow and follows the run. Responsive: node library strip, bottom sheet and single-column script editor on phones. | **Uses:** all of `src/workflow/*`. Calls `/api/workflows/*`. |
| `DialerPage.jsx` | The simple auto-dialer. | Upload a CSV, set the opening line and instructions, fire a campaign, watch lead statuses refresh every 3 s. | Calls `/api/voice/*`. |
| `ResultsPage.jsx` | Saved call results. | Stat tiles and a call list with a detail panel (summary, transcript, recording). | Calls `GET /api/voice/results`. |
| `OnboardingPage.jsx`, `CampaignPage.jsx` | The older campaign wizard. | Still reachable from the dashboard's "New campaign" buttons; largely replaced by the workflow builder and not yet restyled. | Used by `App.jsx`. |

### C5. Workflow builder pieces (`frontend/src/workflow/`)

| File | Why it exists | What it does | Connects to |
|---|---|---|---|
| `api.js` | Keep API calls out of components. | Workflow CRUD, run start and status, script validate, generate and test, lead upload. | **Used by:** `WorkflowPage.jsx`, `ConfigPanel.jsx`, `ScriptModal.jsx`. |
| `graph.js` | The canvas and the saved graph differ in shape. | Converts between canvas state and the stored graph; checks whether a connection is allowed. | **Used by:** `WorkflowPage.jsx`. |
| `presentation.js` | Look and form fields per node type. | Icons, category colours and tags, handle labels, and each node's settings form. Facts like outputs come from the backend catalog. | **Used by:** `CalliqNode.jsx`, `ConfigPanel.jsx`, `Palette.jsx`. |
| `CalliqNode.jsx` | One renderer for all nodes. | Hairline box with corner ticks, mono header, run status glyph and per-step counts, square handles. | **Uses:** `presentation.js`. **Used by:** `WorkflowPage.jsx`. |
| `Palette.jsx` | Add nodes to the canvas. | The node library: drag or tap to add; "coming soon" nodes are disabled. | **Uses:** `presentation.js`. |
| `ConfigPanel.jsx` | Configure a node. | The settings form for the selected node (right drawer on desktop, bottom sheet on phones), including CSV upload for the Upload List node. | **Uses:** `api.js`, `presentation.js`. |
| `RunPanel.jsx` | See what a run did. | The run log: each step's status, counts, errors. | **Used by:** `WorkflowPage.jsx`. |
| `ScriptModal.jsx` | The script editor. | Seven sections with a left index; Generate with AI; live preview with unknown `{{placeholders}}` in red; "Test with mock call". | **Uses:** `api.js`, `script.js`. |
| `script.js` | Editor helpers. | The empty-script shape and the preview helpers. | **Used by:** `WorkflowPage.jsx`, `ScriptModal.jsx`. |
| `workflow.css` | The builder's look and phone layout. | Mono controls, hairline nodes, live edges, drawer animation and the phone rules, scoped to `.wf-root`. | Imported by `WorkflowPage.jsx`. |
| `__fixtures__/catalog.json` | Tests need a catalog without the server. | A saved copy of the backend node catalog. | Used by frontend tests. |

---

## Part D. Tests

Run backend tests with `TEST_MONGO_URI` and `TEST_REDIS_URL` set (database and Redis tests are skipped otherwise); run frontend tests with `npm test` in `frontend/`.

### D1. Backend (`backend/tests/`)

| File | What it protects |
|---|---|
| `rulesEngine.test.js` | The decision table and its edge cases. |
| `callAnalysis.test.js` | LLM output validation and retries. |
| `callEligibility.test.js` | Calling hours, suppression, attempt caps, `TEST_PHONE_NUMBERS`. |
| `time.test.js`, `phone.test.js`, `csvLeads.test.js` | Timezone and DST, phone parsing, CSV validation. |
| `callPipeline.integration.test.js` | End-to-end decisions on a real database, including 10 concurrent deliveries (no double SMS). |
| `queue.integration.test.js` | Real Redis: dialing, the sweeper, de-duplication, retries. |
| `workflowCompile.test.js`, `workflowEngine.integration.test.js` | Graph validation and real workflow execution. |
| `twilio.test.js`, `sms.integration.test.js` | Signature check against Twilio's own library, SMS requests, delivery callbacks, STOP. |
| `script.test.js`, `scriptGenerator.test.js`, `workflowScript.http.test.js`, `vapiProvider.test.js` | Script validation and prompt, AI drafting with fake models, the HTTP rule that Run is refused without a valid script, per-lead filling for Vapi. |
| `phase5.test.js` | Vapi payload shapes, end reasons, LLM retry, the reconciler. |
| `dashboard.integration.test.js` | Dashboard numbers and per-user isolation. |
| `helpers/db.js` | Gives each test file its own database so files can run in parallel. |
| `helpers/script.js` | A ready-made valid script for tests. |

### D2. Frontend

| File | What it protects |
|---|---|
| `src/test/setup.js` | Fills in browser features jsdom lacks (ResizeObserver, element sizes) so the canvas mounts in tests. |
| `src/pages/WorkflowPage.test.jsx` | Run, run log, saved workflows, the script chip, the script editor, Run disabled without a script. |
| `src/pages/DashboardPage.test.jsx` | Metrics, decisions, follow-ups, the suppression list, failed requests. |
| `src/workflow/ConfigPanel.test.jsx`, `src/workflow/graph.test.js` | Node settings forms and graph conversion and connection rules. |
| `src/ui/ui.test.jsx` | Counter, brackets, split text, count-up, clock, the Lights toggle. |
| `src/webgl/stage.test.jsx` | The plain-list fallback and the Get Started and Log in callbacks. |

---

## Part E. Repository root and deployment

| File | Why it exists | What it does |
|---|---|---|
| `README.md` | The front page of the repo. | What it does, architecture diagram, setup, going live, security, compliance. |
| `docs/CODEBASE_GUIDE.md` | This file. | Explains every file and how they connect. |
| `render.yaml` | Reproducible deployment. | Render blueprint: the API service, a separate worker service, managed Redis. Secrets are entered in the Render dashboard. |
| `.gitignore` | Keeps secrets and installs out of git. | Ignores `node_modules`, `.env`, build output. |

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
