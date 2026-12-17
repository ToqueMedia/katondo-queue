// Auth routes — login, refresh, logout

import { Router } from 'express';
import { z } from 'zod';
import * as authService from '../services/auth.service.js';
import * as userService from '../services/user.service.js';
import { authMiddleware } from '../middleware/auth.js';
import { isAppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { io } from '../index.js';
import { emitSessionEnded } from '../services/idle-session.service.js';

const router = Router();

const loginSchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
  browserStationId: z.number().int().nullable().optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { username, password, browserStationId } = loginSchema.parse(req.body);
    const { previousSessionEnded, ...result } = await authService.login(username, password, browserStationId);
    // Station was still bound on another device: tell that device its session is over.
    if (previousSessionEnded) {
      emitSessionEnded(io, result.user.id, 'takeover');
    }
    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: error.errors });
    }
    if (isAppError(error)) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    logger.error('Login error', { module: 'auth', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/auth/refresh
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = refreshSchema.parse(req.body);
    const result = await authService.refreshToken(refreshToken);
    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation failed', details: error.errors });
    }
    if (isAppError(error)) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    logger.error('Refresh error', { module: 'auth', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/auth/logout
router.post('/logout', authMiddleware, async (req, res) => {
  try {
    // Only reception holds a station. A stale token (session already ended by idle
    // timeout or by a login on another device) must not release the new session's station.
    if (req.auth?.role === 'reception') {
      const outcome = await userService.endReceptionSession(req.auth.userId, 'logout', {
        expectedVersion: req.auth.sv ?? 0,
        requireNoActiveTicket: true,
      });
      // A ticket still called / in service keeps the station bound (as the panel does).
      if (!outcome.ended && outcome.activeTicket) {
        return res.status(409).json({
          error: `Conclua ou descarte a senha ${outcome.activeTicket.number} antes de sair.`,
          code: 'ACTIVE_TICKET',
        });
      }
    }
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    // The account no longer exists: nothing left to release.
    if (isAppError(error) && error.statusCode === 404) {
      return res.json({ message: 'Logged out successfully' });
    }
    logger.error('Logout error', { module: 'auth', error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;