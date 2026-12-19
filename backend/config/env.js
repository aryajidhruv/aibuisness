// Validated, typed configuration. Fails fast with a readable list of problems.
require('dotenv').config({ quiet: true });
const { z } = require('zod');

const required = z.string().trim().min(1, 'is required');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5001),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    MONGO_URI: required,
    JWT_SECRET: z.string().min(16, 'must be at least 16 characters'),
    // Frontend and API on different sites (e.g. Vercel + Render) need 'none'; same-site deployments keep 'lax'
    COOKIE_SAMESITE: z.enum(['lax', 'none', 'strict']).default('lax'),
    CLIENT_URL: z.string().url(),
    PUBLIC_BASE_URL: z.string().url(),

    GOOGLE_CLIENT_ID: required,
    GOOGLE_CLIENT_SECRET: required,
    GOOGLE_CALLBACK_URL: z.string().url(),

    VAPI_API_KEY: z.string().optional(),
    VAPI_ASSISTANT_ID: z.string().optional(),
    VAPI_PHONE_NUMBER_ID: z.string().optional(),
    VAPI_WEBHOOK_SECRET: z.string().optional(),

    // Telephony: "mock" simulates calls (no cost, no network); "vapi" places real calls
    TELEPHONY_PROVIDER: z.enum(['mock', 'vapi']).default('mock'),
    MOCK_CALL_DELAY_MS: z.coerce.number().int().min(0).default(1500),
    // Real calls always respect calling hours; the mock ignores them unless this is true
    ENFORCE_CALLING_HOURS_IN_MOCK: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    // SMS: "mock" logs only; "twilio" sends real texts
    SMS_PROVIDER: z.enum(['mock', 'twilio']).default('mock'),
    TWILIO_ACCOUNT_SID: z.string().optional(),
    TWILIO_AUTH_TOKEN: z.string().optional(),
    TWILIO_FROM_NUMBER: z.string().optional(),
    TWILIO_MESSAGING_SERVICE_SID: z.string().optional(),
    // Developer testing only: these numbers can be called repeatedly, at any hour (comma separated, E.164)
    TEST_PHONE_NUMBERS: z.string().optional(),
    // Transcript scoring uses any OpenAI-compatible chat API. Defaults to OpenAI; for Google Gemini use
    // LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai and a Gemini model name.
    LLM_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
    LLM_MODEL: z.string().min(1).default('gpt-4o-mini'),
    LLM_API_KEY: z.string().optional().transform((v) => v || undefined),
    // Optional: "Generate with AI" in the script editor uses Claude when this is set (else the LLM_* model above)
    ANTHROPIC_API_KEY: z.string().optional().transform((v) => v || undefined),
    ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-5'),
    OPENAI_API_KEY: z.string().optional().transform((v) => v || undefined),

    // Job queue (BullMQ on Redis)
    REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
    QUEUE_NAME: z.string().regex(/^[\w-]+$/).default('calls'),
    // Run the worker inside the API process. In production prefer a separate worker service (RUN_WORKER=false on the API).
    RUN_WORKER: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(5),
    CALLS_PER_SECOND: z.coerce.number().int().min(1).default(5),
    SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).default(30000),
    DIAL_ATTEMPTS: z.coerce.number().int().min(1).default(3),
    DIAL_BACKOFF_MS: z.coerce.number().int().min(100).default(30000),

    // Workflow runs
    WORKFLOW_CONCURRENCY: z.coerce.number().int().min(1).default(2),
    WORKFLOW_CALL_TIMEOUT_MS: z.coerce.number().int().min(1000).default(600000), // how long a Voice Call step waits for results

    // Business rules
    MAX_FOLLOW_UPS: z.coerce.number().int().min(0).default(3),
    MAX_CALL_ATTEMPTS: z.coerce.number().int().min(1).default(3),
    CALLING_START_HOUR: z.coerce.number().int().min(0).max(23).default(10),
    CALLING_END_HOUR: z.coerce.number().int().min(1).max(24).default(19),

    // Defaults used when a CSV row has no country code / timezone
    DEFAULT_COUNTRY: z.string().length(2).toUpperCase().default('IN'),
    DEFAULT_TIMEZONE: z.string().default('Asia/Kolkata'),
  })
  .superRefine((env, ctx) => {
    if (env.TELEPHONY_PROVIDER === 'vapi') {
      for (const key of ['VAPI_API_KEY', 'VAPI_ASSISTANT_ID', 'VAPI_PHONE_NUMBER_ID']) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'is required when TELEPHONY_PROVIDER=vapi' });
      }
    }
    if (env.SMS_PROVIDER === 'twilio') {
      for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN']) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'is required when SMS_PROVIDER=twilio' });
      }
      if (!env.TWILIO_FROM_NUMBER && !env.TWILIO_MESSAGING_SERVICE_SID) {
        ctx.addIssue({ code: 'custom', path: ['TWILIO_FROM_NUMBER'], message: 'TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID is required when SMS_PROVIDER=twilio' });
      }
    }
    if (env.NODE_ENV === 'production' && env.TELEPHONY_PROVIDER === 'vapi' && !env.VAPI_WEBHOOK_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['VAPI_WEBHOOK_SECRET'], message: 'is required in production when TELEPHONY_PROVIDER=vapi' });
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

module.exports = Object.freeze({ ...parsed.data, isProd: parsed.data.NODE_ENV === 'production' });
