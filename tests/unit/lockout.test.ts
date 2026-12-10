import { describe, expect, it, vi } from 'vitest';
import type { DbOrTx } from '../../src/db/index.js';
import {
  getLoginGuardState,
  normalizeEmail,
  recordFailedLoginAttempt,
  resetFailedLoginAttempts,
} from '../../src/modules/auth/lockout.service.js';

function createMockExecutor(options: { selectRows?: unknown[]; returningRows?: unknown[] }) {
  const limit = vi.fn().mockResolvedValue(options.selectRows ?? []);
  const selectWhere = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ where: selectWhere }));
  const select = vi.fn(() => ({ from }));

  const returning = vi.fn().mockResolvedValue(options.returningRows ?? []);
  const updateWhere = vi.fn(() => ({ returning }));
  const set = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set }));

  return {
    executor: { select, update } as unknown as DbOrTx,
    spies: { select, from, selectWhere, limit, update, set, updateWhere, returning },
  };
}

describe('lockout.service', () => {
  it('normalizes email addresses by trimming and lowercasing', () => {
    expect(normalizeEmail('  Student.One@EduConnect.EDU  ')).toBe('student.one@educonnect.edu');
  });

  describe('getLoginGuardState', () => {
    it('returns null when no user matches the email', async () => {
      const { executor } = createMockExecutor({ selectRows: [] });

      const result = await getLoginGuardState('missing@example.com', new Date(), executor);

      expect(result).toBeNull();
    });

    it('returns unlocked state when lockedUntil is null', async () => {
      const { executor, spies } = createMockExecutor({
        selectRows: [
          {
            id: 'user-1',
            status: 'active',
            suspensionReason: null,
            failedLoginCount: 2,
            lockedUntil: null,
          },
        ],
      });

      const result = await getLoginGuardState('student@example.com', new Date(), executor);

      expect(result).toEqual({
        userId: 'user-1',
        status: 'active',
        suspensionReason: null,
        failedLoginCount: 2,
        lockedUntil: null,
        isLocked: false,
      });
      expect(spies.update).not.toHaveBeenCalled();
    });

    it('returns isLocked=true when lockedUntil is in the future', async () => {
      const now = new Date('2026-12-10T10:00:00.000Z');
      const future = new Date('2026-12-10T10:15:00.000Z');
      const { executor, spies } = createMockExecutor({
        selectRows: [
          {
            id: 'user-1',
            status: 'active',
            suspensionReason: null,
            failedLoginCount: 5,
            lockedUntil: future,
          },
        ],
      });

      const result = await getLoginGuardState('student@example.com', now, executor);

      expect(result).toEqual({
        userId: 'user-1',
        status: 'active',
        suspensionReason: null,
        failedLoginCount: 5,
        lockedUntil: future,
        isLocked: true,
      });
      expect(spies.update).not.toHaveBeenCalled();
    });

    it('resets expired lockouts automatically and returns isLocked=false', async () => {
      const now = new Date('2026-12-10T10:20:00.000Z');
      const expired = new Date('2026-12-10T10:15:00.000Z');
      const { executor, spies } = createMockExecutor({
        selectRows: [
          {
            id: 'user-1',
            status: 'active',
            suspensionReason: null,
            failedLoginCount: 5,
            lockedUntil: expired,
          },
        ],
      });

      const result = await getLoginGuardState('student@example.com', now, executor);

      expect(result).toEqual({
        userId: 'user-1',
        status: 'active',
        suspensionReason: null,
        failedLoginCount: 0,
        lockedUntil: null,
        isLocked: false,
      });
      expect(spies.update).toHaveBeenCalledOnce();
      expect(spies.set).toHaveBeenCalledWith({ failedLoginCount: 0, lockedUntil: null });
    });
  });

  describe('recordFailedLoginAttempt', () => {
    it('returns null when no account matches the email', async () => {
      const { executor } = createMockExecutor({ returningRows: [] });

      const result = await recordFailedLoginAttempt('missing@example.com', new Date(), executor);

      expect(result).toBeNull();
    });

    it('returns updated failedLoginCount and lockedUntil', async () => {
      const lockedUntil = new Date('2026-12-10T10:15:00.000Z');
      const { executor, spies } = createMockExecutor({
        returningRows: [{ failedLoginCount: 5, lockedUntil }],
      });

      const result = await recordFailedLoginAttempt('student@example.com', new Date(), executor);

      expect(result).toEqual({ failedLoginCount: 5, lockedUntil });
      expect(spies.update).toHaveBeenCalledOnce();
    });
  });

  describe('resetFailedLoginAttempts', () => {
    it('resets failedLoginCount to 0 and lockedUntil to null', async () => {
      const { executor, spies } = createMockExecutor({});

      await resetFailedLoginAttempts('user-1', executor);

      expect(spies.update).toHaveBeenCalledOnce();
      expect(spies.set).toHaveBeenCalledWith({ failedLoginCount: 0, lockedUntil: null });
    });
  });
});
