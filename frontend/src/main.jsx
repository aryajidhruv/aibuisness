import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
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

ReactDOM.createRoot(document.getElementById('root')).render(
  <GoogleOAuthProvider clientId={env.VITE_GOOGLE_CLIENT_ID}>
      <App />
    </GoogleOAuthProvider>
)