// User service — CRUD operations, role validation, password management

import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/connection.js';
import { stations, tickets, users } from '../db/schema.js';
import { hashPassword } from './auth.service.js';
import { ConflictError, ForbiddenError, ValidationError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { getToday } from '../utils/date.js';
import type { SessionEndReason, UserRole } from '../types/index.js';

// Roles that admin can create
const ADMIN_CREATABLE_ROLES: UserRole[] = ['admin_manager', 'reception', 'management', 'display', 'dispenser'];

// Roles that require areaId (receptionist is now mobile so area is not required at creation!)
const AREA_REQUIRED_ROLES: UserRole[] = ['display', 'dispenser'];

export async function createUser(
  username: string,
  password: string,
  role: UserRole,
  areaId: number | null,
  stationId: number | null,
  createdBy: number,
  name?: string,
) {
  // Check if username already exists
  const existing = await db.query.users.findFirst({
    where: eq(users.username, username),
  });

  if (existing) {
    throw new ConflictError(`Username '${username}' already exists`);
  }

  // Validate role permissions — only root can create admin
  if (role === 'root') {
    throw new ForbiddenError('Cannot create root users');
  }

  if (role === 'admin') {
    // Only root can create admin users — caller must verify this before calling
    // This validation is done in the route level
  }

  // Validate areaId requirement
  if (AREA_REQUIRED_ROLES.includes(role) && areaId === null) {
    throw new ValidationError(`Area is required for '${role}' users`);
  }

  const passwordHash = await hashPassword(password);

  await db.insert(users).values({
    username,
    passwordHash,
    role,
    areaId: areaId ?? undefined,
    stationId: stationId ?? undefined,
    createdBy,
    name: name || undefined,
  });

  // MySQL doesn't support RETURNING — query after insert
  const created = await db.query.users.findFirst({
    where: eq(users.username, username),
    columns: {
      id: true, username: true, role: true, areaId: true, stationId: true,
      active: true, createdBy: true, createdAt: true, updatedAt: true, name: true,
      passwordHash: true,
    },
  });

  logger.info('User created', { module: 'user', userId: created!.id, role, createdBy });

  return created!;
}

export async function listUsers(includeInactive = false) {
  const conditions = includeInactive ? undefined : eq(users.active, true);
  return db.query.users.findMany({
    where: conditions,
    columns: {
      id: true,
      username: true,
      role: true,
      areaId: true,
      stationId: true,
      active: true,
      createdBy: true,
      createdAt: true,
      updatedAt: true,
      name: true,
    },
    orderBy: (users, { asc }) => [asc(users.id)],
  });
}

export async function getUserById(id: number) {
  const user = await db.query.users.findFirst({
    where: eq(users.id, id),
    columns: {
      id: true,
      username: true,
      role: true,
      areaId: true,
      stationId: true,
      active: true,
      createdBy: true,
      createdAt: true,
      updatedAt: true,
      name: true,
    },
  });

  if (!user) {
    throw new NotFoundError(`User with id ${id} not found`);
  }

  return user;
}

export async function updateUser(
  id: number,
  updates: {
    username?: string;
    role?: UserRole;
    areaId?: number | null;
    stationId?: number | null;
    active?: boolean;
    name?: string | null;
  },
) {
  // Check user exists
  const existing = await getUserById(id);

  // Root user cannot be deactivated
  if (existing.role === 'root' && updates.active === false) {
    throw new ForbiddenError('Root user cannot be deactivated');
  }

  const nextRole = updates.role ?? existing.role;
  const nextAreaId = updates.areaId !== undefined ? updates.areaId : existing.areaId;

  if (AREA_REQUIRED_ROLES.includes(nextRole as UserRole) && nextAreaId === null) {
    throw new ValidationError(`Area is required for '${nextRole}' users`);
  }

  // Check username uniqueness if changing
  if (updates.username && updates.username !== existing.username) {
    const duplicate = await db.query.users.findFirst({
      where: eq(users.username, updates.username),
    });
    if (duplicate) {
      throw new ConflictError(`Username '${updates.username}' already exists`);
    }
  }

  await db
    .update(users)
    .set({
      ...updates,
      updatedAt: new Date(),
    })
    .where(eq(users.id, id));

  // MySQL doesn't support RETURNING — query after update
  const updated = await getUserById(id);

  logger.info('User updated', { module: 'user', userId: id });

  return updated;
}

export async function deleteUser(id: number) {
  const existing = await getUserById(id);

  if (existing.role === 'root') {
    throw new ForbiddenError('Root user cannot be deleted');
  }

  await db
    .update(stations)
    .set({ receptionUserId: null })
    .where(eq(stations.receptionUserId, id));

  await db.delete(users).where(eq(users.id, id));

  logger.info('User deleted', { module: 'user', userId: id });
}

export async function changePassword(userId: number, newPassword: string) {
  const passwordHash = await hashPassword(newPassword);

  await db
    .update(users)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(users.id, userId));

  logger.info('Password changed', { module: 'user', userId });
}

