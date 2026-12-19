const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const passport = require('passport');
const pinoHttp = require('pino-http');
const mongoose = require('mongoose');
const { queueHealth } = require('./queue');

const config = require('./config/env');
const logger = require('./lib/logger');
require('./config/passport'); // registers the Google strategy

const { globalLimiter, authLimiter } = require('./middleware/rateLimit');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth');
const leadRoutes = require('./routes/leads');
const voiceRoutes = require('./routes/voice');
const dashboardRoutes = require('./routes/dashboard');
const workflowRoutes = require('./routes/workflows');
const smsRoutes = require('./routes/sms');

const app = express();

// Behind Render/Railway's proxy: needed for correct client IPs (rate limiting) and secure cookies
if (config.isProd) app.set('trust proxy', 1);

app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));
app.use(helmet());

// Browsers may only call us from the configured frontend. Requests without an
// Origin header (Vapi webhooks, curl) are not browser requests and carry no cookies.
const allowedOrigins = [config.CLIENT_URL, ...(config.isProd ? [] : ['http://localhost:5173'])];
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin)),
    credentials: true,
  })
);

app.use(globalLimiter);
// Twilio posts form-encoded bodies and signs them; this router parses its own body, so it is mounted before the JSON parser
app.use('/api/sms', smsRoutes);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(passport.initialize());

app.get('/api/health', async (req, res) => {
  const dbUp = mongoose.connection.readyState === 1;
  const queueUp = await queueHealth();
  // Only the database makes the service unhealthy; a down queue degrades (calls can't be scheduled) but pages still load
  res.status(dbUp ? 200 : 503).json({ status: dbUp && queueUp ? 'ok' : 'degraded', db: dbUp ? 'up' : 'down', queue: queueUp ? 'up' : 'down' });
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/google', authLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/voice', voiceRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/workflows', workflowRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
