# CallIQ codebase guide

Every tracked file, what it does, and why it exists. Paths are relative to the repo root.

## 1. The life of one call (read this first)

1. **Upload.** The user uploads a CSV (`routes/leads.js` → `controllers/leadController.js` → `services/csvLeads.js` → `services/leadService.js`). Rows are validated and phone numbers normalised; bad rows come back in a report; good rows become `Lead` documents.
2. **Start.** Either a campaign (`routes/voice.js` run-campaign) or a workflow run (`routes/workflows.js` → `queue/` → `services/workflow/engine.js`) puts one `dial` job per lead into Redis.
3. **Dial.** The worker (`queue/worker.js` → `queue/dialProcessor.js`) checks eligibility (`services/callEligibility.js`: not suppressed, calling hours, attempt caps), then asks the call provider (`services/providers/vapiCallProvider.js` or the mock) to place the call.
4. **Finish.** Vapi calls back `POST /api/voice/vapi-webhook` (`routes/voice.js`, verified by `middleware/vapiWebhook.js`). If the webhook is lost, `queue/sweeper.js` asks Vapi directly. Both paths call `completionFromVapi` and then `handleCallCompleted` (`services/providers/index.js`).
5. **Analyse.** For a connected call, `services/callAnalysis.js` asks gpt-4o-mini for strict JSON and validates it with zod.
6. **Decide.** `services/rulesEngine.js` (pure functions) turns the score/outcome into an action. `services/callPipeline.js` stores the `Call`, writes a `Decision` with its reason, updates the `Lead`, fills `NotInterested` when needed, and sends an SMS (`services/providers/twilioSmsProvider.js` or the mock) exactly once.
7. **Follow up.** The 30-second sweeper (`queue/sweeper.js`) finds leads whose `nextCallAt` is due and enqueues new dial jobs.
8. **Observe.** `routes/dashboard.js` aggregates everything for the dashboard page. Twilio delivery receipts and STOP replies arrive at `routes/sms.js`.

When the call was placed by a **workflow**, step 6 is "record only": the downstream canvas nodes (Score Filter, Send SMS, Schedule Follow-up, …) make the decision instead.

## 2. Repository root

| File | What / why |
|---|---|
| `README.md` | Project overview, architecture diagram, setup, deployment, security, compliance. |
| `render.yaml` | Render blueprint: API service, separate worker service, managed Redis. Secrets are entered in the dashboard. |
| `.gitignore` | Keeps `node_modules`, `.env`, build output out of git (secrets must never be committed). |
| `docs/CODEBASE_GUIDE.md` | This file. |

## 3. Backend (`backend/`)

### Entry points and configuration
| File | What / why |
|---|---|
| `index.js` | Starts the HTTP server, connects MongoDB, optionally starts the queue worker inside the same process (`RUN_WORKER`), shuts down gracefully. |
| `worker.js` | Starts only the worker (`npm run worker`) — how production runs it as its own service. |
| `app.js` | Builds the Express app: logging, helmet, CORS, rate limits, body parsers, route mounting, `/api/health`, error handling. Separate from `index.js` so it can be loaded without listening. |
| `config/env.js` | Reads and validates every environment variable with zod; the app refuses to boot with a clear message if something required is missing. The single place config comes from. |
| `config/passport.js` | Google OAuth login strategy. |
| `.env.example` | Documents every variable (no real secrets). |
| `package.json` | Dependencies and scripts (`start`, `dev`, `worker`, `test`). |
| `.gitignore` | Backend-specific ignores (notably `.env`). |

### Models (MongoDB collections) — `Models/`
| File | What / why |
|---|---|
| `user.js` | Accounts (email/password or Google). |
| `lead.js` | One customer: phone (E.164), timezone, status, score, attempts, follow-up count, `nextCallAt`, and bookkeeping that makes call processing idempotent. |
| `call.js` | One finished call: outcome, transcript, recording, and the validated analysis (score, reason, callback time, do-not-call, language). |
| `decision.js` | Audit log: what we decided after a call and **why**, plus SMS state. Its unique `callId` is the idempotency key that makes duplicate webhooks harmless. |
| `notInterested.js` | The suppression list. Anyone here is never called again. |
| `campaign.js` | The script/prompt/language a set of calls uses, so follow-ups reuse the original script. |
| `workflow.js` | A saved canvas graph (nodes, edges, per-node config). |
| `workflowRun.js` | One execution of a workflow: per-step input/output/error logs and persisted state so a run can resume. |

### Routes (HTTP API) — `routes/`
| File | What / why |
|---|---|
| `auth.js` | Register, login, Google login, logout, `/me`. Sets the httpOnly JWT cookie. |
| `leads.js` | CSV upload and lead listing. |
| `voice.js` | Campaign launch, Vapi webhook, call results. |
| `workflows.js` | Node catalog, workflow CRUD, validate, run, run status. |
| `dashboard.js` | Aggregated metrics: calls, interested rate, follow-ups, SMS sent, not-interested list. |
| `sms.js` | Twilio status callbacks and inbound replies (STOP opt-out). Signature-verified. |

