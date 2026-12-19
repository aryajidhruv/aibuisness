# CallIQ — AI calling agent that decides what happens next

Upload a customer list. An AI voice agent calls each person. An LLM reads the transcript and returns a strict JSON verdict
(`score`, `reason`, `callback_time`, `do_not_call`, `language`). A rules engine turns that verdict into the next step — follow-up call,
SMS, or "never call again" — and records **why** every time. You can also compose the whole flow as a graph on a canvas and press **Run**.

> Portfolio project. Real calls need your own Vapi and Twilio accounts and an LLM key (Google Gemini by default, any OpenAI-compatible model works); everything also runs offline with the built-in **mock** providers.

## What it does

| Call result | Next step |
|---|---|
| score ≥ 60 | schedule a follow-up: the customer's own `callback_time` if given, else +2 days (score ≥ 80) or +3 days (60–79) |
| 31–59 | send an SMS, stop calling |
| ≤ 30 | move to **not interested** (separate table, never called again) |
| `do_not_call: true` | not interested, whatever the score |
| no answer / busy / voicemail | SMS "we'll call later", retry next day, max 3 attempts, then `unreachable` |

Always enforced: calls only **10:00–19:00 in the lead's timezone**, nobody in `not_interested` is ever dialled, follow-ups are capped per lead (default 3), and each decision stores its human-readable reason.

## The product in five steps

1. **Sign in** with email or Google.
2. **Build a workflow** on a canvas: Upload List → Voice Call → Score Lead → Interested Filter → follow-up or SMS.
3. **Write the call script** (the *Script* step in the builder): business info, an opening line that says it is an AI, pitch, ordered questions, objection replies, closing and rules. Use `{{name}}` / `{{company}}` placeholders, let AI draft it, preview it, and test it with a mock call. **Run stays disabled until the script is valid**, and the server enforces this too.
4. **Run.** The AI phones each lead; every call is scored and the rules above decide the next step.
5. **Watch the dashboard**: calls, interest rate, follow-ups, SMS, the not-interested list.

The frontend is an editorial dark UI (mono micro-text, corner brackets, a Three.js reel on the landing page, a Lights on/off theme) and the workflow builder works on phones.

## Architecture

```mermaid
flowchart LR
  UI[React + React Flow + Three.js<br/>landing, dashboard, workflow canvas] -->|REST, cookie auth| API[Express API]
  API --> DB[(MongoDB<br/>leads, calls, decisions,<br/>not_interested, workflows, runs)]
  API -->|enqueue| Q[(Redis / BullMQ)]
  Q --> W[Worker]
  W -->|sweeper every 30s:<br/>who is due?| DB
  W -->|dial| V[Vapi voice call]
  V -->|end-of-call webhook<br/>secret-verified| API
  W -.->|reconcile lost webhooks| V
  API --> LLM[LLM (Gemini by default)<br/>transcript → JSON, zod-validated]
  API --> R{Rules engine<br/>pure functions}
  R -->|apply, idempotent| DB
  R -->|SMS| T[Twilio]
  T -->|status + STOP webhooks<br/>signature-verified| API
  W --> WF[Workflow engine<br/>topological run of the canvas graph]
```

Design choices worth knowing:

- **MongoDB is the source of truth for "who is due".** The scheduler is a repeatable 30-second sweep that enqueues dial jobs with deterministic ids, so a lead can't be queued twice and nothing is lost if Redis is wiped.
- **Rules are pure functions** (`services/rulesEngine.js`) — the decision table is unit-tested without a database.
- **Idempotent by construction.** A unique key per decision, an atomic claim before sending an SMS, and `lastProcessedCallId` mean webhook retries, duplicates and crashes can't double-text or double-schedule. A test fires 10 concurrent deliveries.
- **LLM output is never trusted.** It is parsed with zod; malformed output becomes an `analysis_failed` record, never a guess.
- **Provider interfaces.** `TELEPHONY_PROVIDER=mock|vapi` and `SMS_PROVIDER=mock|twilio`. The mock call provider has 8 scenarios (interested, hostile, voicemail, …).
- **Workflow engine.** The saved React Flow graph is compiled (validated, topologically sorted) and executed for real. Leads are routed per output handle, each step logs input/output/error, and runs resume from persisted state.

## Workflow nodes

Ready: Upload List, Voice Call, Score Lead, Score Filter, Send SMS, Schedule Follow-up, Move to Not Interested, If/Else.
Shown as "coming soon": Schedule trigger, Push to CRM, Slack Alert, Personalize Message, Enrich Lead, Webhook, Tag Filter, Split Segment, Classify Lead.
(CRM/Slack/Webhook take user-supplied URLs and need SSRF protection first — deliberately deferred.)

## Testing with your own phone

Put your number in `TEST_PHONE_NUMBERS` (comma separated, E.164) in `backend/.env`. Those numbers skip the "already suppressed", "scheduled for later" and calling-hours checks, so you can call yourself again and again. They still can't be called twice at the same time. Set `TELEPHONY_PROVIDER=vapi` for a real call.

## Run it locally

Needs Node 20+, MongoDB, Redis.

```bash
# backend
cd backend && cp .env.example .env     # fill MONGO_URI, JWT_SECRET, CLIENT_URL, PUBLIC_BASE_URL, GOOGLE_*
npm install
npm run dev                            # API + embedded worker on :5001, mock calls and SMS

# frontend
cd frontend && npm install && npm run dev   # http://localhost:5173
```

