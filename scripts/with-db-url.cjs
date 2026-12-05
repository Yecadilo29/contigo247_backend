#!/usr/bin/env node
/**
 * Runs a command (prisma migrate, tsx prisma/seed.ts, prisma studio…) after building
 * DATABASE_URL from the individual variables DB_HOST, DB_PORT, DB_NAME, DB_USER,
 * DB_PASSWORD (+ optional DB_SCHEMA, DB_SSL).
 *
 * Why it exists: the Prisma CLI only reads the connection from one URL variable.
 * That URL is built here, in memory, for the child process only; it is never
 * written to disk and you never have to configure it yourself.
 *
 * Usage: node scripts/with-db-url.cjs <command> [args...]
 * Mirrors src/config/db-url.ts — keep both in sync.
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
} catch {
  // dotenv is optional here: variables may already come from the environment (Docker, CI)
}

const REQUIRED = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missing = REQUIRED.filter((k) => !process.env[k]);

if (missing.length > 0) {
  console.error(`Faltan variables de base de datos: ${missing.join(', ')}`);
  console.error('Define DB_HOST, DB_PORT, DB_NAME, DB_USER y DB_PASSWORD en backend/.env');
  process.exit(1);
}

const port = process.env.DB_PORT || '5432';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  console.error(`DB_PORT inválido: "${port}"`);
  process.exit(1);
}

const query = new URLSearchParams({ schema: process.env.DB_SCHEMA || 'public' });
if (process.env.DB_SSL === 'true') query.set('sslmode', 'require');

process.env.DATABASE_URL =
  `postgresql://${encodeURIComponent(process.env.DB_USER)}:${encodeURIComponent(process.env.DB_PASSWORD)}` +
  `@${process.env.DB_HOST}:${port}/${encodeURIComponent(process.env.DB_NAME)}?${query.toString()}`;

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error('Uso: node scripts/with-db-url.cjs <comando> [args...]');
  process.exit(1);
}

// Prefer binaries from node_modules/.bin (pnpm exec semantics) without needing a shell
const binDir = path.resolve(__dirname, '..', 'node_modules', '.bin');
process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH}`;

const child = spawn(cmd, args, {
  stdio: 'inherit',
  env: process.env,
  shell: process.platform === 'win32',
});
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
child.on('error', (err) => {
  console.error(`No se pudo ejecutar "${cmd}": ${err.message}`);
  process.exit(1);
});
