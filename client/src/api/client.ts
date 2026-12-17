// Axios API client with JWT refresh interceptor
// Does NOT auto-redirect on 401 — lets components handle auth failure gracefully
// This prevents the display page from being redirected away while the socket is connected

import axios from 'axios';
import { useAuthStore } from '../store/auth-store';
import { LOGOUT_NOTICE_KEY, SESSION_ENDED_NOTICE } from '../auth/session-notice';

const API_BASE = '/api'; // Uses Vite proxy in dev

export const apiClient = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor — attach JWT token
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

function clearAuthAndSignal() {
  localStorage.removeItem('token');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('user');
  // Signal auth failure via a custom event — components listen and decide
  window.dispatchEvent(new CustomEvent('auth:expired'));
}

// One refresh at a time: concurrent 401s wait for the same refresh request.
let refreshInFlight: Promise<string> | null = null;

function refreshAccessToken(refreshToken: string): Promise<string> {
  if (!refreshInFlight) {
    refreshInFlight = apiClient
      .post('/auth/refresh', { refreshToken })
      .then(({ data }) => {
        localStorage.setItem('token', data.token);
        localStorage.setItem('refreshToken', data.refreshToken);
        // Update auth store so subsequent requests use the new token
        useAuthStore.getState().updateToken(data.token, data.refreshToken);
        return data.token as string;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

// Response interceptor — auto-refresh on 401
// On refresh failure: clear tokens but do NOT redirect — just reject the promise.
// The calling component (e.g. useSocket, login page) decides what to do.
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const url: string = originalRequest?.url || '';
    // A 401 from the auth endpoints themselves must never trigger another refresh
    // (a rejected refresh would otherwise refresh itself in an endless loop).
    const isAuthEndpoint = url.includes('/auth/refresh') || url.includes('/auth/login');

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;

      const refreshToken = localStorage.getItem('refreshToken');
      if (!refreshToken) {
        // No refresh token available — clear auth state
        clearAuthAndSignal();
        return Promise.reject(error);
      }

      try {
        const token = await refreshAccessToken(refreshToken);
        originalRequest.headers.Authorization = `Bearer ${token}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        // Refresh failed (expired, or the session was ended server-side) — clear auth state.
        // When the server ended the session and the socket notice was missed, explain why
        // on the login page (a more specific socket notice, if any, overwrites this one).
        const code = (refreshError as { response?: { data?: { code?: string } } })?.response?.data?.code;
        if (code === 'SESSION_ENDED') {
          sessionStorage.setItem(LOGOUT_NOTICE_KEY, SESSION_ENDED_NOTICE);
        }
        clearAuthAndSignal();
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  },
);

export default apiClient;