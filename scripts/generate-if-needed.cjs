#!/usr/bin/env node
/**
 * Runs `prisma generate` only when the generated client is missing or older than prisma/schema.prisma.
 * `prisma generate` takes several seconds (more on Windows with antivirus) and used to run on EVERY `pnpm dev`.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const schema = path.join(root, 'prisma', 'schema.prisma');

function generatedClientFile() {
  try {
    const pkgDir = path.dirname(require.resolve('@prisma/client/package.json', { paths: [root] }));
    // pnpm: .../node_modules/.pnpm/@prisma+client@x/node_modules/@prisma/client  →  ../../.prisma/client
    for (const rel of [path.join('..', '..', '.prisma', 'client', 'index.js'), path.join('..', '.prisma', 'client', 'index.js')]) {
      const file = path.resolve(pkgDir, rel);
      if (fs.existsSync(file)) return file;
    }
  } catch {
    // @prisma/client not resolvable: let prisma generate deal with it
  }
  return null;
}

const client = generatedClientFile();
if (client && fs.statSync(client).mtimeMs >= fs.statSync(schema).mtimeMs) {
  console.log('✔ Prisma client al día (se omite "prisma generate").');
  process.exit(0);
}

console.log('… Generando el cliente de Prisma (cambió el esquema o falta el cliente)');
const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'prisma.cmd' : 'prisma');
const res = spawnSync(bin, ['generate'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(res.status ?? 1);
