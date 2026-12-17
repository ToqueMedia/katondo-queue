// Auth service — login, JWT generation, bcrypt hashing

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { db } from '../db/connection.js';
import { users, type User } from '../db/schema.js';
import { env } from '../config/env.js';
import { UnauthorizedError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { endReceptionSession } from './user.service.js';
import type { AuthResponse, UserRole, JwtPayload } from '../types/index.js';
import type { StringValue } from 'ms';

const SALT_ROUNDS = 12;

export async function login(
  username: string,
  password: string,
  browserStationId?: number | null,
): Promise<AuthResponse & { previousSessionEnded: boolean }> {
  let user = await db.query.users.findFirst({
    where: eq(users.username, username),
  });

  if (!user || !user.active) {
    throw new UnauthorizedError('Invalid credentials');
  }

  const passwordValid = await bcrypt.compare(password, user.passwordHash);
  if (!passwordValid) {
    throw new UnauthorizedError('Invalid credentials');
  }

  // Reception still bound to a station opened on another device: release it and end the
  // old session (takeover), unless a ticket is still being handled there.
  let previousSessionEnded = false;
  if (user.role === 'reception' && user.stationId && browserStationId !== user.stationId) {
    const outcome = await endReceptionSession(user.id, 'takeover', { requireNoActiveTicket: true });
    if (!outcome.ended) {
      const ticketLabel = outcome.activeTicket ? `a senha ${outcome.activeTicket.number}` : 'uma senha';
      throw new ValidationError(
        `Tem ${ticketLabel} em atendimento noutro posto. Conclua-a nesse dispositivo ou peça a um administrador para libertar o posto.`
      );
    }
    previousSessionEnded = true;
    user = (await db.query.users.findFirst({ where: eq(users.id, user.id) }))!;
  }

  const { token, refreshToken } = signTokens(user);

  logger.info('User logged in', { module: 'auth', userId: user.id, role: user.role, previousSessionEnded });

  return {
    token,
    refreshToken,
    user: {
      id: user.id,
      username: user.username,
      role: user.role as UserRole,
      areaId: user.areaId ?? null,
      stationId: user.stationId ?? null,
    },
    previousSessionEnded,
  };
}

export async function refreshToken(oldRefreshToken: string): Promise<{ token: string; refreshToken: string }> {
  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(oldRefreshToken, env.jwtSecret) as JwtPayload;
  } catch {
    throw new UnauthorizedError('Invalid refresh token');
  }

  // Verify user still exists, is active and the session was not ended server-side
  const user = await db.query.users.findFirst({
    where: eq(users.id, decoded.userId),
  });

  if (!user || !user.active) {
    throw new UnauthorizedError('User no longer active');
  }

  if ((decoded.sv ?? 0) !== user.sessionVersion) {
    throw new UnauthorizedError('Sessão terminada', 'SESSION_ENDED');
  }

  return signTokens(user);
}

type TokenUser = Pick<User, 'id' | 'username' | 'role' | 'areaId' | 'stationId'> & { sessionVersion?: number };

function signTokens(user: TokenUser): { token: string; refreshToken: string } {
  const payload: JwtPayload = {
    userId: user.id,
    username: user.username,
    role: user.role as UserRole,
    areaId: user.areaId ?? null,
    stationId: user.stationId ?? null,
    sv: user.sessionVersion ?? 0,
  };

  // Display and dispenser devices stay open 24h — JWT must not expire quickly (set to 10 years).
  // Other roles (reception, admin, root) get short-lived tokens with refresh.
  const tokenExpiry = (user.role === 'display' || user.role === 'dispenser')
    ? '3650d' as StringValue                    // 10 years — long-lived/never-expire for always-on devices
    : env.jwtExpiresIn as StringValue;          // 15m — short-lived for interactive users

  const token = jwt.sign(payload, env.jwtSecret, { expiresIn: tokenExpiry });
  const refreshToken = jwt.sign(payload, env.jwtSecret, { expiresIn: env.jwtRefreshExpiresIn as StringValue });

  return { token, refreshToken };
}

// Re-issues tokens from the current database state (e.g. after the active station changes).
export async function generateTokens(user: { id: number }): Promise<{ token: string; refreshToken: string }> {
  const fresh = await db.query.users.findFirst({ where: eq(users.id, user.id) });
  if (!fresh || !fresh.active) {
    throw new UnauthorizedError('User no longer active');
  }
  return signTokens(fresh);
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 6) {
    throw new ValidationError('Password must be at least 6 characters');
  }
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function verifyUserPassword(userId: number, password: string): Promise<boolean> {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
  });

  if (!user) return false;

  return verifyPassword(password, user.passwordHash);
}

export function isDefaultRootPassword(passwordHash: string): Promise<boolean> {
  return bcrypt.compare('root@123', passwordHash);
}
