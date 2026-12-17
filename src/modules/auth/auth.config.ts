import crypto from 'node:crypto';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { z } from 'zod';
import { env } from '../../config/env.js';
import {
  MIN_PASSWORD_LENGTH,
  SESSION_INACTIVITY_TIMEOUT_MINUTES,
  SESSION_UPDATE_AGE_SECONDS,
} from '../../constants/limits.js';
import { MESSAGES } from '../../constants/messages.js';
import { db } from '../../db/index.js';
import {
  appUser,
  authAccount,
  authSession,
  authVerification,
  SELF_REGISTER_ROLES,
} from '../../db/schema/auth.js';
import { getSuspensionMessage } from './auth.service.js';
import {
  getLoginGuardState,
  normalizeEmail,
  recordFailedLoginAttempt,
  resetFailedLoginAttempts,
} from './lockout.service.js';

const signUpBodySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Name is required.')
    .max(100, 'Name must be 100 characters or fewer.'),
  email: z.email('Please provide a valid email address.'),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
    .max(128, 'Password must be 128 characters or fewer.'),
  role: z.enum(SELF_REGISTER_ROLES, { message: MESSAGES.INVALID_REGISTRATION_ROLE }).optional(),
});

function extractEmailFromBody(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('email' in body)) {
    return null;
  }
  const email = (body as { email?: unknown }).email;
  return typeof email === 'string' ? email : null;
}

function hasRoleField(body: unknown): boolean {
  return (
    typeof body === 'object' &&
    body !== null &&
    'role' in body &&
    (body as { role?: unknown }).role !== undefined
  );
}

function extractUserIdFromReturned(returned: unknown): string | null {
  if (typeof returned !== 'object' || returned === null || !('user' in returned)) {
    return null;
  }
  const user = (returned as { user?: unknown }).user;
  if (typeof user !== 'object' || user === null || !('id' in user)) {
    return null;
  }
  const id = (user as { id?: unknown }).id;
  return typeof id === 'string' ? id : null;
}

/** Better Auth instance configured with PostgreSQL/Drizzle and EduConnect security rules. */
export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  basePath: '/api/v1/auth',
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [env.CORS_ORIGIN],
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user: appUser,
      session: authSession,
      account: authAccount,
      verification: authVerification,
    },
  }),
  advanced: {
    database: {
      generateId: () => crypto.randomUUID(),
    },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    autoSignIn: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: 128,
  },
  session: {
    expiresIn: SESSION_INACTIVITY_TIMEOUT_MINUTES * 60,
    updateAge: SESSION_UPDATE_AGE_SECONDS,
  },
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: 'student',
        input: true,
      },
      status: {
        type: 'string',
        required: false,
        defaultValue: 'active',
        input: false,
      },
      suspensionReason: {
        type: 'string',
        required: false,
        input: false,
      },
      failedLoginCount: {
        type: 'number',
        required: false,
        defaultValue: 0,
        input: false,
        returned: false,
      },
      lockedUntil: {
        type: 'date',
        required: false,
        input: false,
        returned: false,
      },
    },
  },
  databaseHooks: {
    user: {
      update: {
        before: async (user) => {
          if ('role' in user && user.role !== undefined) {
            throw new APIError('FORBIDDEN', {
              message: MESSAGES.ROLE_CHANGE_FORBIDDEN,
            });
          }
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/update-user' && hasRoleField(ctx.body)) {
        throw new APIError('FORBIDDEN', {
          message: MESSAGES.ROLE_CHANGE_FORBIDDEN,
        });
      }

      if (ctx.path === '/sign-up/email') {
        const parsed = signUpBodySchema.safeParse(ctx.body);
        if (!parsed.success) {
          throw new APIError('BAD_REQUEST', {
            message: parsed.error.issues[0]?.message ?? MESSAGES.VALIDATION_FAILED,
          });
        }

        return {
          context: {
            body: {
              ...(typeof ctx.body === 'object' && ctx.body !== null ? ctx.body : {}),
              name: parsed.data.name,
              email: normalizeEmail(parsed.data.email),
              role: parsed.data.role ?? 'student',
            },
          },
        };
      }

      if (ctx.path === '/sign-in/email') {
        const email = extractEmailFromBody(ctx.body);
        if (!email) {
          return;
        }

        const guard = await getLoginGuardState(email);
        if (guard?.status === 'suspended') {
          throw new APIError('FORBIDDEN', {
            message: getSuspensionMessage(guard.suspensionReason),
          });
        }

        if (guard?.isLocked) {
          throw new APIError('TOO_MANY_REQUESTS', {
            message: MESSAGES.LOGIN_LOCKED_OUT,
          });
        }
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email') {
        return;
      }

      const returned = ctx.context.returned;
      if (isAPIError(returned)) {
        if (returned.statusCode === 401) {
          const email = extractEmailFromBody(ctx.body);
          if (email) {
            await recordFailedLoginAttempt(email);
          }
          throw new APIError('UNAUTHORIZED', {
            message: MESSAGES.INVALID_CREDENTIALS,
          });
        }
        return;
      }

      const userId = ctx.context.newSession?.user.id ?? extractUserIdFromReturned(returned);
      if (userId) {
        await resetFailedLoginAttempts(userId);
      }
    }),
  },
});
