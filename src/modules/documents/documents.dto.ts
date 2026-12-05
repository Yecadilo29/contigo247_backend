import { z } from 'zod';
import { allowedMimeTypes, maxFileSizeBytes } from '../../config/env.js';

// ─── Enums (mirror Prisma) ─────────────────────────────

export const DocumentTypeEnum = z.enum([
  'CEDULA',
  'EPS_CARD',
  'MEDICAL_ORDER',
  'AUTHORIZATION',
  'LAB_RESULT',
  'PRESCRIPTION',
  'DISCHARGE_SUMMARY',
  'CONSENT_FORM',
  'INVOICE',
  'REPORT',
  'OTHER',
]);

export const DocumentFileStatusEnum = z.enum(['PENDING', 'UPLOADED', 'FAILED', 'DELETED']);

// ─── DTOs ─────────────────────────────────────────────

export const InitiateUploadDto = z.object({
  type: DocumentTypeEnum,
  name: z
    .string({ required_error: 'El nombre del documento es requerido' })
    .trim()
    .min(1, 'El nombre no puede estar vacío')
    .max(200, 'El nombre no puede superar 200 caracteres'),
  description: z.string().trim().max(500).optional(),
  mimeType: z
    .string({ required_error: 'El tipo de archivo es requerido' })
    .refine((mime) => allowedMimeTypes.includes(mime), {
      message: `Tipo de archivo no permitido. Permitidos: ${allowedMimeTypes.join(', ')}`,
    }),
  sizeBytes: z
    .number({ required_error: 'El tamaño del archivo es requerido' })
    .int()
    .min(1, 'El archivo no puede estar vacío')
    .max(maxFileSizeBytes, `El archivo excede el tamaño máximo de ${Math.floor(maxFileSizeBytes / 1024 / 1024)} MB`),
  requestId: z.string().uuid('ID de solicitud inválido').optional(),
  beneficiaryId: z.string().uuid('ID de beneficiario inválido').optional(),
  expiresAt: z.string().date('Fecha de expiración inválida').optional(),
});

export type InitiateUploadDto = z.infer<typeof InitiateUploadDto>;

export const ListDocumentsQueryDto = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  type: DocumentTypeEnum.optional(),
  requestId: z.string().uuid().optional(),
  beneficiaryId: z.string().uuid().optional(),
  status: DocumentFileStatusEnum.optional(),
});

export type ListDocumentsQueryDto = z.infer<typeof ListDocumentsQueryDto>;

// ─── Response Interface ───────────────────────────────

/** The storage key is internal and never leaves the server. */
export interface DocumentResponse {
  id: string;
  userId: string;
  requestId: string | null;
  beneficiaryId: string | null;
  type: string;
  name: string;
  description: string | null;
  mimeType: string;
  sizeBytes: number;
  status: string;
  uploadedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InitiateUploadResponse {
  document: DocumentResponse;
  /** URL the browser must PUT the file to */
  uploadUrl: string;
  /** Headers that must be sent with the PUT (they are part of the signature) */
  uploadHeaders: Record<string, string>;
  expiresIn: number; // seconds
}
