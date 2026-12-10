import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { MESSAGES } from '../../src/constants/messages.js';
import type * as AuthServiceModule from '../../src/modules/auth/auth.service.js';
import { AppError } from '../../src/utils/app-error.js';

const { mockGetSession, mockRevokeUserSessions, mockLoggerWarn } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRevokeUserSessions: vi.fn(),
  mockLoggerWarn: vi.fn(),
}));

vi.mock('../../src/modules/auth/auth.config.js', () => ({
  auth: {
    api: {
      getSession: mockGetSession,
    },
  },
}));

vi.mock('../../src/modules/auth/auth.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthServiceModule>();
  return {
    ...actual,
    revokeUserSessions: mockRevokeUserSessions,
  };
});

vi.mock('../../src/config/logger.js', () => ({
  logger: {
    warn: mockLoggerWarn,
  },
}));

import { getAuth, requireAuth, requireRole } from '../../src/middleware/auth.middleware.js';

function createMockReqRes(locals: Record<string, unknown> = {}) {
  const req = {
    headers: { cookie: 'better-auth.session_token=test-token' },
    method: 'PATCH',
    originalUrl: '/api/v1/admin/users/123/status',
  } as unknown as Request;

  const res = {
    locals,
  } as unknown as Response;

  const next = vi.fn() as unknown as NextFunction;

  return { req, res, next, nextMock: next as unknown as ReturnType<typeof vi.fn> };
}

