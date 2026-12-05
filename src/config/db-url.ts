// ─── Database connection from individual variables ─────
//
// The app never receives a ready-made connection string: it is assembled here
// from DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD (+ optional DB_SCHEMA, DB_SSL).
//
// NOTE: scripts/with-db-url.cjs mirrors this logic for the Prisma CLI
// (migrate, seed, studio), which can only read a URL from the environment.
// Keep both in sync; db-url.test.ts covers this implementation.

export interface DbConnectionParts {
  host: string;
  port: number;
  name: string;
  user: string;
  password: string;
  schema?: string;
  ssl?: boolean;
}

/**
 * Builds a PostgreSQL URL. User and password are percent-encoded so characters
 * such as @ : / # ? % in a password cannot break the URL.
 */
export function buildDatabaseUrl(parts: DbConnectionParts): string {
  const user = encodeURIComponent(parts.user);
  const password = encodeURIComponent(parts.password);
  const query = new URLSearchParams({ schema: parts.schema ?? 'public' });
  if (parts.ssl) query.set('sslmode', 'require');

  return `postgresql://${user}:${password}@${parts.host}:${parts.port}/${encodeURIComponent(
    parts.name,
  )}?${query.toString()}`;
}
