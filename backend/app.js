const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const passport = require('passport');
const pinoHttp = require('pino-http');
const mongoose = require('mongoose');

const config = require('./config/env');
const logger = require('./lib/logger');
require('./config/passport'); // registers the Google strategy

const { globalLimiter, authLimiter } = require('./middleware/rateLimit');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth');
const leadRoutes = require('./routes/leads');
const voiceRoutes = require('./routes/voice');
const dashboardRoutes = require('./routes/dashboard');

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
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(passport.initialize());

app.get('/api/health', (req, res) => {
  const dbUp = mongoose.connection.readyState === 1;
  res.status(dbUp ? 200 : 503).json({ status: dbUp ? 'ok' : 'degraded', db: dbUp ? 'up' : 'down' });
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/google', authLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/voice', voiceRoutes);
app.use('/api/dashboard', dashboardRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
