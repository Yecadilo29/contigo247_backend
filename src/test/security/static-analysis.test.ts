import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Regression guards over the source code itself. They fail the build if someone reintroduces a pattern
 * that previously caused (or would cause) a vulnerability. They need no database, network or browser.
 */

const BACKEND_SRC = resolve(__dirname, '../..');
const FRONTEND_SRC = resolve(__dirname, '../../../../frontend/src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === '__tests__' || name === 'test') continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** Removes // and block comments so documentation that mentions a pattern doesn't trigger it. */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const backendFiles = walk(BACKEND_SRC).map((f) => ({ file: relative(BACKEND_SRC, f), code: stripComments(readFileSync(f, 'utf8')) }));
const frontendFiles = walk(FRONTEND_SRC).map((f) => ({ file: relative(FRONTEND_SRC, f), code: stripComments(readFileSync(f, 'utf8')) }));

function offenders(files: typeof backendFiles, pattern: RegExp, allow: string[] = []): string[] {
  return files.filter((f) => pattern.test(f.code) && !allow.includes(f.file)).map((f) => f.file);
}

describe('backend source hygiene', () => {
  it('sees the source tree', () => {
    expect(backendFiles.length).toBeGreaterThan(40);
    expect(frontendFiles.length).toBeGreaterThan(30);
  });

  it('never builds SQL from strings ($queryRawUnsafe / $executeRawUnsafe)', () => {
    expect(offenders(backendFiles, /\$(query|execute)RawUnsafe/)).toEqual([]);
  });

  it('never evaluates dynamic code', () => {
    expect(offenders(backendFiles, /\beval\s*\(|new\s+Function\s*\(/)).toEqual([]);
  });

  it('spawns processes only from the startup migration runner, with fixed arguments', () => {
    expect(offenders(backendFiles, /child_process/, ['bootstrap/database.ts'])).toEqual([]);
    const runner = backendFiles.find((f) => f.file.endsWith('bootstrap/database.ts'))!;
    expect(runner.code).not.toMatch(/shell\s*:\s*true|exec(Sync)?\(/); // no shell, no string commands
  });

  it('never uses Math.random (security tokens come from node:crypto)', () => {
    expect(offenders(backendFiles, /Math\.random\s*\(/)).toEqual([]);
  });

  it('does not log with console.* (the redacting pino logger is the only sink)', () => {
    // env.ts reports configuration errors before the logger can be created
    expect(offenders(backendFiles, /console\.(log|info|debug)\s*\(/, ['config/env.ts'])).toEqual([]);
  });

  it('has no hard-coded credentials', () => {
    const pattern = /\b(password|passwd|secret|apikey|api_key|token)\w*\s*[:=]\s*['"`][^'"`\s]{8,}['"`]/i;
    expect(offenders(backendFiles, pattern)).toEqual([]);
  });

  it('only the auth layer (and log redaction rules) ever mention passwordHash', () => {
    // logger.ts / auditLogger.ts only list the field in their redaction rules
    const allowed = ['modules/auth/auth.repository.ts', 'modules/auth/auth.service.ts', 'config/logger.ts', 'middlewares/auditLogger.ts', 'bootstrap/base-data.ts'];
    const found = offenders(backendFiles, /passwordHash/, allowed);
    expect(found).toEqual([]);
  });

  it('does not use bcrypt / md5 / sha1 for passwords', () => {
    expect(offenders(backendFiles, /bcrypt|createHash\(\s*['"](md5|sha1)['"]/)).toEqual([]);
  });
});

describe('route protection', () => {
  const routeFiles = backendFiles.filter((f) => f.file.endsWith('.routes.ts'));

  it('finds every module router', () => {
    expect(routeFiles.map((f) => f.file).length).toBeGreaterThanOrEqual(10);
  });

  it('every router except auth requires authentication for all of its routes', () => {
    const unprotected = routeFiles
      .filter((f) => !f.file.includes('auth/auth.routes'))
      .filter((f) => !/router\.use\(\s*authenticate/.test(f.code))
      .map((f) => f.file);
    expect(unprotected).toEqual([]);
  });

  it('auth router: only credential endpoints are public; the rest require a token', () => {
    const auth = routeFiles.find((f) => f.file.includes('auth/auth.routes'))!;
    const publicRoutes = [...auth.code.matchAll(/router\.(?:get|post|put|patch|delete)\(\s*'([^']+)'(?![^;]*authenticate)/g)].map((m) => m[1]);
    expect(publicRoutes.sort()).toEqual(
      ['/forgot-password', '/login', '/logout', '/refresh', '/register', '/resend-verification', '/reset-password', '/verify-email'].sort(),
    );
  });

  it('admin and advisor routers enforce a role check at router level', () => {
    for (const name of ['admin/admin.routes', 'advisor/advisor.routes']) {
      const f = routeFiles.find((r) => r.file.includes(name))!;
      expect(/router\.use\([^)]*authorize\(/.test(f.code)).toBe(true);
    }
  });

  it('every router with :id parameters validates them as UUIDs', () => {
    const missing = routeFiles
      .filter((f) => /\/:id\b/.test(f.code) && !/router\.param\(\s*'id'\s*,\s*uuidParam/.test(f.code))
      .map((f) => f.file);
    expect(missing).toEqual([]);
  });

  it('mutating admin-only user routes are role-restricted', () => {
    const users = routeFiles.find((f) => f.file.includes('users/users.routes'))!;
    const unrestricted = [...users.code.matchAll(/router\.(patch|post|delete|put)\(([^;]*?)\);/gs)]
      .filter((m) => !/authorize\(/.test(m[2]!) && !/\/me\b/.test(m[2]!))
      .map((m) => m[2]!.slice(0, 60));
    expect(unrestricted).toEqual([]);
  });
});

describe('frontend source hygiene', () => {
  it('never injects raw HTML', () => {
    expect(offenders(frontendFiles, /dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\(|\beval\s*\(/)).toEqual([]);
  });

  it('never stores tokens in web storage or readable cookies', () => {
    expect(offenders(frontendFiles, /(localStorage|sessionStorage)\s*\.\s*(setItem|getItem)|document\.cookie/)).toEqual([]);
  });

  it('never hard-codes the API origin (always same-origin /api/v1)', () => {
    expect(offenders(frontendFiles, /https?:\/\/(localhost|127\.0\.0\.1)[:/]/)).toEqual([]);
  });

  it('uses client-side links, not full-page reloads, for navigation', () => {
    expect(offenders(frontendFiles, /<a\s+href=\s*["'{]\/|window\.location\.(href|assign|replace)\s*=/)).toEqual([]);
  });

  it('only opens external windows with noopener', () => {
    const bad = frontendFiles
      .filter((f) => /target=["']_blank["']/.test(f.code) && !/noopener/.test(f.code))
      .map((f) => f.file);
    expect(bad).toEqual([]);
  });
});
