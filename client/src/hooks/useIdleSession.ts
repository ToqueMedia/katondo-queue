// Reception idle logout — warns before the session ends after a period without attendance.
// The server owns the last-activity timestamp (it is updated on every call/start/complete/
// discard and on "Continuar sessão"), so this hook only mirrors it: it re-syncs on mount,
// whenever the active ticket changes and when the tab regains focus, then counts down locally.
// The server cron ends the session anyway if this tab is closed or asleep.

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionStatus, keepAlive, type SessionStatus } from '../api/users';

// Server idle deadline expressed in the local clock (corrects client/server clock skew).
// null when there is nothing to count (no station bound).
function localDeadline(status: SessionStatus): number | null {
  if (!status.stationId || !status.lastActivityAt) return null;
  const skew = new Date(status.serverNow).getTime() - Date.now();
  return new Date(status.lastActivityAt).getTime() + status.idleTimeoutMinutes * 60_000 - skew;
}

interface UseIdleSessionOptions {
  enabled: boolean;
  hasActiveTicket: boolean;
  // Changes whenever the active ticket changes (id/status) — triggers a re-sync
  activityKey: string;
  onExpire: () => void;
}

export function useIdleSession({ enabled, hasActiveTicket, activityKey, onExpire }: UseIdleSessionOptions) {
  const [deadline, setDeadline] = useState<number | null>(null);
  const [warningMs, setWarningMs] = useState(5 * 60_000);
  const [now, setNow] = useState(() => Date.now());
  const [extending, setExtending] = useState(false);
  const onExpireRef = useRef(onExpire);
  const expiredRef = useRef(false);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  const applyStatus = useCallback((status: SessionStatus) => {
    setWarningMs(status.warningMinutes * 60_000);
    setDeadline(localDeadline(status));
    setNow(Date.now());
  }, []);

  const sync = useCallback(async () => {
    try {
      applyStatus(await getSessionStatus());
    } catch {
      // A 401 is handled globally (auth:expired); keep the current countdown on network errors
    }
  }, [applyStatus]);

  // Re-sync on mount and after every ticket transition (the server touched the activity)
  useEffect(() => {
    if (!enabled) {
      setDeadline(null);
      return;
    }
    expiredRef.current = false;
    sync();
  }, [enabled, activityKey, sync]);

  // Background tabs throttle timers — re-sync when the operator comes back
  useEffect(() => {
    if (!enabled) return;
    const handleVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    window.addEventListener('focus', handleVisible);
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      window.removeEventListener('focus', handleVisible);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [enabled, sync]);

  const counting = enabled && !hasActiveTicket && deadline !== null;

  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [counting]);

  const remainingMs = counting ? Math.max(0, deadline - now) : null;

  // At zero, confirm with the server before ending the session: the local countdown may be
  // stale (a throttled tab, a keep-alive whose response was lost). If the server still has
  // time left, follow it instead.
  useEffect(() => {
    if (remainingMs !== 0 || expiredRef.current) return;
    expiredRef.current = true;
    let cancelled = false;
    let settled = false;
    (async () => {
      try {
        const status = await getSessionStatus();
        if (cancelled) return;
        const serverDeadline = localDeadline(status);
        if (serverDeadline !== null && serverDeadline > Date.now()) {
          settled = true;
          expiredRef.current = false;
          applyStatus(status);
          return;
        }
      } catch {
        // 401 → already handled globally; network error → end the session as scheduled
      }
      if (cancelled) return;
      settled = true;
      onExpireRef.current();
    })();
    return () => {
      cancelled = true;
      // Interrupted before deciding (a ticket became active, remount): allow a new check later
      if (!settled) expiredRef.current = false;
    };
  }, [remainingMs, applyStatus]);

  const extend = useCallback(async () => {
    setExtending(true);
    try {
      applyStatus(await keepAlive());
    } catch {
      // 401 → global logout; otherwise the countdown continues and the operator can retry
    } finally {
      setExtending(false);
    }
  }, [applyStatus]);

  return {
    showWarning: remainingMs !== null && remainingMs > 0 && remainingMs <= warningMs,
    remainingMs,
    extend,
    extending,
  };
}
