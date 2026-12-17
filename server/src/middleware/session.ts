// Live-session guard for reception users.
// JWTs are stateless, so a reception session ended server-side (logout, idle timeout,
// takeover from another device, deactivation) is detected by comparing the token's
// session version with users.session_version. Other roles pass straight through.

import type { Request, Response, NextFunction } from 'express';
import { getSessionState } from '../services/user.service.js';
import { NotFoundError, UnauthorizedError } from '../utils/errors.js';

export async function requireLiveSession(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth || req.auth.role !== 'reception') {
    return next();
  }

  try {
    const state = await getSessionState(req.auth.userId);
    if (!state.active || (req.auth.sv ?? 0) !== state.sessionVersion) {
      return next(new UnauthorizedError('Sessão terminada', 'SESSION_ENDED'));
    }
    next();
  } catch (error) {
    // Account deleted → the session is over. Any other failure (e.g. a database blip) is a
    // server error and must not log every receptionist out.
    if (error instanceof NotFoundError) {
      return next(new UnauthorizedError('Sessão terminada', 'SESSION_ENDED'));
    }
    next(error);
  }
}
