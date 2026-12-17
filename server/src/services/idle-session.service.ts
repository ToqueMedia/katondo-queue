// Idle session service — ends reception sessions after a period without attendance.
// Runs every minute: a receptionist bound to a station whose last attendance activity
// is older than RECEPTION_IDLE_TIMEOUT_MINUTES (default 90) is logged out and the
// station released — even if the browser was closed. Tickets still being handled
// (called / in_service) never time out.

import cron from 'node-cron';
import type { Server } from 'socket.io';
import { and, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { db } from '../db/connection.js';
import { users } from '../db/schema.js';
import { env } from '../config/env.js';
import { endReceptionSession } from './user.service.js';
import { logger } from '../utils/logger.js';
import type { SessionEndReason } from '../types/index.js';

let cronJob: cron.ScheduledTask | null = null;
let running = false;

export function emitSessionEnded(io: Server, userId: number, reason: SessionEndReason) {
  io.emit('user:session-ended', { userId, reason });
}

export function startIdleSessionCron(io: Server) {
  if (cronJob) return;

  cronJob = cron.schedule('* * * * *', async () => {
    if (running) return; // previous run still in progress
    running = true;
    try {
      await releaseIdleReceptionSessions(io);
    } catch (error) {
      logger.error('Idle session check failed', { module: 'idle-session', error });
    } finally {
      running = false;
    }
  }, {
    timezone: 'Africa/Luanda',
  });

  logger.info('Idle session cron started', {
    module: 'idle-session',
    timeoutMinutes: env.receptionIdleTimeoutMinutes,
  });
}

export async function releaseIdleReceptionSessions(io: Server) {
  // Self-heal: a station bound without an activity mark (e.g. assigned by an admin)
  // gets a full idle window instead of being released straight away.
  await db.update(users)
    .set({ lastActivityAt: new Date() })
    .where(and(eq(users.role, 'reception'), isNotNull(users.stationId), isNull(users.lastActivityAt)));

  const cutoff = new Date(Date.now() - env.receptionIdleTimeoutMinutes * 60_000);
  const idleUsers = await db.query.users.findMany({
    where: and(
      eq(users.role, 'reception'),
      isNotNull(users.stationId),
      lt(users.lastActivityAt, cutoff),
    ),
    columns: { id: true, stationId: true, lastActivityAt: true },
  });

  for (const user of idleUsers) {
    // Re-checked under the operator row lock: activity (keep-alive, a call) or a ticket
    // that arrived after the query above keeps the session open.
    const outcome = await endReceptionSession(user.id, 'idle', { idleBefore: cutoff, requireNoActiveTicket: true });
    if (!outcome.ended) continue;

    emitSessionEnded(io, user.id, 'idle');
    logger.info('Reception session released after inactivity', {
      module: 'idle-session',
      userId: user.id,
      stationId: user.stationId,
      lastActivityAt: user.lastActivityAt,
    });
  }
}
