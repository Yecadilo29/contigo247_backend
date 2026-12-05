import { z } from 'zod';

const HealthRegimeEnum = z.enum(['CONTRIBUTIVO', 'SUBSIDIADO', 'ESPECIAL', 'EXCEPCION']);
const DocumentTypeEnum = z.enum(['CC', 'CE', 'TI', 'PA', 'RC', 'PEP', 'PPT', 'NIT']);
const RelationshipEnum = z.enum(['SELF', 'SPOUSE', 'CHILD', 'PARENT', 'SIBLING', 'GRANDPARENT', 'OTHER']);

const birthDate = z
  .string({ required_error: 'La fecha de nacimiento es requerida' })
  .date('Formato de fecha inválido (AAAA-MM-DD)')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return d.getTime() <= Date.now() && d.getUTCFullYear() >= 1900;
  }, 'La fecha de nacimiento no es válida');

const phone = z.string().regex(/^\+?[0-9]{7,15}$/, 'Número de teléfono inválido');

// ─── Create ───────────────────────────────────────────
export const CreateBeneficiaryDto = z
  .object({
    firstName: z.string().min(2, 'El nombre es muy corto').max(100).trim(),
    lastName: z.string().min(2, 'El apellido es muy corto').max(100).trim(),
    documentType: DocumentTypeEnum,
    documentNumber: z
      .string()
      .trim()
      .min(4, 'El número de documento debe tener al menos 4 caracteres')
      .max(20)
      .regex(/^[A-Za-z0-9-]+$/, 'El número de documento solo admite letras, números y guion'),
    birthDate,
    relationship: RelationshipEnum,
    healthRegime: HealthRegimeEnum,
    epsName: z.string().min(2).max(150).trim(),
    epsCode: z.string().max(20).trim().optional(),
    affiliationNum: z.string().max(30).trim().optional(),
    phone: phone.optional(),
    email: z.string().email('Correo inválido').max(254).toLowerCase().optional(),
    notes: z.string().max(1000).trim().optional(),
  })
  .strict();
export type CreateBeneficiaryDtoType = z.infer<typeof CreateBeneficiaryDto>;

// ─── Update (document identity is immutable; optional fields can be cleared with null) ───
export const UpdateBeneficiaryDto = z
  .object({
    firstName: z.string().min(2).max(100).trim(),
    lastName: z.string().min(2).max(100).trim(),
    birthDate,
    relationship: RelationshipEnum,
    healthRegime: HealthRegimeEnum,
    epsName: z.string().min(2).max(150).trim(),
    epsCode: z.string().max(20).trim().nullable(),
    affiliationNum: z.string().max(30).trim().nullable(),
    phone: phone.nullable(),
    email: z.string().email('Correo inválido').max(254).toLowerCase().nullable(),
    notes: z.string().max(1000).trim().nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Indica al menos un campo para actualizar' });
export type UpdateBeneficiaryDtoType = z.infer<typeof UpdateBeneficiaryDto>;

// ─── List Query ───────────────────────────────────────
export const ListBeneficiariesQueryDto = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().max(100).trim().optional(),
});
export type ListBeneficiariesQueryDtoType = z.infer<typeof ListBeneficiariesQueryDto>;

// ─── Response type ────────────────────────────────────
export interface BeneficiaryResponse {
  id: string;
  userId: string;
  firstName: string;
  lastName: string;
  documentType: string;
  documentNumber: string;
  birthDate: string;
  relationship: string;
  healthRegime: string;
  epsName: string;
  epsCode: string | null;
  affiliationNum: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
