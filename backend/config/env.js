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
    CLIENT_URL: z.string().url(),
    PUBLIC_BASE_URL: z.string().url(),

    GOOGLE_CLIENT_ID: required,
    GOOGLE_CLIENT_SECRET: required,
    GOOGLE_CALLBACK_URL: z.string().url(),

    VAPI_API_KEY: required,
    VAPI_ASSISTANT_ID: required,
    VAPI_PHONE_NUMBER_ID: required,
    VAPI_WEBHOOK_SECRET: z.string().optional(),

    // Defaults used when a CSV row has no country code / timezone
    DEFAULT_COUNTRY: z.string().length(2).toUpperCase().default('IN'),
    DEFAULT_TIMEZONE: z.string().default('Asia/Kolkata'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.VAPI_WEBHOOK_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['VAPI_WEBHOOK_SECRET'], message: 'is required in production' });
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
