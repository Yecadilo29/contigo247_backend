import pino, { type Logger } from 'pino';
import { env, isDevelopment, isTest } from './env.js';

/**
 * Anything that can carry credentials or personal data is censored before it reaches the logs.
 * Paths use pino's fast-redact syntax; wildcards cover one nesting level.
 */
const redactPaths = [
  'password',
  'passwordHash',
  'passwordConfirm',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'tokenHash',
  'authorization',
  'cookie',
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'body.password',
  'body.passwordConfirm',
  'body.currentPassword',
  'body.newPassword',
  'body.token',
  '*.password',
  '*.passwordHash',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
];

// Pretty printing runs in a worker thread and is slow: only use it on an interactive terminal.
const pretty = isDevelopment && Boolean(process.stdout.isTTY);

export const logger: Logger = pino({
  level: env.LOG_LEVEL ?? (isTest ? 'silent' : isDevelopment ? 'debug' : 'info'),
  redact: {
    paths: redactPaths,
    censor: '[REDACTED]',
  },
  ...(pretty && {
    transport: {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
        ignore: 'pid,hostname',
      },
    },
  }),
  base: {
    service: 'contigo247-api',
    env: env.NODE_ENV,
  },
});

export default logger;
