import { execFile } from 'node:child_process';
import net from 'node:net';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

// ─── Local MinIO container ────────────────────────────
//
// In development the API starts the MinIO container by itself (Docker must be running), so there is no
// manual `docker run`. It only acts when S3_ENDPOINT points to this machine and nothing answers there yet.

const CONTAINER = 'contigo247-minio';
const VOLUME = 'contigo247-minio-data';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function portOpen(host: string, port: number, timeoutMs = 1_500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: timeoutMs });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

function docker(args: string[], timeoutMs: number): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    // Credentials travel in the child's environment (not in the argument list, which `ps` can show)
    const childEnv = { ...process.env, MINIO_ROOT_USER: env.S3_ACCESS_KEY, MINIO_ROOT_PASSWORD: env.S3_SECRET_KEY };
    execFile('docker', args, { timeout: timeoutMs, windowsHide: true, env: childEnv }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout}${stderr}`.trim() || (err ? String(err.message) : '') });
    });
  });
}

const NOT_A_SERVER = /(^|[/_-])(mc|operator|console|client)([:@/_-]|$)/i;

/** Tolerates common slips when editing .env: `S3_MINIO_IMAGE=S3_MINIO_IMAGE=repo:tag`, quotes, `docker pull repo:tag`. */
function cleanImageRef(value: string): string {
  return value
    .trim()
    .replace(/^(docker\s+(pull|run)\s+)/i, '')
    .replace(/^(S3_MINIO_IMAGE\s*=\s*)+/i, '')
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

const VALID_REF = /^[A-Za-z0-9][A-Za-z0-9._\-/:@]*$/;

/** MinIO server images on this machine (local images and existing containers), best candidates first. */
async function localCandidates(): Promise<string[]> {
  const images = await docker(['images', '--format', '{{.Repository}}:{{.Tag}}'], 15_000);
  const containers = await docker(['ps', '-a', '--format', '{{.Image}}'], 15_000);
  const found = [images, containers]
    .filter((r) => r.ok)
    .flatMap((r) => r.out.split(/\r?\n/).map((l) => l.trim()))
    .filter((i) => i && !i.includes('<none>') && VALID_REF.test(i) && /minio/i.test(i) && !NOT_A_SERVER.test(i));
  const unique = [...new Set(found)];
  const official = unique.filter((i) => /(^|\/)minio\/minio(:|$)/i.test(i));
  return [...official, ...unique.filter((i) => !official.includes(i))];
}

function runArgs(ref: string, port: number, name: string): string[] {
  const common = [
    'run', '-d', '--name', CONTAINER, '--restart', 'unless-stopped',
    '-p', `127.0.0.1:${port}:9000`, '-p', `127.0.0.1:${env.S3_MINIO_CONSOLE_PORT}:9001`,
    '-e', 'MINIO_ROOT_USER', '-e', 'MINIO_ROOT_PASSWORD',
  ];
  // Bitnami images start MinIO from their own entrypoint and keep the data elsewhere
  if (/bitnami/i.test(name)) return [...common, '-v', `${VOLUME}:/bitnami/minio/data`, ref];
  return [...common, '-v', `${VOLUME}:/data`, ref, 'server', '/data', '--console-address', ':9001'];
}

/**
 * Creates and starts the container. MinIO withdrew its official images (Docker Hub and quay.io no longer allow
 * anonymous pulls), so the images already on this machine are tried first: the one S3_MINIO_IMAGE names, then
 * any MinIO server image found locally (e.g. the one your other app uses). If a name is rejected as an invalid
 * reference, the image is retried by its ID, which is always valid.
 */
async function createContainer(port: number): Promise<{ ok: boolean; out: string }> {
  const configured = cleanImageRef(env.S3_MINIO_IMAGE);
  const names = [...(await localCandidates())];
  if (VALID_REF.test(configured)) {
    const i = names.indexOf(configured);
    if (i > 0) names.splice(i, 1);
    if (i !== 0) names.unshift(configured);
  } else {
    logger.warn({ value: configured }, 'S3_MINIO_IMAGE is not a valid image name: ignoring it');
  }
  if (names.length === 0) return { ok: false, out: 'unauthorized: no MinIO image available locally' };

  let last = { ok: false, out: '' };
  for (const name of names) {
    const inspected = await docker(['image', 'inspect', '--format', '{{.Id}}', name], 15_000);
    const isLocal = inspected.ok;
    const refs = isLocal ? [name, inspected.out.trim()] : [name];
    for (const ref of refs) {
      logger.info({ image: ref === name ? name : `${name} (${ref.slice(0, 19)}…)` }, 'Creating the MinIO container');
      last = await docker(runArgs(ref, port, name), 5 * 60_000); // the first run may download the image
      if (last.ok) return last;
      if (!/invalid reference/i.test(last.out)) break;
    }
    // An image that exists locally but could not run (port busy...) will not be fixed by trying another one
    if (isLocal && !/invalid reference/i.test(last.out)) return last;
  }
  return last;
}

function explainStartFailure(detail: string): string {
  if (/unauthorized|denied|not found|manifest|repository does not exist/i.test(detail)) {
    return (
      'No MinIO image is available: MinIO removed its official images from Docker Hub and quay.io. Options: ' +
      '(1) set S3_MINIO_IMAGE to a MinIO image you already have (see "docker images") or trust; ' +
      '(2) use the MinIO you already run: S3_AUTO_START_MINIO=false, S3_ENDPOINT=<its address> and its user/password in S3_ACCESS_KEY / S3_SECRET_KEY'
    );
  }
  if (/port is already allocated|address already in use|bind/i.test(detail)) {
    return 'Port already in use: change S3_MINIO_PORT / S3_MINIO_CONSOLE_PORT in backend/.env';
  }
  return 'Could not start the MinIO container';
}

/** Starts (or creates) the local MinIO container when it is not answering. Never throws. */
export async function ensureMinioRunning(): Promise<boolean> {
  if (!env.S3_AUTO_START_MINIO) return true;

  const url = new URL(env.S3_ENDPOINT);
  if (!LOCAL_HOSTS.has(url.hostname)) return true; // remote storage: not ours to start
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));

  if (await portOpen(url.hostname, port)) return true;

  logger.info({ endpoint: env.S3_ENDPOINT }, 'MinIO is not answering: starting the Docker container');

  let inspect = await docker(
    ['inspect', '-f', '{{.State.Running}}|{{range (index .HostConfig.PortBindings "9000/tcp")}}{{.HostPort}}{{end}}', CONTAINER],
    15_000,
  );
  if (/error during connect|failed to connect|cannot connect|daemon|pipe|ENOENT|not recognized/i.test(inspect.out) && !/no such/i.test(inspect.out)) {
    logger.warn(
      { detail: inspect.out.slice(0, 200) },
      'Docker is not reachable: open Docker Desktop (or install it) so MinIO can start, or start MinIO yourself',
    );
    return false;
  }

  // A container created earlier with another host port keeps that port: recreate it (the data volume stays)
  if (inspect.ok && inspect.out.split('|')[1] !== String(port)) {
    logger.info({ from: inspect.out.split('|')[1], to: port }, 'Recreating the MinIO container with the configured port');
    await docker(['rm', '-f', CONTAINER], 30_000);
    inspect = { ok: false, out: 'No such container' };
  }

  let started: { ok: boolean; out: string };
  if (inspect.ok) {
    started = inspect.out.startsWith('true|') ? { ok: true, out: '' } : await docker(['start', CONTAINER], 30_000);
  } else {
    started = await createContainer(port);
  }
  if (!started.ok) {
    logger.warn({ detail: started.out.slice(0, 300) }, explainStartFailure(started.out));
    return false;
  }

  for (let i = 0; i < 30; i += 1) {
    if (await portOpen(url.hostname, port)) {
      logger.info({ container: CONTAINER, console: `http://127.0.0.1:${env.S3_MINIO_CONSOLE_PORT}` }, 'MinIO container is up');
      return true;
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  logger.warn({ container: CONTAINER }, 'The MinIO container started but is not answering yet');
  return false;
}