describe('auth.middleware', () => {
  beforeEach(() => {
    mockGetSession.mockReset();
    mockRevokeUserSessions.mockReset();
    mockLoggerWarn.mockReset();
  });

  describe('getAuth', () => {
    it('returns res.locals.auth when present', () => {
      const authCtx = {
        user: {
          id: 'u-1',
          name: 'Ada',
          email: 'ada@example.com',
          role: 'student' as const,
          status: 'active' as const,
          suspensionReason: null,
        },
        session: {
          id: 's-1',
          userId: 'u-1',
          expiresAt: new Date(),
        },
      };
      const { res } = createMockReqRes({ auth: authCtx });

      expect(getAuth(res)).toBe(authCtx);
    });

    it('throws 401 UNAUTHORIZED when res.locals.auth is missing', () => {
      const { res } = createMockReqRes({});

      expect(() => getAuth(res)).toThrow(AppError);
      try {
        getAuth(res);
      } catch (err) {
        expect(err).toMatchObject({ statusCode: 401, code: ERROR_CODES.UNAUTHORIZED });
      }
    });
  });

  describe('requireAuth', () => {
    it('passes 401 UNAUTHORIZED when session is missing', async () => {
      mockGetSession.mockResolvedValue(null);
      const { req, res, next, nextMock } = createMockReqRes();

      await requireAuth(req, res, next);

      expect(nextMock).toHaveBeenCalledOnce();
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 401,
        code: ERROR_CODES.UNAUTHORIZED,
      });
    });

    it('passes 401 UNAUTHORIZED when user role or status is invalid', async () => {
      mockGetSession.mockResolvedValue({
        user: {
          id: 'u-1',
          name: 'Ada',
          email: 'ada@example.com',
          role: 'unknown_role',
          status: 'active',
        },
        session: {
          id: 's-1',
          userId: 'u-1',
          expiresAt: new Date().toISOString(),
        },
      });
      const { req, res, next, nextMock } = createMockReqRes();

      await requireAuth(req, res, next);

      expect(nextMock).toHaveBeenCalledOnce();
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 401,
        code: ERROR_CODES.UNAUTHORIZED,
      });
    });

    it('revokes sessions and passes 403 FORBIDDEN with suspension reason when suspended', async () => {
      mockGetSession.mockResolvedValue({
        user: {
          id: 'u-2',
          name: 'Bob',
          email: 'bob@example.com',
          role: 'student',
          status: 'suspended',
          suspensionReason: 'Repeated spam',
        },
        session: {
          id: 's-2',
          userId: 'u-2',
          expiresAt: new Date().toISOString(),
        },
      });
      const { req, res, next, nextMock } = createMockReqRes();

      await requireAuth(req, res, next);

      expect(mockRevokeUserSessions).toHaveBeenCalledWith('u-2');
      expect(nextMock).toHaveBeenCalledOnce();
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.FORBIDDEN,
        message: 'Your account has been suspended: Repeated spam',
      });
    });

    it('uses default suspension message when suspensionReason is absent', async () => {
      mockGetSession.mockResolvedValue({
        user: {
          id: 'u-3',
          name: 'Cara',
          email: 'cara@example.com',
          role: 'student',
          status: 'suspended',
          suspensionReason: null,
        },
        session: {
          id: 's-3',
          userId: 'u-3',
          expiresAt: new Date().toISOString(),
        },
      });
      const { req, res, next, nextMock } = createMockReqRes();

      await requireAuth(req, res, next);

      expect(mockRevokeUserSessions).toHaveBeenCalledWith('u-3');
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.FORBIDDEN,
        message: MESSAGES.ACCOUNT_SUSPENDED,
      });
    });

    it('attaches res.locals.auth and calls next() for an active user', async () => {
      const expiresAt = new Date('2026-12-10T11:00:00.000Z');
      mockGetSession.mockResolvedValue({
        user: {
          id: 'u-4',
          name: 'Dana',
          email: 'dana@example.com',
          role: 'peer_mentor',
          status: 'active',
          suspensionReason: null,
        },
        session: {
          id: 's-4',
          userId: 'u-4',
          expiresAt,
        },
      });
      const { req, res, next, nextMock } = createMockReqRes();

      await requireAuth(req, res, next);

      expect(nextMock).toHaveBeenCalledWith();
      expect(res.locals.auth).toEqual({
        user: {
          id: 'u-4',
          name: 'Dana',
          email: 'dana@example.com',
          role: 'peer_mentor',
          status: 'active',
          suspensionReason: null,
        },
        session: {
          id: 's-4',
          userId: 'u-4',
          expiresAt,
        },
      });
    });

    it('forwards unexpected getSession errors to next(err)', async () => {
      const dbErr = new Error('connection reset');
      mockGetSession.mockRejectedValue(dbErr);
      const { req, res, next, nextMock } = createMockReqRes();

      await requireAuth(req, res, next);

      expect(nextMock).toHaveBeenCalledWith(dbErr);
    });
  });

  describe('requireRole', () => {
    it('passes 401 UNAUTHORIZED when res.locals.auth is missing', () => {
      const middleware = requireRole('admin');
      const { req, res, next, nextMock } = createMockReqRes({});

      middleware(req, res, next);

      expect(nextMock).toHaveBeenCalledOnce();
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 401,
        code: ERROR_CODES.UNAUTHORIZED,
      });
    });

    it('logs warning and passes 403 FORBIDDEN when user role is unauthorized', () => {
      const middleware = requireRole('admin');
      const { req, res, next, nextMock } = createMockReqRes({
        auth: {
          user: {
            id: 'u-5',
            name: 'Student',
            email: 'student@example.com',
            role: 'student',
            status: 'active',
            suspensionReason: null,
          },
          session: { id: 's-5', userId: 'u-5', expiresAt: new Date() },
        },
      });

      middleware(req, res, next);

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u-5',
          role: 'student',
          requiredRoles: ['admin'],
          method: 'PATCH',
          path: '/api/v1/admin/users/123/status',
        }),
        'Forbidden role access attempt',
      );
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.FORBIDDEN,
      });
    });

    it('calls next() when user role is allowed', () => {
      const middleware = requireRole('peer_mentor', 'admin');
      const { req, res, next, nextMock } = createMockReqRes({
        auth: {
          user: {
            id: 'u-6',
            name: 'Mentor',
            email: 'mentor@example.com',
            role: 'peer_mentor',
            status: 'active',
            suspensionReason: null,
          },
          session: { id: 's-6', userId: 'u-6', expiresAt: new Date() },
        },
      });

      middleware(req, res, next);

      expect(mockLoggerWarn).not.toHaveBeenCalled();
      expect(nextMock).toHaveBeenCalledWith();
    });
  });
});
