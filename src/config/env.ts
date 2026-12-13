import 'dotenv/config';
import { z } from 'zod';

const PRODUCTION_REQUIRED_KEYS = [
  'BETTER_AUTH_SECRET',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'GEMINI_API_KEY',
] as const;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, 'BETTER_AUTH_SECRET must be at least 32 characters')
      .optional(),
    BETTER_AUTH_URL: z.url('BETTER_AUTH_URL must be a valid URL').default('http://localhost:4000'),
    SUPABASE_URL: z.url('SUPABASE_URL must be a valid URL').optional(),
    SUPABASE_SERVICE_ROLE_KEY: z
      .string()
      .min(1, 'SUPABASE_SERVICE_ROLE_KEY cannot be empty')
      .optional(),
    SUPABASE_STORAGE_BUCKET: z.string().min(1).default('educonnect-resources'),
    GEMINI_API_KEY: z.string().min(1, 'GEMINI_API_KEY cannot be empty').optional(),
    GEMINI_EMBEDDING_MODEL: z
      .string()
      .min(1, 'GEMINI_EMBEDDING_MODEL cannot be empty')
      .default('gemini-embedding-001'),
    RESEND_API_KEY: z.string().min(1, 'RESEND_API_KEY cannot be empty').optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== 'production') {
      return;
    }

    for (const key of PRODUCTION_REQUIRED_KEYS) {
      if (!data[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required in production`,
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Validates environment variables against the application schema.
 * Throws an error with readable issue details if validation fails.
 */
export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    const message = `Invalid environment configuration:\n${details}`;
    console.error(message);
    throw new Error(message);
  }

  return result.data;
}

export const env = parseEnv();
