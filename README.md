<div align="center">

# CallIQ

### An AI calling agent that decides what happens next.

Upload a customer list. An AI voice agent calls each person.<br/>
An LLM scores the conversation. A rules engine picks the next step, and records **why**.

![Node](https://img.shields.io/badge/Node-20%2B-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-47A248?logo=mongodb&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-BullMQ-DC382D?logo=redis&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?logo=threedotjs&logoColor=white)
![Tests](https://img.shields.io/badge/tests-158%20backend%20%7C%2044%20frontend-brightgreen)

[Features](#-what-it-does) ·
[Architecture](#-architecture) ·
[Run locally](#-run-it-locally) ·
[Go live](#-going-live) ·
[Security](#-security) ·
[Codebase guide](docs/CODEBASE_GUIDE.md)

</div>

> **Portfolio project.** Real calls need your own Vapi and Twilio accounts and an LLM key (Google Gemini by default; any OpenAI-compatible model works). Everything also runs **offline** with the built-in mock providers, so you can try it for free.

---

## ✨ What it does

After every call, the transcript goes to an LLM that must answer in strict JSON:

```json
{ "score": 72, "reason": "Asked about pricing, wants a demo", "callback_time": null, "do_not_call": false, "language": "en" }
```

Then plain, tested code (no AI) decides the next step:

| Call result | Next step |
|---|---|
| **score ≥ 60** | Schedule a follow-up: the customer's own `callback_time` if given, else **+2 days** (score ≥ 80) or **+3 days** (60-79) |
| **31 - 59** | Send an SMS, then stop calling |
| **≤ 30** | Move to **not interested** (separate table, never called again) |
| **`do_not_call: true`** | Not interested, whatever the score |
| **No answer / busy / voicemail** | SMS "we'll call later", retry next day, max 3 attempts, then `unreachable` |

**Always enforced:**

- 🕙 Calls only **10:00-19:00 in the lead's own timezone**
- 🚫 Nobody in `not_interested` is ever dialled
- 🔁 Follow-ups are capped per lead (default 3)
- 📝 Every decision stores its human-readable reason

---

## 🧭 The product in five steps

| | Step | What happens |
|---|---|---|
| 1 | **Sign in** | Email or Google. |
| 2 | **Build a workflow** | Drag nodes on a canvas: *Upload List → Voice Call → Score Lead → Interested Filter → follow-up or SMS*. |
| 3 | **Write the call script** | Business info, an opening line that says it is an AI, pitch, ordered questions, objection replies, closing and rules. Use `{{name}}` and `{{company}}`, let AI draft it, preview it, test it with a mock call. **Run stays disabled until the script is valid**, and the server enforces this too. |
| 4 | **Run** | The AI phones each lead; every call is scored and the rules decide what happens next. |
| 5 | **Watch the dashboard** | Calls, interest rate, follow-ups, SMS sent, the not-interested list. |

The frontend is an editorial dark UI: mono micro-text, corner brackets, a Three.js reel on the landing page and a Lights on/off theme. The workflow builder also works on phones.

---

## 🏗 Architecture

```mermaid
flowchart LR
  UI["React + React Flow + Three.js<br/>landing, dashboard, workflow canvas"] -->|"REST, cookie auth"| API[Express API]
  API --> DB[("MongoDB<br/>leads, calls, decisions,<br/>not_interested, workflows, runs")]
  API -->|enqueue| Q[("Redis / BullMQ")]
  Q --> W[Worker]
  W -->|"sweeper every 30s:<br/>who is due?"| DB
  W -->|dial| V[Vapi voice call]
  V -->|"end-of-call webhook<br/>secret-verified"| API
  W -.->|reconcile lost webhooks| V
  API --> LLM["LLM (Gemini by default)<br/>transcript to JSON, zod-validated"]
  API --> R{"Rules engine<br/>pure functions"}
  R -->|"apply, idempotent"| DB
  R -->|SMS| T[Twilio]
  T -->|"status + STOP webhooks<br/>signature-verified"| API
  W --> WF["Workflow engine<br/>topological run of the canvas graph"]
```

### Design choices worth knowing

| Choice | Why |
|---|---|
| **MongoDB is the source of truth for "who is due"** | A repeatable 30-second sweep enqueues dial jobs with deterministic ids. A lead can't be queued twice, and nothing is lost if Redis is wiped. |
| **Rules are pure functions** | `services/rulesEngine.js` has no database calls, so the whole decision table is unit-tested. |
| **Idempotent by construction** | A unique key per decision, an atomic claim before sending an SMS, and `lastProcessedCallId` mean retries, duplicates and crashes can't double-text. A test fires 10 concurrent deliveries. |
| **LLM output is never trusted** | It is parsed with zod. Malformed output becomes an `analysis_failed` record, never a guess. |
| **Provider interfaces** | `TELEPHONY_PROVIDER=mock\|vapi` and `SMS_PROVIDER=mock\|twilio`. The mock caller has 8 scenarios (interested, hostile, voicemail...). |
| **Real workflow engine** | The saved graph is compiled (validated, topologically sorted) and executed. Leads are routed per output handle, each step logs input, output and error, and runs resume from saved state. |

---

## 🧩 Workflow nodes

| Status | Nodes |
|---|---|
| ✅ **Ready** | Upload List · Voice Call · Score Lead · Score Filter · Interested Filter · Send SMS · Schedule Follow-up · Move to Not Interested · If/Else |
| 🕓 **Coming soon** | Schedule trigger · Push to CRM · Slack Alert · Personalize Message · Enrich Lead · Webhook · Tag Filter · Split Segment · Classify Lead |

> CRM, Slack and Webhook take user-supplied URLs, so they need protection against server-side request forgery first. That is deliberately deferred.

---

## 🚀 Run it locally

Needs **Node 20+**, **MongoDB** and **Redis**.

```bash
# backend
cd backend && cp .env.example .env     # fill MONGO_URI, JWT_SECRET, CLIENT_URL, PUBLIC_BASE_URL, GOOGLE_*
npm install
npm run dev                            # API + embedded worker on :5001, mock calls and SMS

# frontend (new terminal)
cd frontend && npm install && npm run dev   # http://localhost:5173
```

With the defaults nothing external is called. Upload a CSV (`name,phone[,timezone]`), build a workflow, and watch mock calls flow through scoring and decisions. The importer validates every row (E.164 phone format, duplicates, timezone) and returns a bad-row report.

<details>
<summary><b>📱 Testing with your own phone</b></summary>

<br/>

Put your number in `TEST_PHONE_NUMBERS` (comma separated, E.164) in `backend/.env`. Those numbers skip the "already suppressed", "scheduled for later" and calling-hours checks, so you can call yourself again and again. They still can't be called twice at the same time. Set `TELEPHONY_PROVIDER=vapi` for a real call.

</details>

<details>
<summary><b>🧪 Running the tests</b></summary>

<br/>

```bash
cd backend  && TEST_MONGO_URI=mongodb://127.0.0.1:27017/calliq_test TEST_REDIS_URL=redis://127.0.0.1:6379 npm test
cd frontend && npm test
```

Database and Redis tests are skipped unless those variables are set. Each test file uses its own database.

</details>

---

## 🌍 Going live

Real calls and SMS.

<details>
<summary><b>1. Vapi (voice)</b></summary>

<br/>

Create an assistant and buy or import a phone number. Set `TELEPHONY_PROVIDER=vapi`, `VAPI_API_KEY`, `VAPI_ASSISTANT_ID`, `VAPI_PHONE_NUMBER_ID`. In the assistant's *Server URL* use `https://<api>/api/voice/vapi-webhook` with the header `x-vapi-secret: <VAPI_WEBHOOK_SECRET>`.

</details>

<details>
<summary><b>2. Scoring LLM</b></summary>

<br/>

Set `LLM_API_KEY` (and `LLM_BASE_URL`, `LLM_MODEL`; the defaults point at Google Gemini's OpenAI-compatible API). `OPENAI_API_KEY` still works as a fallback. Optionally set `ANTHROPIC_API_KEY` to draft call scripts with Claude.

</details>

<details>
<summary><b>3. Twilio (SMS)</b></summary>

<br/>

Set `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER` (or a messaging service). Point the number's incoming-message webhook at `https://<api>/api/sms/twilio-inbound`. `PUBLIC_BASE_URL` must be the exact public URL, because signatures are verified against it.

Trial accounts can text only verified numbers and prefix messages. Sending to India needs DLT registration.

</details>

### Deployment

| Part | Where | Notes |
|---|---|---|
| **Frontend** | Vercel | Root `frontend/`, build `npm run build`, env `VITE_API_BASE_URL=https://<api>`. `vercel.json` handles SPA routing. |
| **API + worker** | Render | Use [`render.yaml`](render.yaml): API, separate worker, managed Redis. |
| **Database** | MongoDB Atlas | |

Because the frontend and API are on different sites, set `COOKIE_SAMESITE=none` (HTTPS only), make `CLIENT_URL` exactly the Vercel origin, and update the Google OAuth redirect URI to the API's public callback. Check `GET /api/health`, which returns `{status, db, queue}`.

---

## 🔒 Security

| Area | What is done |
|---|---|
| **Secrets** | Only in env, validated at boot, never committed (`.env` is git-ignored) |
| **HTTP** | helmet, strict CORS to `CLIENT_URL`, rate limits (global, auth, campaign launch) |
| **Input** | zod validation on every body; CSV limited to 2 MB, `.csv` only |
| **Sessions** | JWT in an httpOnly cookie |
| **Webhooks** | Vapi shared secret (constant-time compare); Twilio signature verification |
| **Data** | Tenant isolation on every query; logs have secrets redacted |

---

## ⚖️ Compliance: read before calling real people

This software can place real phone calls and send SMS. You are responsible for lawful use.

- **Do-Not-Call / DND.** The app keeps its own suppression list (`not_interested`) and honours `do_not_call` and SMS `STOP` replies. It does **not** check national registries. In India, scrub numbers against the **TRAI NCPR / DND** registry; in the US, the **National DNC Registry** and TCPA consent rules apply; the UK has TPS/CTPS. Only call people you have a lawful basis to contact.
- **Calling hours.** Limited to 10:00-19:00 in the lead's timezone (configurable with `CALLING_START_HOUR` / `CALLING_END_HOUR`). Local law may differ; check yours.
- **AI disclosure.** Say at the start of every call that the caller is an AI assistant. Several jurisdictions require it, and call recording needs consent where applicable.
- **SMS.** Promotional texts should identify the sender and include opt-out wording ("Reply STOP to opt out." is appended automatically). Some countries need sender or template registration (India DLT).
- **Data.** Phone numbers and transcripts are personal data: store the minimum, set a retention period, and honour deletion requests.

*This is engineering documentation, not legal advice.*

---

## 🗂 Repository map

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