### Middleware — `middleware/`
| File | What / why |
|---|---|
| `auth.js` | `requireAuth`: validates the JWT cookie, attaches `req.user`. |
| `vapiWebhook.js` | Checks the `x-vapi-secret` header in constant time so only Vapi can post results. |
| `twilioWebhook.js` | Rejects requests without a valid Twilio signature. |
| `rateLimit.js` | Global, auth, and campaign-launch limiters. |
| `upload.js` | Multer config: memory storage, 2 MB, CSV only. |
| `errorHandler.js` | `AppError`, 404 handler, and a single error formatter so internals never leak. |

### Controllers and libs
| File | What / why |
|---|---|
| `controllers/leadController.js` | Handles CSV upload requests and lead listing responses. |
| `lib/logger.js` | pino logger with sensitive headers redacted. |
| `lib/phone.js` | Parses/normalises phone numbers to E.164 (libphonenumber). |
| `lib/time.js` | Timezone helpers: "what hour is it for this lead", moving a time into calling hours, DST-safe. |
| `lib/serializers.js` | Shapes database documents into API responses. |
| `lib/twilioSignature.js` | Computes/verifies Twilio's HMAC-SHA1 request signature. |

### Services (the business logic) — `services/`
| File | What / why |
|---|---|
| `rulesEngine.js` | **The decision table**, as pure functions: score bands, follow-up timing, retry/unreachable, caps. Easy to test, no database. |
| `callPipeline.js` | Applies a decision safely: records call, writes the `Decision`, updates the lead, suppresses, sends SMS once. All idempotent. |
| `callAnalysis.js` | Calls gpt-4o-mini on the transcript, validates the JSON with zod, retries transient failures. |
| `script.js` | The structured call script: shape, the "is it complete?" check (AI disclosure, questions, closings, placeholders), placeholder filling, the prompt the voice AI follows, and the offline mock-call simulation. A workflow cannot run without a ready script. |
| `scriptGenerator.js` | "Generate with AI": drafts every script section from the business info using Claude (or the configured Gemini/OpenAI-compatible model). Always ends with an AI disclosure. |
| `callEligibility.js` | "May we call this lead right now?" — suppression list, hours, attempts, already in flight. |
| `csvLeads.js` | Parses CSV, validates every row, builds the bad-row report. |
| `leadService.js` | Imports validated leads without creating duplicates on re-upload. |
| `smsTemplates.js` | Default SMS texts; appends the "Reply STOP" opt-out line. |
| `providers/index.js` | Chooses real vs mock providers from config and exposes `handleCallCompleted`. |
| `providers/vapiCallProvider.js` | Places calls via Vapi, fetches a call (for reconciliation), maps Vapi end reasons and payloads to our model. |
| `providers/mockCallProvider.js` | Simulated calls with 8 scenarios, for free offline demos and tests. |
| `providers/twilioSmsProvider.js` | Real SMS via Twilio's REST API with friendly error mapping. |
| `providers/mockSmsProvider.js` | Logs SMS instead of sending. |
| `workflow/catalog.js` | Defines each node type (ready vs "coming soon"), its handles and config schema; the frontend palette is generated from it. |
| `workflow/compile.js` | Validates a graph (cycles, orphans, missing prerequisites) and orders it topologically. |
| `workflow/nodes.js` | The executor for each ready node (upload, call, score, filter, SMS, follow-up, not-interested, if/else). |
| `workflow/engine.js` | Runs a compiled graph, routing leads per output handle, logging every step, resuming after a crash. |

### Queue and scheduling — `queue/`
| File | What / why |
|---|---|
| `connection.js` | Shared Redis connection settings. |
| `index.js` | Creates the BullMQ queues, enqueue helpers, deterministic job ids, health check, timeouts. |
| `worker.js` | The BullMQ workers (dial jobs, sweep job, workflow runs) and the repeating 30 s sweep. |
| `dialProcessor.js` | Handles one dial job: eligibility → place call → mark lead; retries with backoff on provider errors. |
| `sweeper.js` | Finds due follow-ups and enqueues them; reconciles calls whose webhook never arrived; fails calls stuck for 30 min. |

