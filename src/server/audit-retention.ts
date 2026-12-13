import type { AuditPurgeResult } from '../shared/types.ts';
import type { IPmsRepository } from './db/interface.ts';

export const AUDIT_RETENTION_DAYS = 30;
export const AUDIT_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

const repoQueues = new WeakMap<IPmsRepository, Promise<unknown>>();

function enqueueForRepo<T>(repo: IPmsRepository, task: () => Promise<T>): Promise<T> {
  const prev = repoQueues.get(repo) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next.then(
    () => undefined,
    () => undefined
  );
  repoQueues.set(repo, tracked);
  return next;
}

export function computeAuditCutoffIso(now: Date = new Date()): string {
  const cutoffMs = now.getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  return new Date(cutoffMs).toISOString();
}

export interface RunAuditRetentionPurgeParams {
  repo: IPmsRepository;
  actorEmail: string;
  actorRole: string;
  force?: boolean;
  reason?: 'AUTOMATIC' | 'MANUAL';
  now?: Date;
  minIntervalMs?: number;
}

export async function runAuditRetentionPurge(
  params: RunAuditRetentionPurgeParams
): Promise<AuditPurgeResult | null> {
  const {
    repo,
    actorEmail,
    actorRole,
    force = false,
    reason = 'AUTOMATIC',
    now = new Date(),
    minIntervalMs = 0,
  } = params;

  return enqueueForRepo(repo, async () => {
    const settings = await repo.getHotelSettings();
    if (!force && !settings.auditAutoClearEnabled) {
      return null;
    }

    if (!force && minIntervalMs > 0 && settings.lastAuditCleanupAt) {
      const lastRunMs = Date.parse(settings.lastAuditCleanupAt);
      if (Number.isFinite(lastRunMs) && now.getTime() - lastRunMs < minIntervalMs) {
        return null;
      }
    }

    const cutoffIso = computeAuditCutoffIso(now);
    return repo.purgeOldAuditLogsTx({
      actorEmail,
      actorRole,
      cutoffIso,
      nowIso: now.toISOString(),
      reason,
    });
  });
}

export interface AuditRetentionSchedulerHandle {
  stop: () => void;
}

export function startAuditRetentionScheduler(repo: IPmsRepository): AuditRetentionSchedulerHandle {
  let stopped = false;

  const runScheduledCheck = () => {
    if (stopped) return;
    void runAuditRetentionPurge({
      repo,
      actorEmail: 'system-scheduler',
      actorRole: 'SYSTEM',
      force: false,
      reason: 'AUTOMATIC',
      minIntervalMs: AUDIT_CLEANUP_INTERVAL_MS - 60_000,
    }).catch((err) => {
      console.error('[PMS Audit Retention] Scheduled cleanup error:', err);
    });
  };

  const initialTimer = setTimeout(runScheduledCheck, 2_000);
  initialTimer.unref();

  const intervalTimer = setInterval(runScheduledCheck, AUDIT_CLEANUP_INTERVAL_MS);
  intervalTimer.unref();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
    },
  };
}
