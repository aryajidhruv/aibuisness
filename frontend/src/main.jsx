import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import { ThemeProvider } from './ui'
import './index.css'
// 1. Google ki library se Provider ko import kiya
import { GoogleOAuthProvider } from '@react-oauth/google'
import { env } from './config/env.js'
import axios from 'axios'

// Send the auth cookie to our own API only (never to third-party webhook URLs).
const API_ORIGIN = env.VITE_API_BASE_URL || 'http://localhost:5001'
axios.interceptors.request.use((config) => {
  if ((config.url || '').startsWith(API_ORIGIN)) config.withCredentials = true
  return config
})

// A 401 from our API (outside the login calls themselves) means the session is gone: tell the app
axios.interceptors.response.use((res) => res, (err) => {
  const url = err.config?.url || ''
  if (err.response?.status === 401 && url.startsWith(API_ORIGIN) && !/\/api\/auth\/(login|register|google|me|logout)/.test(url)) {
    window.dispatchEvent(new Event('calliq:unauthorized'))
  }
  return Promise.reject(err)
})

ReactDOM.createRoot(document.getElementById('root')).render(
  <GoogleOAuthProvider clientId={env.VITE_GOOGLE_CLIENT_ID}>
      <ThemeProvider><App /></ThemeProvider>
    </GoogleOAuthProvider>
)