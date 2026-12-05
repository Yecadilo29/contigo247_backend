import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { notificationsService } from '../notifications.service.js';
import { notificationsRepository } from '../notifications.repository.js';

vi.mock('../notifications.repository.js');
vi.mock('../providers/email.provider.js', () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../providers/sms.provider.js', () => ({
  sendSms: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../providers/push.provider.js', () => ({
  sendPush: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../providers/inapp.provider.js', () => ({
  sendInApp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockedRepo = notificationsRepository as unknown as {
  [K in keyof typeof notificationsRepository]: MockedFunction<typeof notificationsRepository[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeNotification(overrides: object = {}) {
  return {
    id: 'notif-id-1',
    userId: 'user-id-1',
    channel: 'IN_APP',
    type: 'REQUEST_UPDATED',
    title: 'Solicitud actualizada',
    message: 'Tu solicitud cambió de estado',
    metadata: null,
    read: false,
    readAt: null,
    status: 'SENT',
    failureReason: null,
    sentAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

// ─── send (fire-and-forget) ───────────────────────────

describe('notificationsService.send', () => {
  beforeEach(() => vi.clearAllMocks());

  it('dispatches IN_APP notification without throwing', () => {
    mockedRepo.create.mockResolvedValue(makeNotification() as any);
    mockedRepo.markSent.mockResolvedValue(makeNotification() as any);

    // send() is fire-and-forget (setImmediate) — should not throw
    expect(() =>
      notificationsService.send({
        userId: 'user-id-1',
        channel: 'IN_APP',
        type: 'REQUEST_UPDATED',
        title: 'Test',
        message: 'Test message',
      }),
    ).not.toThrow();
  });

  it('dispatches EMAIL notification without throwing', () => {
    mockedRepo.create.mockResolvedValue(makeNotification({ channel: 'EMAIL' }) as any);
    mockedRepo.markSent.mockResolvedValue(makeNotification({ channel: 'EMAIL' }) as any);

    expect(() =>
      notificationsService.send({
        userId: 'user-id-1',
        channel: 'EMAIL',
        type: 'CASE_ASSIGNED',
        title: 'Caso asignado',
        message: 'Se te asignó un caso',
      }),
    ).not.toThrow();
  });
});

// ─── markRead ─────────────────────────────────────────

describe('notificationsService.markRead', () => {
  beforeEach(() => vi.clearAllMocks());

  it('marks notification as read for owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeNotification() as any);
    mockedRepo.markRead.mockResolvedValue(makeNotification({ read: true, readAt: new Date() }) as any);

    const result = await notificationsService.markRead('notif-id-1', 'user-id-1');

    expect(result.read).toBe(true);
    expect(mockedRepo.markRead).toHaveBeenCalledWith('notif-id-1');
  });

  it('throws NotFoundError for non-existent notification', async () => {
    mockedRepo.findById.mockResolvedValue(null);

    await expect(
      notificationsService.markRead('nonexistent', 'user-id-1'),
    ).rejects.toThrow(expect.objectContaining({ statusCode: 404 }));
  });

  it('throws AuthorizationError if notification belongs to another user', async () => {
    mockedRepo.findById.mockResolvedValue(makeNotification({ userId: 'other-user' }) as any);

    await expect(
      notificationsService.markRead('notif-id-1', 'user-id-1'),
    ).rejects.toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('is idempotent — does not error if already read', async () => {
    const alreadyRead = makeNotification({ read: true, readAt: new Date() });
    mockedRepo.findById.mockResolvedValue(alreadyRead as any);
    mockedRepo.markRead.mockResolvedValue(alreadyRead as any);

    const result = await notificationsService.markRead('notif-id-1', 'user-id-1');

    expect(result.read).toBe(true);
  });
});

// ─── markAllRead ──────────────────────────────────────

describe('notificationsService.markAllRead', () => {
  beforeEach(() => vi.clearAllMocks());

  it('marks all unread notifications as read', async () => {
    mockedRepo.markAllRead.mockResolvedValue(5);

    await notificationsService.markAllRead('user-id-1');

    expect(mockedRepo.markAllRead).toHaveBeenCalledWith('user-id-1');
  });
});

// ─── getUnreadCount ───────────────────────────────────

describe('notificationsService.getUnreadCount', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns unread count for user', async () => {
    mockedRepo.countUnread.mockResolvedValue(7);

    const count = await notificationsService.getUnreadCount('user-id-1');

    expect(count).toBe(7);
    expect(mockedRepo.countUnread).toHaveBeenCalledWith('user-id-1');
  });
});

// ─── list ─────────────────────────────────────────────

describe('notificationsService.list', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns paginated notifications for user', async () => {
    mockedRepo.findMany.mockResolvedValue([makeNotification() as any]);
    mockedRepo.count.mockResolvedValue(1);

    const result = await notificationsService.list('user-id-1', { page: 1, limit: 20 });

    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('filters by read status when provided', async () => {
    mockedRepo.findMany.mockResolvedValue([]);
    mockedRepo.count.mockResolvedValue(0);

    const result = await notificationsService.list('user-id-1', {
      page: 1,
      limit: 20,
      read: false,
    });

    expect(result.data).toHaveLength(0);
    // Verify repo was called with read filter
    expect(mockedRepo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-id-1', read: false }),
    );
  });
});
