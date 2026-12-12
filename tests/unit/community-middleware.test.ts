import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { MESSAGES } from '../../src/constants/messages.js';
import { AppError } from '../../src/utils/app-error.js';

const { mockGetCommunityMembershipState, mockLoggerWarn } = vi.hoisted(() => ({
  mockGetCommunityMembershipState: vi.fn(),
  mockLoggerWarn: vi.fn(),
}));

vi.mock('../../src/modules/communities/community.service.js', () => ({
  getCommunityMembershipState: mockGetCommunityMembershipState,
}));

vi.mock('../../src/config/logger.js', () => ({
  logger: {
    warn: mockLoggerWarn,
  },
}));

import {
  getCommunityContext,
  requireCommunityMember,
} from '../../src/middleware/community-member.middleware.js';

const VALID_COMMUNITY_ID = '11111111-1111-4111-8111-111111111111';

function createMockReqRes(
  params: Record<string, unknown> = { communityId: VALID_COMMUNITY_ID },
  locals: Record<string, unknown> = {
    auth: {
      user: {
        id: 'u-1',
        name: 'Ada Student',
        email: 'ada@educonnect.edu',
        role: 'student',
        status: 'active',
        suspensionReason: null,
      },
      session: {
        id: 's-1',
        userId: 'u-1',
        expiresAt: new Date(),
      },
    },
  },
) {
  const req = {
    params,
    method: 'POST',
    originalUrl: `/api/v1/communities/${VALID_COMMUNITY_ID}/questions`,
  } as unknown as Request;

  const res = {
    locals,
  } as unknown as Response;

  const next = vi.fn() as unknown as NextFunction;

  return { req, res, next, nextMock: next as unknown as ReturnType<typeof vi.fn> };
}

describe('community-member.middleware', () => {
  beforeEach(() => {
    mockGetCommunityMembershipState.mockReset();
    mockLoggerWarn.mockReset();
  });

  describe('getCommunityContext', () => {
    it('returns res.locals.community when present', () => {
      const ctx = {
        id: VALID_COMMUNITY_ID,
        code: 'CS-101',
        name: 'Intro to CS',
        status: 'active' as const,
      };
      const { res } = createMockReqRes({}, { community: ctx });

      expect(getCommunityContext(res)).toBe(ctx);
    });

    it('throws 404 NOT_FOUND when res.locals.community is missing', () => {
      const { res } = createMockReqRes({}, {});

      expect(() => getCommunityContext(res)).toThrow(AppError);
      try {
        getCommunityContext(res);
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 404,
          code: ERROR_CODES.NOT_FOUND,
          message: MESSAGES.COMMUNITY_NOT_FOUND,
        });
      }
    });
  });

  describe('requireCommunityMember', () => {
    it('passes 401 UNAUTHORIZED when res.locals.auth is missing', async () => {
      const { req, res, next, nextMock } = createMockReqRes(
        { communityId: VALID_COMMUNITY_ID },
        {},
      );

      await requireCommunityMember(req, res, next);

      expect(mockGetCommunityMembershipState).not.toHaveBeenCalled();
      expect(nextMock).toHaveBeenCalledOnce();
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 401,
        code: ERROR_CODES.UNAUTHORIZED,
      });
    });

    it('passes 400 BAD_REQUEST when communityId param is missing or not a valid UUID', async () => {
      const { req, res, next, nextMock } = createMockReqRes({ communityId: 'not-a-uuid' });

      await requireCommunityMember(req, res, next);

      expect(mockGetCommunityMembershipState).not.toHaveBeenCalled();
      expect(nextMock).toHaveBeenCalledOnce();
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 400,
        code: ERROR_CODES.BAD_REQUEST,
      });
    });

    it('passes 404 NOT_FOUND when the community does not exist', async () => {
      mockGetCommunityMembershipState.mockResolvedValue(null);
      const { req, res, next, nextMock } = createMockReqRes();

      await requireCommunityMember(req, res, next);

      expect(mockGetCommunityMembershipState).toHaveBeenCalledWith('u-1', VALID_COMMUNITY_ID);
      expect(nextMock).toHaveBeenCalledOnce();
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.NOT_FOUND,
        message: MESSAGES.COMMUNITY_NOT_FOUND,
      });
    });

    it('logs warning and passes 403 FORBIDDEN when the community is archived', async () => {
      mockGetCommunityMembershipState.mockResolvedValue({
        community: {
          id: VALID_COMMUNITY_ID,
          code: 'CS-101',
          name: 'Intro to CS',
          status: 'archived',
        },
        isMember: true,
      });
      const { req, res, next, nextMock } = createMockReqRes();

      await requireCommunityMember(req, res, next);

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u-1',
          communityId: VALID_COMMUNITY_ID,
          status: 'archived',
          method: 'POST',
        }),
        'Blocked write attempt in archived community',
      );
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.FORBIDDEN,
        message: MESSAGES.COMMUNITY_ARCHIVED_POST,
      });
    });

    it('logs warning and passes 403 FORBIDDEN when the user is not a member', async () => {
      mockGetCommunityMembershipState.mockResolvedValue({
        community: {
          id: VALID_COMMUNITY_ID,
          code: 'CS-101',
          name: 'Intro to CS',
          status: 'active',
        },
        isMember: false,
      });
      const { req, res, next, nextMock } = createMockReqRes();

      await requireCommunityMember(req, res, next);

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u-1',
          communityId: VALID_COMMUNITY_ID,
          method: 'POST',
        }),
        'Forbidden non-member community access attempt',
      );
      expect(nextMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.FORBIDDEN,
        message: MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED,
      });
    });

    it('attaches res.locals.community and calls next() for an active member of an active community', async () => {
      const communityCtx = {
        id: VALID_COMMUNITY_ID,
        code: 'CS-101',
        name: 'Intro to CS',
        status: 'active' as const,
      };
      mockGetCommunityMembershipState.mockResolvedValue({
        community: communityCtx,
        isMember: true,
      });
      const { req, res, next, nextMock } = createMockReqRes();

      await requireCommunityMember(req, res, next);

      expect(mockLoggerWarn).not.toHaveBeenCalled();
      expect(nextMock).toHaveBeenCalledWith();
      expect(res.locals.community).toEqual(communityCtx);
    });

    it('forwards unexpected lookup errors to next(err)', async () => {
      const dbErr = new Error('db connection lost');
      mockGetCommunityMembershipState.mockRejectedValue(dbErr);
      const { req, res, next, nextMock } = createMockReqRes();

      await requireCommunityMember(req, res, next);

      expect(nextMock).toHaveBeenCalledWith(dbErr);
    });
  });
});
