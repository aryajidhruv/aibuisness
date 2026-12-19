const config = require('../config/env');
// Zaruri packages ko import kar rahe hain
const express = require('express');
const { z } = require('zod');
const passport = require('passport');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { OAuth2Client } = require('google-auth-library');
const User = require('../Models/user');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const registerBody = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email: z.string().trim().toLowerCase().email('Enter a valid email').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});
const loginBody = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email').max(254),
  password: z.string().min(1, 'Password is required').max(128),
});
const firstIssue = (result) => result.error.issues[0].message;
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const generateTokenAndSetCookie = (user, res) => {
  const authToken = jwt.sign(
    { id: user._id },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.cookie('token', authToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: config.COOKIE_SAMESITE,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  return authToken;
};

// -------------------------------------------------------------------------
// Email + Password Signup
// -------------------------------------------------------------------------
router.post('/register', async (req, res) => {
  try {
    const parsed = registerBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: firstIssue(parsed) });
    const { name, email, password } = parsed.data;

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'Email already registered. Please log in.' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const newUser = await User.create({
      name,
      email,
      password: hashedPassword
    });

    console.log("Naya Email User Atlas cloud par save ho gaya! 🎉:", newUser.email);

    const authToken = generateTokenAndSetCookie(newUser, res);

    res.status(201).json({
      token: authToken,
      user: {
        id: newUser._id,
        name: newUser.name,
        email: newUser.email,
      },
    });

  } catch (error) {
    console.error("Email signup mein error aaya:", error);
    res.status(500).json({ message: 'Server error during registration' });
  }
});

// -------------------------------------------------------------------------
// Email + Password Login
// -------------------------------------------------------------------------
router.post('/login', async (req, res) => {
  try {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: firstIssue(parsed) });
    const { email, password } = parsed.data;

    const user = await User.findOne({ email });

    // Same message for unknown email, Google-only account, or wrong password
    // so the response doesn't reveal which accounts exist.
    const valid = user?.password && (await bcrypt.compare(password, user.password));
    if (!valid) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const authToken = generateTokenAndSetCookie(user, res);

    res.json({
      token: authToken,
      user: { id: user._id, name: user.name, email: user.email, avatar: user.avatar },
    });
  } catch (error) {
    console.error('Email login error:', error.message);
    res.status(500).json({ message: 'Server error during login' });
  }
});

// -------------------------------------------------------------------------
// Google Login — Frontend SDK se aaya token
// -------------------------------------------------------------------------
router.post('/google', async (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({ message: 'Google token is required' });
    }

    // ✅ Token verify karo
    const ticket = await googleClient.verifyIdToken({
      idToken: token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    const googleId = payload.sub;

    let user = await User.findOne({ googleId });

    if (!user) {
      user = await User.create({
        googleId,
        name: payload.name,
        email: payload.email,
        avatar: payload.picture,
        accessToken: req.body.accessToken || null,
        refreshToken: req.body.refreshToken || null
      });
      console.log("✅ Naya user registered (Signup):", user.email);
    } else {
      if (req.body.accessToken) user.accessToken = req.body.accessToken;
      if (req.body.refreshToken) user.refreshToken = req.body.refreshToken;
      await user.save();
      console.log("✅ Purana user logged in:", user.email);
    }

    const authToken = generateTokenAndSetCookie(user, res);

    res.json({
      token: authToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        avatar: user.avatar,
      },
    });

  } catch (error) {
    // ✅ Full error message print hoga terminal mein
    console.error('❌ Google token verification failed:', error.message);
    res.status(401).json({ 
      message: 'Invalid Google token', 
      detail: error.message  // ✅ Frontend pe bhi aayega
    });
  }
});

// -------------------------------------------------------------------------
// Passport Google Redirect
// -------------------------------------------------------------------------
router.get(
  '/google',
  passport.authenticate('google', {
    scope: [
      'profile',
      'email'
    ],
    accessType: 'offline',
    prompt: 'select_account'
  })
);

// -------------------------------------------------------------------------
// Google Callback
// -------------------------------------------------------------------------
router.get(
  '/google/callback',
  passport.authenticate('google', { session: false, failureRedirect: '/login' }),
  async (req, res) => {
    try {
      const user = req.user;

      if (!user) {
        return res.redirect(`${process.env.CLIENT_URL}/dashboard`);
      }

      const dbUser = await User.findById(user._id);
      if (dbUser) {
        if (user.accessToken) dbUser.accessToken = user.accessToken;
        if (user.refreshToken) dbUser.refreshToken = user.refreshToken;
        await dbUser.save();
      }

      generateTokenAndSetCookie(user, res);
      res.redirect(`${process.env.CLIENT_URL}/dashboard`);

    } catch (error) {
      console.error("❌ Callback mein dikkat aayi:", error.message);
      res.redirect(`${process.env.CLIENT_URL}/login?error=auth_failed`);
    }
  }
);

// -------------------------------------------------------------------------
// Route: Check if user is logged in via cookie
// -------------------------------------------------------------------------
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password');
    if (!user) return res.status(404).json({ message: 'User not found' });
    generateTokenAndSetCookie(user, res); // sliding session: every visit extends the login by another 7 days
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// -------------------------------------------------------------------------
// Logout
// -------------------------------------------------------------------------
router.get('/logout', (req, res) => {
  res.clearCookie('token', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: config.COOKIE_SAMESITE });
  res.json({ message: "Logged out successfully!" });
});

module.exports = router;