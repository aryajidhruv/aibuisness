import React, { useState } from 'react';
import { GoogleLogin } from '@react-oauth/google';
import axios from 'axios';
import { env } from '../config/env.js';
import { AuthShell, Field } from '../ui/Auth.jsx';
import { MonoLabel, Pill, UnderlineLink } from '../ui';

const Login = ({ navigate }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleEmailLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await axios.post(`${env.VITE_API_BASE_URL}/api/auth/login`, { email, password }, { withCredentials: true });
      navigate('dashboard');
    } catch (err) {
      console.error('Email Login Error:', err);
      setError(err.response?.data?.message || 'Invalid email or password');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSuccess = async (credentialResponse) => {
    try {
      await axios.post(`${env.VITE_API_BASE_URL}/api/auth/google`, { token: credentialResponse.credential }, { withCredentials: true });
      navigate('dashboard');
    } catch (err) {
      console.error('Backend authentication error:', err);
      setError('Could not reach the server. Login failed.');
    }
  };

  return (
    <AuthShell
      title={'Welcome\nback.'}
      subtitle="Sign in to manage your calls"
      footer={
        <MonoLabel>
          No account?{' '}
          <UnderlineLink onClick={() => navigate('signup')}><MonoLabel active>Sign up</MonoLabel></UnderlineLink>
        </MonoLabel>
      }
    >
      <div className="mb-8" style={{ width: 320, maxWidth: '100%', minHeight: 44 }}>
        <GoogleLogin
          onSuccess={handleGoogleSuccess}
          onError={() => setError('Google login failed. Please try again.')}
          theme="filled_black"
          size="large"
          text="signin_with"
          shape="rectangular"
          width="320"
        />
      </div>

      <MonoLabel className="block mb-6">Or continue with email</MonoLabel>

      <form onSubmit={handleEmailLogin}>
        <Field label="Email address" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
        <Field label="Password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        {error && <p role="alert" className="ds-err mb-4">{error}</p>}
        <Pill type="submit" disabled={loading} className="w-full">{loading ? 'Signing in' : 'Sign in'}</Pill>
      </form>
    </AuthShell>
  );
};

export default Login;
