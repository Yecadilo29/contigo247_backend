const UNITS: Record<string, number> = {
  s: 1,
  m: 60,
  h: 60 * 60,
  d: 24 * 60 * 60,
};

/**
 * Parses "900", "15m", "12h", "7d" into seconds. Throws on anything else so a typo in
 * JWT_ACCESS_EXPIRES_IN fails at startup instead of producing tokens that never expire.
 */
export function parseDurationSeconds(value: string): number {
  const trimmed = value.trim();
  const match = /^(\d+)\s*([smhd])?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid duration "${value}". Use a number of seconds or a value like 15m, 12h, 7d.`);
  }
  const amount = Number(match[1]);
  const unit = match[2] ?? 's';
  const seconds = amount * (UNITS[unit] ?? 1);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`Invalid duration "${value}": must be greater than zero.`);
  }
  return seconds;
}
