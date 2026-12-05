#!/usr/bin/env node
/**
 * Verificación previa a `pnpm run dev` (sin dependencias). Deja el entorno listo y explica los problemas:
 *   1. Node >= 22
 *   2. Si falta backend/.env lo crea desde .env.example con secretos JWT aleatorios (solo desarrollo)
 *   3. Avisa si PostgreSQL no responde en DB_HOST:DB_PORT (el servidor reintenta; esto solo orienta)
 * Nunca imprime contraseñas ni secretos.
 */
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const root = path.resolve(__dirname, '..');

const PROJECT = 'backend';
const REQUIRED_DEV = ['tsx', 'typescript'];
const REQUIRED_BINS = ['prisma', 'tsx'];
const envPath = path.join(root, '.env');
const examplePath = path.join(root, '.env.example');

// ── Dependencias instaladas ─────────────────────────────────────────────────────────────────────
// Si `pnpm install` se cortó (internet/DNS inestable) node_modules queda a medias y el error que
// verías después ("prisma no se reconoce...", "Cannot find module...") no explica la causa real.
function missingDependencies() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const modules = path.join(root, 'node_modules');
  const names = [...Object.keys(pkg.dependencies || {}), ...REQUIRED_DEV];
  const missing = names.filter((n) => !fs.existsSync(path.join(modules, ...n.split('/'), 'package.json')));
  for (const bin of REQUIRED_BINS) {
    const found = ['', '.cmd', '.CMD', '.ps1'].some((ext) => fs.existsSync(path.join(modules, '.bin', bin + ext)));
    if (!found) missing.push(`.bin/${bin}`);
  }
  return missing;
}

function explainBrokenInstall(missing) {
  const shown = missing.slice(0, 8).join(', ') + (missing.length > 8 ? `… (+${missing.length - 8})` : '');
  console.error(`\n✖ Las dependencias de ${PROJECT} no están instaladas completas (faltan: ${shown}).`);
  console.error('  Casi siempre es porque "pnpm install" se interrumpió por internet/DNS inestable.\n');
  require('node:dns').lookup('registry.npmjs.org', (err) => {
    if (err) {
      console.error(`  ► Tu equipo NO resuelve registry.npmjs.org (${err.code || err.message}). Prueba, en este orden:`);
      console.error('     1. Cambiar de red (otra WiFi o datos del celular) y desactivar VPN / proxy / antivirus web.');
      console.error('     2. Usar DNS públicos (8.8.8.8 y 1.1.1.1) en el adaptador de red de Windows.');
      console.error('     3. Ejecutar "ipconfig /flushdns" en PowerShell.');
    } else {
      console.error('  ► Tu equipo sí resuelve registry.npmjs.org; la conexión es lenta o se corta. Reintenta la instalación.');
    }
    console.error(`\n  Cuando tengas conexión, estando en la carpeta ${PROJECT}:`);
    console.error('     pnpm install          (si se corta, vuelve a ejecutarlo: continúa donde se quedó)');
    console.error('     pnpm run dev\n');
    process.exit(1);
  });
}

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  console.error(`\n✖ Node ${process.versions.node} es demasiado antiguo: este proyecto necesita Node 22 o superior.`);
  console.error('  Instala Node 22 LTS (https://nodejs.org) y vuelve a ejecutar "pnpm install".\n');
  process.exit(1);
}

// ── Archivos de versiones anteriores ───────────────────────────────────────────────────────────
// Si se copió una versión nueva ENCIMA de una carpeta vieja, pueden quedar dos migraciones "..._init":
// la segunda falla con "type already exists" y el backend no arranca. Las anteriores se apartan
// (no se borran) a prisma/migraciones-obsoletas/.
function quarantineOldInitMigrations() {
  const dir = path.join(root, 'prisma', 'migrations');
  if (!fs.existsSync(dir)) return;
  const inits = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /_init$/.test(d.name))
    .map((d) => d.name)
    .sort();
  if (inits.length < 2) return;
  const target = path.join(root, 'prisma', 'migraciones-obsoletas');
  fs.mkdirSync(target, { recursive: true });
  for (const name of inits.slice(0, -1)) {
    try {
      fs.renameSync(path.join(dir, name), path.join(target, name));
      console.log(`\n✔ Aparté la migración antigua "${name}" (quedó en prisma/migraciones-obsoletas). Se usa "${inits[inits.length - 1]}".`);
    } catch (err) {
      console.error(`\n✖ Hay dos migraciones "_init" y no pude apartar "${name}" (${err.code || err.message}).`);
      console.error(`  Mueve la carpeta backend/prisma/migrations/${name} fuera de "migrations" y vuelve a ejecutar.\n`);
      process.exit(1);
    }
  }
}

function main() {
  quarantineOldInitMigrations();

  if (!fs.existsSync(envPath)) {
    if (!fs.existsSync(examplePath)) {
      console.error('\n✖ No existe backend/.env ni backend/.env.example.\n');
      process.exit(1);
    }
    const secret = () => randomBytes(32).toString('hex');
    const created = fs
      .readFileSync(examplePath, 'utf8')
      .replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${secret()}`)
      .replace(/^JWT_REFRESH_SECRET=.*$/m, `JWT_REFRESH_SECRET=${secret()}`);
    fs.writeFileSync(envPath, created, { mode: 0o600 });
    console.log('\n✔ Creé backend/.env a partir de .env.example (con secretos JWT aleatorios).');
    console.log('  ► Revisa DB_HOST, DB_PORT, DB_NAME, DB_USER y DB_PASSWORD: deben ser los de TU PostgreSQL.\n');
  }

  // Lectura mínima de .env (KEY=VALUE) sin cargar dependencias
  const values = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trimStart().startsWith('#')) values[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  const get = (key, fallback = '') => process.env[key] || values[key] || fallback;

  const missing = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'].filter((k) => !get(k));
  if (missing.length > 0) {
    console.error(`\n✖ Faltan variables en backend/.env: ${missing.join(', ')}\n`);
    process.exit(1);
  }

  const host = get('DB_HOST');
  const port = Number(get('DB_PORT', '5432'));

  const socket = net.connect({ host, port, timeout: 3000 });
  socket.on('connect', () => {
    socket.destroy();
  });
  socket.on('timeout', () => socket.destroy(new Error('timeout')));
  socket.on('error', () => {
    console.warn(`\n⚠ No hay respuesta de PostgreSQL en ${host}:${port}.`);
    console.warn('  Enciende tu servidor PostgreSQL (o corrige DB_HOST / DB_PORT en backend/.env).');
    console.warn('  El backend reintentará conectarse unos segundos al arrancar.\n');
  });
}

const missing = missingDependencies();
if (missing.length > 0) explainBrokenInstall(missing);
else main();