With the defaults nothing external is called: upload a CSV (`name,phone[,timezone]`), build a workflow (or use a campaign), and watch mock calls flow through scoring and decisions. The CSV importer validates every row (E.164 normalisation, duplicates, timezone) and returns a bad-row report.

### Tests

```bash
cd backend  && TEST_MONGO_URI=mongodb://127.0.0.1:27017/calliq_test TEST_REDIS_URL=redis://127.0.0.1:6379 npm test
cd frontend && npm test
```
Database and Redis tests are skipped unless those variables are set. Each test file uses its own database.

## Going live (real calls and SMS)

1. **Vapi**: create an assistant and buy/import a phone number. Set `TELEPHONY_PROVIDER=vapi`, `VAPI_API_KEY`, `VAPI_ASSISTANT_ID`, `VAPI_PHONE_NUMBER_ID`. In the assistant's *Server URL* use `https://<api>/api/voice/vapi-webhook` with the header `x-vapi-secret: <VAPI_WEBHOOK_SECRET>`.
2. **Scoring LLM**: set `LLM_API_KEY` (and `LLM_BASE_URL`, `LLM_MODEL`; the defaults point at Google Gemini's OpenAI-compatible API). `OPENAI_API_KEY` still works as a fallback. Optionally set `ANTHROPIC_API_KEY` to draft call scripts with Claude.
3. **Twilio**: set `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER` (or a messaging service). Point the number's incoming-message webhook at `https://<api>/api/sms/twilio-inbound`. `PUBLIC_BASE_URL` must be the exact public URL — signatures are verified against it.
   Trial accounts can text only verified numbers and prefix messages; sending to India needs DLT registration.

### Deployment

- **Frontend → Vercel**: root `frontend/`, build `npm run build`, env `VITE_API_BASE_URL=https://<api>`. `vercel.json` handles SPA routing.
- **API + worker → Render** with [`render.yaml`](render.yaml) (API, separate worker, managed Redis). Database on MongoDB Atlas.
- Because the frontend and API are on different sites, set `COOKIE_SAMESITE=none` (HTTPS only) and make `CLIENT_URL` exactly the Vercel origin. Update the Google OAuth redirect URI to the API's public callback.
- Check `GET /api/health` → `{status, db, queue}`.

## Security

Secrets only in env (validated at boot, never committed; `.env` is git-ignored) · helmet · strict CORS to `CLIENT_URL` · rate limits (global, auth, campaign launch) · zod validation on every body · JWT in an httpOnly cookie · Vapi webhook shared-secret (constant-time compare) · Twilio webhook signature verification · structured logs with secrets redacted · CSV upload limited to 2 MB, `.csv` only · tenant isolation on every query.

## Compliance — read before calling real people

This software can place real phone calls and send SMS. You are responsible for lawful use.

- **Do-Not-Call / DND.** The app keeps its own suppression list (`not_interested`) and honours `do_not_call` and SMS `STOP` replies. It does **not** check national registries. In India, scrub numbers against the **TRAI NCPR / DND** registry and use registered telemarketing channels; in the US, the **National DNC Registry** and TCPA consent rules apply; the UK has TPS/CTPS. Only call people who gave you a lawful basis to contact them.
- **Calling hours.** Calls are limited to 10:00–19:00 in the lead's timezone (configurable via `CALLING_START_HOUR` / `CALLING_END_HOUR`). Local law may be stricter (for example, India restricts promotional calls to 09:00–21:00 and US rules start at 08:00 and end at 21:00 — check yours).
- **AI disclosure.** Say at the start of every call that the caller is an AI assistant (the Voice Call node's first-message hint reminds you). Several jurisdictions require disclosure of automated/AI voices, and call recording needs consent where applicable (Vapi's recording-consent plan).
- **SMS.** Every promotional text should identify the sender and include opt-out wording; "Reply STOP to opt out." is appended automatically. Carriers require sender/template registration in some countries (India DLT).
- **Data.** Phone numbers and transcripts are personal data: store the minimum, set a retention period, and honour deletion requests.

*This is engineering documentation, not legal advice.*

## Repository map

```
aibuisness/
├── README.md                this file
├── render.yaml              Render blueprint (API, worker, Redis)
├── docs/CODEBASE_GUIDE.md   every file explained: what it does and why it exists
├── backend/                 Express API, queue worker, rules, workflow engine, tests
│   ├── Models/              MongoDB collections (user, lead, call, decision, workflow, ...)
│   ├── routes/              HTTP endpoints (auth, leads, voice, workflows, dashboard, sms)
│   ├── services/            rules engine, call pipeline, LLM analysis, script, providers, workflow engine
│   ├── queue/               BullMQ queues, dial processor, sweeper, worker
│   ├── middleware/ lib/     auth, webhooks, rate limits, phone/time helpers
│   └── tests/               unit and integration tests
└── frontend/                React + Vite app
    └── src/
        ├── pages/           landing, login, signup, dashboard, workflow, dialer, results
        ├── ui/              design system (tokens, header, loader, shared components)
        ├── webgl/           the Three.js landing reel
        └── workflow/        canvas pieces: nodes, palette, settings, script editor
```

For the full file-by-file explanation, read **[docs/CODEBASE_GUIDE.md](docs/CODEBASE_GUIDE.md)**.
