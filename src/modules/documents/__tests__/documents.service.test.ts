import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest';
import { documentsService } from '../documents.service.js';
import { documentsRepository } from '../documents.repository.js';
import { storageProvider } from '../../../common/providers/storage.provider.js';
import {
  NotFoundError,
  AuthorizationError,
} from '../../../common/errors/AppError.js';

vi.mock('../documents.repository.js');
vi.mock('../../../common/providers/storage.provider.js');
vi.mock('../../../config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockedRepo = documentsRepository as unknown as {
  [K in keyof typeof documentsRepository]: MockedFunction<typeof documentsRepository[K]>;
};

const mockedStorage = storageProvider as unknown as {
  [K in keyof typeof storageProvider]: MockedFunction<typeof storageProvider[K]>;
};

// ─── Helpers ──────────────────────────────────────────

function makeDocument(overrides: object = {}) {
  return {
    id: 'doc-id-1',
    userId: 'user-id-1',
    requestId: null,
    fileName: 'examen.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 204800,
    storageKey: 'uploads/user-id-1/examen.pdf',
    status: 'PENDING',
    uploadedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

// ─── initiateUpload ────────────────────────────────────

describe('documentsService.initiateUpload', () => {
  const dto = {
    fileName: 'examen.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 204800,
  };

  beforeEach(() => vi.clearAllMocks());

  it('creates pending document and returns presigned URL', async () => {
    mockedRepo.create.mockResolvedValue(makeDocument() as any);
    mockedStorage.generatePresignedUploadUrl.mockResolvedValue({
      url: 'https://s3.example.com/presigned',
      expiresIn: 300,
    });

    const result = await documentsService.initiateUpload('user-id-1', dto);

    expect(result.document.status).toBe('PENDING');
    expect(result.uploadUrl).toBeDefined();
    expect(result.uploadUrl).toContain('presigned');
    expect(mockedStorage.generatePresignedUploadUrl).toHaveBeenCalledOnce();
  });

  it('throws BusinessRuleError for unsupported MIME type', async () => {
    await expect(
      documentsService.initiateUpload('user-id-1', {
        fileName: 'malware.exe',
        mimeType: 'application/x-msdownload',
        sizeBytes: 1024,
      }),
    ).rejects.toThrow(expect.objectContaining({ code: 'UNSUPPORTED_FILE_TYPE' }));
  });

  it('throws BusinessRuleError if file exceeds size limit', async () => {
    await expect(
      documentsService.initiateUpload('user-id-1', {
        fileName: 'huge.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 52_428_801, // > 50 MB
      }),
    ).rejects.toThrow(expect.objectContaining({ code: 'FILE_TOO_LARGE' }));
  });
});

// ─── confirmUpload ─────────────────────────────────────

describe('documentsService.confirmUpload', () => {
  beforeEach(() => vi.clearAllMocks());

  it('marks document as uploaded for owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeDocument() as any);
    mockedRepo.markUploaded.mockResolvedValue(
      makeDocument({ status: 'UPLOADED', uploadedAt: new Date() }) as any,
    );

    const result = await documentsService.confirmUpload('doc-id-1', 'user-id-1');

    expect(result.status).toBe('UPLOADED');
    expect(mockedRepo.markUploaded).toHaveBeenCalledWith('doc-id-1');
  });

  it('throws NotFoundError if document does not exist', async () => {
    mockedRepo.findById.mockResolvedValue(null);

    await expect(
      documentsService.confirmUpload('nonexistent', 'user-id-1'),
    ).rejects.toThrow(NotFoundError);
  });

  it('throws AuthorizationError if user is not the owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeDocument({ userId: 'other-user' }) as any);

    await expect(
      documentsService.confirmUpload('doc-id-1', 'user-id-1'),
    ).rejects.toThrow(AuthorizationError);
  });

  it('throws BusinessRuleError if already confirmed', async () => {
    mockedRepo.findById.mockResolvedValue(
      makeDocument({ status: 'UPLOADED', uploadedAt: new Date() }) as any,
    );

    await expect(
      documentsService.confirmUpload('doc-id-1', 'user-id-1'),
    ).rejects.toThrow(expect.objectContaining({ code: 'ALREADY_UPLOADED' }));
  });
});

// ─── getDownloadUrl ────────────────────────────────────

describe('documentsService.getDownloadUrl', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns presigned download URL for owner', async () => {
    mockedRepo.findById.mockResolvedValue(makeDocument({ status: 'UPLOADED' }) as any);
    mockedStorage.generatePresignedDownloadUrl.mockResolvedValue({
      url: 'https://s3.example.com/download',
      expiresIn: 60,
    });

    const result = await documentsService.getDownloadUrl('doc-id-1', 'user-id-1', ['USER']);

    expect(result.url).toContain('download');
    expect(mockedStorage.generatePresignedDownloadUrl).toHaveBeenCalledOnce();
  });

  it('throws NotFoundError for missing document', async () => {
    mockedRepo.findById.mockResolvedValue(null);

    await expect(
      documentsService.getDownloadUrl('nonexistent', 'user-id-1', ['USER']),
    ).rejects.toThrow(NotFoundError);
  });

  it('throws AuthorizationError for non-owner non-admin', async () => {
    mockedRepo.findById.mockResolvedValue(
      makeDocument({ userId: 'other-user', status: 'UPLOADED' }) as any,
    );

    await expect(
      documentsService.getDownloadUrl('doc-id-1', 'user-id-1', ['USER']),
    ).rejects.toThrow(AuthorizationError);
  });

  it('allows admin to download any document', async () => {
    mockedRepo.findById.mockResolvedValue(
      makeDocument({ userId: 'other-user', status: 'UPLOADED' }) as any,
    );
    mockedStorage.generatePresignedDownloadUrl.mockResolvedValue({
      url: 'https://s3.example.com/download',
      expiresIn: 60,
    });

    const result = await documentsService.getDownloadUrl('doc-id-1', 'admin-id', ['ADMIN']);

    expect(result.url).toBeDefined();
  });

  it('throws BusinessRuleError if document is not yet uploaded', async () => {
    mockedRepo.findById.mockResolvedValue(makeDocument({ status: 'PENDING' }) as any);

    await expect(
      documentsService.getDownloadUrl('doc-id-1', 'user-id-1', ['USER']),
    ).rejects.toThrow(expect.objectContaining({ code: 'DOCUMENT_NOT_READY' }));
  });
});

// ─── delete ────────────────────────────────────────────

describe('documentsService.delete', () => {
  beforeEach(() => vi.clearAllMocks());

  it('deletes document and removes from storage', async () => {
    mockedRepo.findById.mockResolvedValue(makeDocument({ status: 'UPLOADED' }) as any);
    mockedStorage.deleteFile.mockResolvedValue(undefined);
    mockedRepo.delete.mockResolvedValue(undefined);

    await documentsService.delete('doc-id-1', 'user-id-1', ['USER']);

    expect(mockedStorage.deleteFile).toHaveBeenCalledWith('uploads/user-id-1/examen.pdf');
    expect(mockedRepo.delete).toHaveBeenCalledWith('doc-id-1');
  });

  it('throws AuthorizationError for non-owner', async () => {
    mockedRepo.findById.mockResolvedValue(
      makeDocument({ userId: 'other-user', status: 'UPLOADED' }) as any,
    );

    await expect(
      documentsService.delete('doc-id-1', 'user-id-1', ['USER']),
    ).rejects.toThrow(AuthorizationError);
  });
});
