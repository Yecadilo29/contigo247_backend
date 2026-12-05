import { z } from 'zod';

/** Kinds of health provider (IPS) offered in the forms. Free text in the database so new kinds need no migration. */
export const PROVIDER_TYPES = [
  'Hospital',
  'Clínica',
  'Centro médico',
  'Laboratorio clínico',
  'Centro de imágenes diagnósticas',
  'Centro de especialistas',
  'Farmacia / dispensario',
  'Telemedicina',
] as const;

export const ListProvidersQueryDto = z.object({
  search: z.string().max(100).trim().optional(),
  city: z.string().max(100).trim().optional(),
  type: z.string().max(100).trim().optional(),
  specialty: z.string().max(100).trim().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
});
export type ListProvidersQueryDto = z.infer<typeof ListProvidersQueryDto>;

const optionalText = (max: number) => z.string().max(max).trim().nullable().optional();

export const CreateProviderDto = z.object({
  name: z.string({ required_error: 'El nombre es requerido' }).min(2, 'El nombre es muy corto').max(200).trim(),
  type: z.string({ required_error: 'El tipo es requerido' }).min(2).max(100).trim(),
  specialty: optionalText(100),
  city: optionalText(100),
  address: optionalText(300),
  phone: z
    .string()
    .regex(/^\+?[0-9]{7,15}$/, 'Número de teléfono inválido')
    .nullable()
    .optional(),
  email: z.string().email('Correo inválido').max(254).toLowerCase().nullable().optional(),
  isActive: z.boolean().optional().default(true),
});
export type CreateProviderDto = z.infer<typeof CreateProviderDto>;

export const UpdateProviderDto = CreateProviderDto.partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Indica al menos un campo para actualizar' });
export type UpdateProviderDto = z.infer<typeof UpdateProviderDto>;

export interface ProviderResponse {
  id: string;
  name: string;
  type: string;
  specialty: string | null;
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  isActive: boolean;
}
