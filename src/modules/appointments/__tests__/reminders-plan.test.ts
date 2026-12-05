import { describe, expect, it, vi } from 'vitest';

// Importing the service pulls in the repositories; no test here may reach a real database
vi.mock('../../../config/database.js', () => ({ prisma: {} }));

import { planReminders } from '../appointments.service.js';

const HOUR = 3_600_000;

describe('planReminders', () => {
  const now = Date.parse('2026-11-10T12:00:00Z');

  it('plans 24 h and 2 h before an appointment that is far enough away', () => {
    const at = new Date(now + 48 * HOUR);
    const plan = planReminders(at, now);
    expect(plan.map((p) => p.scheduledAt.getTime())).toEqual([at.getTime() - 24 * HOUR, at.getTime() - 2 * HOUR]);
  });

  it('skips reminders whose time has already passed', () => {
    const at = new Date(now + 5 * HOUR); // the 24 h one would be in the past
    expect(planReminders(at, now)).toHaveLength(1);
    expect(planReminders(new Date(now + HOUR), now)).toHaveLength(0);
  });
});
