import { fromNodeHeaders } from 'better-auth/node';
import type { RequestHandler, Response } from 'express';
import { logger } from '../config/logger.js';
import {
  ACCOUNT_STATUSES,
  USER_ROLES,
  type AccountStatus,
  type UserRole,
} from '../db/schema/auth.js';
import { auth } from '../modules/auth/auth.config.js';
import { getSuspensionMessage, revokeUserSessions } from '../modules/auth/auth.service.js';
import { forbidden, unauthorized } from '../utils/app-error.js';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: AccountStatus;
  suspensionReason: string | null;
}

export interface AuthenticatedSession {
  id: string;
  userId: string;
  expiresAt: Date;
}

export interface AuthContext {
  user: AuthenticatedUser;
  session: AuthenticatedSession;
}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

function isAccountStatus(value: unknown): value is AccountStatus {
  return typeof value === 'string' && (ACCOUNT_STATUSES as readonly string[]).includes(value);
}

/** Returns the authenticated context attached by `requireAuth`, or throws 401. */
export function getAuth(res: Response): AuthContext {
  if (!res.locals.auth) {
    throw unauthorized();
  }
  return res.locals.auth;
}

/**
 * Verifies an active Better Auth session and non-suspended account status.
 * Attaches `{ user, session }` to `res.locals.auth`.
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  try {
    const result = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!result?.session || !result.user) {
      next(unauthorized());
      return;
    }

    const rawUser = result.user as typeof result.user & {
      role?: unknown;
      status?: unknown;
      suspensionReason?: unknown;
    };

    if (!isUserRole(rawUser.role) || !isAccountStatus(rawUser.status)) {
      next(unauthorized());
      return;
    }

    const suspensionReason =
      typeof rawUser.suspensionReason === 'string' ? rawUser.suspensionReason : null;

    if (rawUser.status === 'suspended') {
      await revokeUserSessions(result.user.id);
      next(forbidden(getSuspensionMessage(suspensionReason)));
      return;
    }

    res.locals.auth = {
      user: {
        id: result.user.id,
        name: result.user.name,
        email: result.user.email,
        role: rawUser.role,
        status: rawUser.status,
        suspensionReason,
      },
      session: {
        id: result.session.id,
        userId: result.session.userId,
        expiresAt: new Date(result.session.expiresAt),
      },
    };

    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Enforces server-side role-based access control on protected routes (FR-011, NFR-16).
 * Logs unauthorized role attempts and returns 403 Forbidden.
 */
export function requireRole(...allowedRoles: UserRole[]): RequestHandler {
  return (req, res, next) => {
    const user = res.locals.auth?.user;
    if (!user) {
      next(unauthorized());
      return;
    }

    if (!allowedRoles.includes(user.role)) {
      logger.warn(
        {
          userId: user.id,
          role: user.role,
          requiredRoles: allowedRoles,
          method: req.method,
          path: req.originalUrl,
        },
        'Forbidden role access attempt',
      );
      next(forbidden());
      return;
    }

    next();
  };
}