export async function setActiveStation(userId: number, areaId: number | null, stationId: number | null) {
  await getUserById(userId);

  await db
    .update(stations)
    .set({ receptionUserId: null })
    .where(eq(stations.receptionUserId, userId));

  if (stationId !== null) {
    await db
      .update(stations)
      .set({ receptionUserId: userId })
      .where(eq(stations.id, stationId));
  }

  // Entering a station starts the idle-logout window; leaving it clears the window.
  await db
    .update(users)
    .set({ areaId, stationId, lastActivityAt: stationId !== null ? new Date() : null, updatedAt: new Date() })
    .where(eq(users.id, userId));

  logger.info('Active station updated', { module: 'user', userId, areaId, stationId });

  return getUserById(userId);
}

// Records attendance activity (call, recall, start, complete, discard, keep-alive)
// so the reception idle logout only fires after real inactivity.
export async function touchActivity(userId: number) {
  await db
    .update(users)
    .set({ lastActivityAt: new Date() })
    .where(eq(users.id, userId));
}

type EndSessionOptions = {
  // Keep the session when the operator has a ticket called / in service today
  requireNoActiveTicket?: boolean;
  // Idle timeout: only end it if the last activity is still older than this instant
  idleBefore?: Date;
  // Stale-token guard: only end it if it is still this session version
  expectedVersion?: number;
};

export type EndSessionResult =
  | { ended: true }
  | { ended: false; activeTicket?: { id: number; number: string } };

// Ends a reception session server-side: releases the station and bumps the session
// version so every JWT issued before this point is refused (refresh + live-session guard).
// Runs in one transaction holding the operator row lock: callNext takes the same lock,
// so a ticket can never be called on a station that is being released at that moment,
// and the conditions (idle, no active ticket, version) are re-checked under the lock.
export async function endReceptionSession(
  userId: number,
  reason: SessionEndReason,
  options: EndSessionOptions = {},
): Promise<EndSessionResult> {
  const result = await db.transaction(async (tx): Promise<EndSessionResult> => {
    const [operator] = await tx
      .select({ stationId: users.stationId, lastActivityAt: users.lastActivityAt, sessionVersion: users.sessionVersion })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');

    if (!operator) {
      throw new NotFoundError(`User with id ${userId} not found`);
    }

    if (options.expectedVersion !== undefined && operator.sessionVersion !== options.expectedVersion) {
      return { ended: false };
    }

    if (options.idleBefore) {
      const stillIdle = operator.stationId !== null
        && operator.lastActivityAt !== null
        && operator.lastActivityAt < options.idleBefore;
      if (!stillIdle) return { ended: false };
    }

    if (options.requireNoActiveTicket) {
      const activeTicket = await tx.query.tickets.findFirst({
        where: and(
          eq(tickets.userId, userId),
          sql`${tickets.status} IN ('called', 'in_service')`,
          sql`${tickets.date} = ${getToday()}`,
        ),
        columns: { id: true, number: true },
      });
      if (activeTicket) return { ended: false, activeTicket };
    }

    await tx
      .update(stations)
      .set({ receptionUserId: null })
      .where(eq(stations.receptionUserId, userId));

    await tx
      .update(users)
      .set({
        areaId: null,
        stationId: null,
        lastActivityAt: null,
        sessionVersion: sql`${users.sessionVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));

    return { ended: true };
  });

  if (result.ended) {
    logger.info('Reception session ended', { module: 'user', userId, reason });
  }
  return result;
}

export async function getSessionState(userId: number) {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { id: true, active: true, role: true, stationId: true, lastActivityAt: true, sessionVersion: true },
  });
  if (!user) {
    throw new NotFoundError(`User with id ${userId} not found`);
  }
  return user;
}

export function canCreateRole(creatorRole: UserRole, targetRole: UserRole): boolean {
  if (creatorRole === 'root') return targetRole === 'admin';
  if (creatorRole === 'admin') return ADMIN_CREATABLE_ROLES.includes(targetRole);
  if (creatorRole === 'admin_manager') {
    // admin_manager can create all admin-creatable roles EXCEPT admin (root-only)
    return ADMIN_CREATABLE_ROLES.includes(targetRole) && targetRole !== 'admin';
  }
  return false;
}

export function canAdminManageRole(targetRole: UserRole): boolean {
  return ADMIN_CREATABLE_ROLES.includes(targetRole);
}

export { ADMIN_CREATABLE_ROLES, AREA_REQUIRED_ROLES };