### Tests — `tests/`
| File | What it protects |
|---|---|
| `rulesEngine.test.js` | The decision table and edge cases. |
| `callAnalysis.test.js` | LLM output validation and retries. |
| `callEligibility.test.js` | Calling hours, suppression, attempt caps. |
| `time.test.js`, `phone.test.js`, `csvLeads.test.js` | Timezone/DST, phone parsing, CSV validation. |
| `callPipeline.integration.test.js` | End-to-end decisions on a real database, including duplicate/concurrent deliveries (no double SMS). |
| `queue.integration.test.js` | Real Redis: dialing, sweeper, de-duplication, retries. |
| `workflowCompile.test.js`, `workflowEngine.integration.test.js` | Graph validation and real workflow execution. |
| `twilio.test.js`, `sms.integration.test.js` | Signature check vs Twilio's own library, SMS provider requests, delivery callbacks, STOP, opt-out error. |
| `script.test.js`, `scriptGenerator.test.js`, `workflowScript.http.test.js`, `vapiProvider.test.js` | Script validation and prompt, AI drafting with fake Claude/Gemini, the HTTP rules (Run refused without a valid script), per-lead filling and model preservation for Vapi. |
| `phase5.test.js` | Vapi payload shapes, end reasons, LLM retry, the reconciler. |
| `dashboard.integration.test.js` | Dashboard numbers and per-user isolation. |
| `helpers/db.js` | Gives each test file its own database so parallel files can't interfere. |

## 4. Frontend (`frontend/`)

| File | What / why |
|---|---|
| `index.html`, `vite.config.js`, `package.json`, `eslint.config.js` | Vite app shell, build/test config, dependencies, lint rules. |
| `vercel.json` | Single-page-app routing on Vercel. |
| `.env.example`, `.gitignore`, `README.md` | Frontend env template, ignores, Vite's default readme. |
| `src/main.jsx` | App entry; configures axios to send cookies only to the API origin. |
| `src/App.jsx` | Top-level page switching and the initial "am I logged in?" check. |
| `src/config/env.js` | Validates the frontend's `VITE_*` variables at startup and exports them. |
| `src/index.css`, `src/App.css` | Global styles; `index.css` imports the design tokens and maps them into Tailwind. |
| `src/ui/tokens.css` | Design tokens (colours, easings, grid, fonts), the "lights on" paper palette and the shared component CSS (bracket, pill, underline link, cursor, route wipe, auth fields). |
| `src/ui/index.jsx` | Reusable pieces: MonoLabel, Bracket, Counter, LiveClock, SplitText, Pill, UnderlineLink, CountUp, CustomCursor and the route-wipe hook. |
| `src/ui/theme.jsx` | Lights (dark/paper) and Sound toggles, saved in localStorage, plus reduced-motion and test-environment checks. |
| `src/ui/Header.jsx` | The fixed four-column site header with mobile overlay menu, and the 48px in-app bar. |
| `src/ui/Loader.jsx` | The once-per-session `000 / 100` loader with expanding viewfinder brackets. |
| `src/ui/Auth.jsx` | Shared shell and underline fields for login and signup. (+ `ui.test.jsx`) |
| `src/webgl/` | The landing reel, loaded only on the landing route: `Reel.js` (Three.js scene, input, snapping, particles), `shaders.js` (bend, RGB split, stretch), `textures.js` (mock UI drawn to canvas), `features.js` (the 7 cards' copy), `LandingStage.jsx` (HUD, ghost title, info view, and the plain-list fallback). (+ `stage.test.jsx`) |
| `src/workflow/workflow.css` | The builder skin (mono controls, hairline nodes, live edges, drawer), scoped to `.wf-root`. |
| `src/pages/LandingPage.jsx` | The landing page: the lazy WebGL stage on top, then the dashboard preview, features, how it works, pricing, FAQ and footer. |
| `src/pages/Login.jsx`, `Signup.jsx` | Authentication screens (email and Google). |
| `src/pages/DashboardPage.jsx` | Metrics, recent calls with score/decision, upcoming follow-ups, not-interested list. (+ `.test.jsx`) |
| `src/pages/WorkflowPage.jsx` | The workflow canvas orchestrator: load catalog, edit, save, validate, run. (+ `.test.jsx`) |
| `src/pages/OnboardingPage.jsx`, `CampaignPage.jsx`, `DialerPage.jsx`, `ResultsPage.jsx` | The older campaign flow (upload, launch, results). Still works but largely superseded by the workflow builder. |
| `src/workflow/api.js` | All workflow API calls in one place. |
| `src/workflow/graph.js` | Converts between canvas state and the saved graph; validates connections. (+ test) |
| `src/workflow/presentation.js` | Icons and the config form definition per node type. |
| `src/workflow/CalliqNode.jsx` | How a node looks on the canvas. |
| `src/workflow/Palette.jsx` | Sidebar of draggable nodes ("coming soon" ones are disabled). |
| `src/workflow/ScriptModal.jsx` | The script editor: business info, opening line (with required AI disclosure), pitch, ordered questions, objection pairs, closings, rules, "Generate with AI", live preview and "Test with mock call". |
| `src/workflow/script.js` | Empty-script shape and preview helpers used by the editor. |
| `src/workflow/ConfigPanel.jsx` | The settings form for the selected node. (+ test) |
| `src/workflow/RunPanel.jsx` | Shows a run's per-step input, output and errors. |
| `src/workflow/__fixtures__/catalog.json` | Snapshot of the backend node catalog used by tests. |
| `src/test/setup.js` | Test environment setup (jsdom). |
