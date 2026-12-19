# CallIQ codebase guide

Every tracked file, what it does, and why it exists. Paths are relative to the repo root.

## 1. The life of one call (read this first)

1. **Upload.** The user uploads a CSV (`routes/leads.js` → `controllers/leadController.js` → `services/csvLeads.js` → `services/leadService.js`). Rows are validated and phone numbers normalised; bad rows come back in a report; good rows become `Lead` documents.
2. **Start.** Either a campaign (`routes/voice.js` run-campaign) or a workflow run (`routes/workflows.js` → `queue/` → `services/workflow/engine.js`) puts one `dial` job per lead into Redis.
3. **Dial.** The worker (`queue/worker.js` → `queue/dialProcessor.js`) checks eligibility (`services/callEligibility.js`: not suppressed, calling hours, attempt caps), then asks the call provider (`services/providers/vapiCallProvider.js` or the mock) to place the call.
4. **Finish.** Vapi calls back `POST /api/voice/vapi-webhook` (`routes/voice.js`, verified by `middleware/vapiWebhook.js`). If the webhook is lost, `queue/sweeper.js` asks Vapi directly. Both paths call `completionFromVapi` and then `handleCallCompleted` (`services/providers/index.js`).
5. **Analyse.** For a connected call, `services/callAnalysis.js` asks the configured LLM (Google Gemini by default, any OpenAI-compatible model) for strict JSON and validates it with zod.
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
| `callAnalysis.js` | Sends the transcript to the configured LLM (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`; Gemini by default), validates the JSON with zod, retries rate-limit and server errors once. Never guesses: bad output becomes an `analysis_failed` record. |
| `script.js` | The structured call script: shape, the "is it complete?" check (AI disclosure, questions, closings, placeholders), placeholder filling, the prompt the voice AI follows, and the offline mock-call simulation. A workflow cannot run without a ready script. |
| `scriptGenerator.js` | "Generate with AI": drafts every script section from the business info using Claude (or the configured Gemini/OpenAI-compatible model). Always ends with an AI disclosure. |
| `callEligibility.js` | "May we call this lead right now?" — suppression list, hours, attempts, already in flight. Numbers in `TEST_PHONE_NUMBERS` skip the suppression, schedule and hours checks (never the in-flight check), so a developer can test their own phone again and again. |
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

A React 18 + Vite single-page app. There is no URL router: `App.jsx` keeps the current page in state and mirrors private pages in the URL hash (`#/workflow`), so a refresh keeps you where you were while a fresh visit starts on the landing page.

### Configuration and shell
| File | What / why |
|---|---|
| `package.json` | Dependencies (React, Vite, Tailwind, framer-motion, `@xyflow/react`, Three.js, GSAP, axios, Google OAuth) and scripts (`dev`, `build`, `test`). |
| `vite.config.js` | Vite plugins (React, Tailwind) and the vitest setup (jsdom, `src/test/setup.js`). |
| `index.html` | The HTML shell; loads the Google fonts (Inter, Space Grotesk, IBM Plex Mono). |
| `eslint.config.js` | Lint rules. |
| `vercel.json` | Rewrites every path to `index.html` so the single-page app works on Vercel. |
| `.env.example` | The two variables the app reads: `VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`. |
| `.gitignore`, `README.md` | Ignore rules; Vite's default readme (the real docs are the root README and this guide). |
| `public/favicon.svg`, `public/icons.svg` | Browser tab icon and an icon sprite from the Vite template. |
| `src/assets/hero.png`, `react.svg`, `vite.svg` | Leftover Vite template images, not used by the current pages. |
| `src/main.jsx` | App entry. Wraps the app in the Google OAuth provider and the theme provider, sends the login cookie only to our own API, and turns any API 401 into a "session ended" event. |
| `src/App.jsx` | Chooses which page to show, runs the first "am I logged in?" check, restores the page after a refresh, applies the Log in / Get Started routing rules, draws the route wipe, loader, cursor and site header. |
| `src/config/env.js` | Reads and validates the `VITE_*` variables once at startup. |
| `src/index.css` | Global CSS: imports Tailwind and the design tokens and exposes them as Tailwind colours. |
| `src/App.css` | Tailwind theme leftovers from the Vite template; not imported by the app. |
| `src/test/setup.js` | Test setup: fills in browser features jsdom lacks (ResizeObserver, element sizes) so the canvas can mount in tests. |

### Design system — `src/ui/`
Built so every page shares one editorial look (near-black, mono micro-text, hairline rules, corner brackets) instead of each page styling itself.
| File | What / why |
|---|---|
| `tokens.css` | The colours, easings, grid and fonts as CSS variables; the paper ("Lights on") palette; and the shared CSS for brackets, pills, underline links, the cursor, the route wipe and auth fields. |
| `index.jsx` | Small reusable pieces: `MonoLabel`, `Bracket`, `Counter`, `LiveClock`, `SplitText` (line-masked reveal), `Pill`, `UnderlineLink`, `CountUp`, `CustomCursor`, and `useRouteWipe`. |
| `theme.jsx` | The Lights and Sound toggles (saved in localStorage), soft UI ticks, and the reduced-motion and test-environment checks. |
| `Header.jsx` | The fixed four-column site header with the mobile menu overlay, the 48px in-app bar (`AppBar`) and the in-app page links (`AppNav`). |
| `Loader.jsx` | The once-per-session `000 / 100` loader. |
| `Auth.jsx` | The shared frame and underline input fields for the login and signup pages. |
| `ui.test.jsx` | Tests for the counter, brackets, split text, count-up, clock and the Lights toggle. |

### Landing reel (WebGL) — `src/webgl/`
Loaded only on the landing page so the dashboard and builder stay small.
| File | What / why |
|---|---|
| `Reel.js` | The Three.js scene: a vertical reel of 7 cards driven by wheel, touch and arrow keys, snapping with GSAP, drifting particles, RGB-split on fast scroll, pausing when the tab is hidden. |
| `shaders.js` | The vertex shader (edge bend) and fragment shader (colour split, stretch, dimming off-centre cards). |
| `textures.js` | Draws each card's mock UI (transcript, waveform, score gauge, workflow, script, SMS, analytics) onto a canvas. No image files. |
| `features.js` | The title, tag, description and card type for each of the 7 cards. |
| `LandingStage.jsx` | The page-facing part: ghost title, HUD, index list, hero headline and buttons, full-screen card view, and the plain-list fallback when WebGL or motion is unavailable. |
| `stage.test.jsx` | Tests the fallback list and that the buttons call the routing callbacks. |

### Pages — `src/pages/`
| File | What / why |
|---|---|
| `LandingPage.jsx` | The public page: the lazy WebGL stage, then dashboard preview, features, how it works, pricing, FAQ and footer. |
| `Login.jsx`, `Signup.jsx` | Email and Google sign-in and sign-up, with inline mono error messages. |
| `DashboardPage.jsx` | Stat tiles with count-ups, recent calls with score and decision, upcoming follow-ups, the not-interested list. Reads `/api/dashboard/stats`. (+ `DashboardPage.test.jsx`) |
| `WorkflowPage.jsx` | The workflow builder: loads the node catalog, edits and saves graphs, holds the call script, checks it live, and runs the workflow and follows the run. (+ `WorkflowPage.test.jsx`) |
| `DialerPage.jsx` | The simple auto-dialer: upload a CSV, set the opening line and instructions, fire a campaign, watch lead statuses. |
| `ResultsPage.jsx` | Saved call results with a detail panel (summary, transcript, recording). |
| `OnboardingPage.jsx`, `CampaignPage.jsx` | The older campaign wizard. Still reachable from the dashboard's "New campaign" buttons but largely replaced by the workflow builder, and not yet restyled. |

### Workflow builder pieces — `src/workflow/`
| File | What / why |
|---|---|
| `api.js` | Every workflow, script and upload API call in one place. |
| `graph.js` | Converts between canvas state and the saved graph, and checks whether a connection is allowed. (+ `graph.test.js`) |
| `presentation.js` | How each node type looks (icon, colour, handle labels) and its settings form fields. Facts about a node come from the backend catalog, not from here. |
| `CalliqNode.jsx` | One renderer for every node on the canvas: hairline box, mono header, run status and counts. |
| `Palette.jsx` | The node library (left sidebar on desktop, a strip on phones). "Coming soon" nodes are shown but disabled. |
| `ConfigPanel.jsx` | The settings form for the selected node (right drawer on desktop, bottom sheet on phones). (+ `ConfigPanel.test.jsx`) |
| `RunPanel.jsx` | The run log: each step's input, output and errors. |
| `ScriptModal.jsx` | The call-script editor: business info, opening line with the required AI disclosure, pitch, questions, objections, closing, rules, "Generate with AI", live preview, "Test with mock call". |
| `script.js` | The empty-script shape and the preview helpers that highlight unknown `{{placeholders}}`. |
| `workflow.css` | The builder's look and its phone layout, scoped to `.wf-root`. |
| `__fixtures__/catalog.json` | A saved copy of the backend node catalog used by the tests. |


## 5. Environment variables at a glance

Backend (`backend/.env`, see `backend/.env.example`): database and auth (`MONGO_URI`, `JWT_SECRET`, `CLIENT_URL`, `GOOGLE_*`, `COOKIE_SAMESITE`), queue (`REDIS_URL`, `RUN_WORKER`), providers (`TELEPHONY_PROVIDER`, `SMS_PROVIDER`, `VAPI_*`, `TWILIO_*`, `PUBLIC_BASE_URL`), scoring and drafting LLM (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `ANTHROPIC_API_KEY`), calling rules (`CALLING_START_HOUR`, `CALLING_END_HOUR`) and testing (`TEST_PHONE_NUMBERS`). Frontend (`frontend/.env`): `VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`.
