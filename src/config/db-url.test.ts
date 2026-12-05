import { describe, expect, it } from 'vitest';
import { buildDatabaseUrl } from './db-url.js';

describe('buildDatabaseUrl', () => {
  it('builds the URL from individual parts', () => {
    expect(
      buildDatabaseUrl({ host: 'db.local', port: 5433, name: 'contigo', user: 'app', password: 'secret' }),
    ).toBe('postgresql://app:secret@db.local:5433/contigo?schema=public');
  });

  it('percent-encodes special characters in user and password', () => {
    const url = buildDatabaseUrl({
      host: 'localhost',
      port: 5432,
      name: 'db',
      user: 'us@er',
      password: 'p@ss:w/rd#?%',
    });
    expect(url).toBe('postgresql://us%40er:p%40ss%3Aw%2Frd%23%3F%25@localhost:5432/db?schema=public');

    const parsed = new URL(url);
    expect(decodeURIComponent(parsed.password)).toBe('p@ss:w/rd#?%');
    expect(decodeURIComponent(parsed.username)).toBe('us@er');
    expect(parsed.hostname).toBe('localhost');
  });

  it('supports a custom schema and SSL', () => {
    const url = buildDatabaseUrl({
      host: 'h',
      port: 5432,
      name: 'd',
      user: 'u',
      password: 'p',
      schema: 'app',
      ssl: true,
    });
    expect(url).toBe('postgresql://u:p@h:5432/d?schema=app&sslmode=require');
  });
});
