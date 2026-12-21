import React, { useState } from 'react';
import { GoogleLogin } from '@react-oauth/google';
import axios from 'axios';
import { env } from '../config/env.js';
import { AuthShell, Field } from '../ui/Auth.jsx';
import { MonoLabel, Pill, UnderlineLink } from '../ui';

const Signup = ({ navigate }) => {
  const [formData, setFormData] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleEmailSignup = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await axios.post(`${env.VITE_API_BASE_URL}/api/auth/register`, formData, {
        withCredentials: true
      });
      console.log('User registered:', res.data);
      navigate('workflow');
    } catch (err) {
      setError(err.response?.data?.message || 'Signup failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSuccess = async (credentialResponse) => {
    try {
      await axios.post(`${env.VITE_API_BASE_URL}/api/auth/google`, {
        token: credentialResponse.credential,
      }, { withCredentials: true });
      navigate('workflow');
    } catch (error) {
      setError('Google signup failed. Please try again.');
    }
  };

  return (
    <AuthShell
      title={'Create your\naccount.'}
      subtitle="Join CallIQ to automate your outreach"
      footer={
        <MonoLabel>
          Already have an account?{' '}
          <UnderlineLink onClick={() => navigate('login')}><MonoLabel active>Log in</MonoLabel></UnderlineLink>
        </MonoLabel>
      }
    >
      <div className="mb-8" style={{ width: 320, maxWidth: '100%', minHeight: 44 }}>
        <GoogleLogin
          onSuccess={handleGoogleSuccess}
          onError={() => setError('Google signup failed. Please try again.')}
          theme="filled_black"
          size="large"
          text="signup_with"
          shape="rectangular"
          width="320"
        />
      </div>

      <MonoLabel className="block mb-6">Or sign up with email</MonoLabel>

      <form onSubmit={handleEmailSignup}>
        <Field label="Full name" name="name" type="text" required value={formData.name} onChange={handleChange} placeholder="Your name" />
        <Field label="Email address" name="email" type="email" required value={formData.email} onChange={handleChange} placeholder="name@company.com" />
        <Field label="Password" name="password" type="password" required minLength={6} value={formData.password} onChange={handleChange} placeholder="••••••••" />
        {error && <p role="alert" className="ds-err mb-4">{error}</p>}
        <Pill type="submit" disabled={loading} className="w-full">{loading ? 'Creating account' : 'Create account'}</Pill>
      </form>
    </AuthShell>
  );
};

export default Signup;
