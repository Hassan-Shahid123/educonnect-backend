export interface PgErrorInfo {
  code: string;
  constraint?: string;
}

function isPgErrorInfo(err: unknown): err is PgErrorInfo {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string'
  );
}

/** Extracts a PostgreSQL error code (and optional constraint name) from raw or Drizzle-wrapped errors. */
export function extractPgError(err: unknown): PgErrorInfo | null {
  if (isPgErrorInfo(err)) {
    return err;
  }
  if (typeof err === 'object' && err !== null && 'cause' in err) {
    const cause = (err as { cause: unknown }).cause;
    if (isPgErrorInfo(cause)) {
      return cause;
    }
  }
  return null;
}