/**
 * MinIO answered 403: the credentials in .env are not the ones that server was created with.
 * - Our own container (created earlier with other credentials): recreate it with the current ones
 *   (the data volume is kept). Returns true so the caller can try again.
 * - Any other MinIO on that port: say which container it is and how to read its credentials.
 */
export async function handleRejectedCredentials(): Promise<boolean> {
  const url = new URL(env.S3_ENDPOINT);
  const port = url.port || '80';
  const found = await docker(['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'], 15_000);
  const owner = found.ok ? found.out.split(/\r?\n/)[0]?.trim() : '';

  if (owner === CONTAINER && LOCAL_HOSTS.has(url.hostname)) {
    logger.warn('The MinIO container was created with different credentials: recreating it with the ones in .env (data is kept)');
    await docker(['rm', '-f', CONTAINER], 30_000);
    const run = await createContainer(Number(port));
    if (run.ok) {
      for (let i = 0; i < 30; i += 1) {
        if (await portOpen(url.hostname, Number(port))) return true;
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
    logger.error({ detail: run.out.slice(0, 300) }, 'Could not recreate the MinIO container');
    return false;
  }

  logger.error(
    { endpoint: env.S3_ENDPOINT, container: owner || 'unknown (not started by Docker?)' },
    owner
      ? `MinIO rejected the credentials. Port ${port} belongs to the container "${owner}", which was not created by this app. ` +
          `Put ITS user and password in S3_ACCESS_KEY / S3_SECRET_KEY (backend/.env), or stop it and let the app create its own. ` +
          `To read them: docker inspect ${owner} --format "{{range .Config.Env}}{{println .}}{{end}}" (look for MINIO_ROOT_USER / MINIO_ROOT_PASSWORD).`
      : 'MinIO rejected the credentials: S3_ACCESS_KEY / S3_SECRET_KEY must match the MinIO root user and password',
  );
  return false;
}
