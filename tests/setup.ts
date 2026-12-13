import 'dotenv/config';

function resolveTestDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) {
    return process.env.TEST_DATABASE_URL;
  }

  if (process.env.DATABASE_URL) {
    try {
      const url = new URL(process.env.DATABASE_URL);
      if (!url.pathname.endsWith('_test')) {
        url.pathname = '/educonnect_test';
      }
      return url.toString();
    } catch {
      // Fall through to default local test URL.
    }
  }

  return 'postgresql://postgres:postgres@localhost:5432/educonnect_test';
}

process.env.NODE_ENV = 'test';
process.env.PORT ??= '4000';
process.env.DATABASE_URL = resolveTestDatabaseUrl();
process.env.CORS_ORIGIN ??= 'http://localhost:3000';
process.env.LOG_LEVEL = 'silent';
process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-characters-long';
process.env.BETTER_AUTH_URL ??= 'http://localhost:4000';
process.env.SUPABASE_URL ??= 'https://test-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-supabase-service-role-key';
process.env.SUPABASE_STORAGE_BUCKET ??= 'educonnect-resources';
process.env.GEMINI_API_KEY ??= 'test-gemini-api-key';
process.env.GEMINI_EMBEDDING_MODEL ??= 'gemini-embedding-001';
process.env.RESEND_API_KEY ??= 'test-resend-api-key';
