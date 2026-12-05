/**
 * Data the application cannot work without: roles, request categories and the first SUPER_ADMIN.
 *
 * Shared by the API (runs it on every start) and by prisma/seed.ts. It must stay free of any import from
 * config/env or config/logger: the seed runs without the API's environment validation.
 * Everything here is idempotent — running it twice changes nothing.
 */
import { randomBytes } from 'node:crypto';
import { RoleName, type PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

// Same profile as the auth service (OWASP argon2id recommendation)
export const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

export const DEFAULT_ADMIN_EMAIL = 'admin@contigo247.local';

const ROLE_DEFS: Array<[RoleName, string]> = [
  [RoleName.USER, 'Usuario estándar de la plataforma'],
  [RoleName.ADVISOR, 'Asesor de acompañamiento en salud'],
  [RoleName.ADMIN, 'Administrador de la plataforma'],
  [RoleName.SUPER_ADMIN, 'Super administrador con acceso total'],
];

const CATEGORY_DEFS = [
  { name: 'Cita médica', slug: 'cita-medica', sortOrder: 1, description: 'Agendamiento y seguimiento de citas médicas' },
  { name: 'Autorización de procedimiento', slug: 'autorizacion-procedimiento', sortOrder: 2, description: 'Solicitud y seguimiento de autorizaciones' },
  { name: 'Remisión a especialista', slug: 'remision-especialista', sortOrder: 3, description: 'Gestión de remisiones a especialistas' },
  { name: 'Medicamentos', slug: 'medicamentos', sortOrder: 4, description: 'Solicitud y gestión de medicamentos' },
  { name: 'Incapacidades', slug: 'incapacidades', sortOrder: 5, description: 'Trámite de incapacidades médicas' },
  { name: 'Exámenes diagnósticos', slug: 'examenes-diagnosticos', sortOrder: 6, description: 'Solicitud de exámenes de laboratorio e imágenes' },
  { name: 'PQRS EPS', slug: 'pqrs-eps', sortOrder: 7, description: 'Peticiones, quejas, reclamos y sugerencias ante la EPS' },
  { name: 'Otro trámite', slug: 'otro-tramite', sortOrder: 8, description: 'Otros trámites en salud no clasificados' },
];

/**
 * Starting catalogue of health providers (IPS) so the "Prestador" combo is never empty.
 * Only public facts (name, kind, city). Administrators edit, add or deactivate them in Admin → Prestadores;
 * rows are matched by `code`, and `isActive` / manual edits of existing rows are never overwritten.
 */
const PROVIDER_DEFS: Array<{ code: string; name: string; type: string; city: string; specialty?: string }> = [
  { code: 'seed-fsfb', name: 'Fundación Santa Fe de Bogotá', type: 'Hospital', city: 'Bogotá', specialty: 'Alta complejidad' },
  { code: 'seed-husi', name: 'Hospital Universitario San Ignacio', type: 'Hospital', city: 'Bogotá', specialty: 'Alta complejidad' },
  { code: 'seed-cardioinfantil', name: 'Fundación Cardioinfantil', type: 'Clínica', city: 'Bogotá', specialty: 'Cardiología' },
  { code: 'seed-shaio', name: 'Clínica Shaio', type: 'Clínica', city: 'Bogotá', specialty: 'Cardiología' },
  { code: 'seed-country', name: 'Clínica del Country', type: 'Clínica', city: 'Bogotá' },
  { code: 'seed-incancer', name: 'Instituto Nacional de Cancerología', type: 'Hospital', city: 'Bogotá', specialty: 'Oncología' },
  { code: 'seed-hmc', name: 'Hospital Militar Central', type: 'Hospital', city: 'Bogotá' },
  { code: 'seed-hptu', name: 'Hospital Pablo Tobón Uribe', type: 'Hospital', city: 'Medellín', specialty: 'Alta complejidad' },
  { code: 'seed-hsvf', name: 'Hospital Universitario San Vicente Fundación', type: 'Hospital', city: 'Medellín', specialty: 'Alta complejidad' },
  { code: 'seed-americas', name: 'Clínica Las Américas', type: 'Clínica', city: 'Medellín' },
  { code: 'seed-vallelili', name: 'Fundación Valle del Lili', type: 'Hospital', city: 'Cali', specialty: 'Alta complejidad' },
  { code: 'seed-hospvalle', name: 'Hospital Universitario del Valle Evaristo García', type: 'Hospital', city: 'Cali' },
  { code: 'seed-occidente', name: 'Clínica de Occidente', type: 'Clínica', city: 'Cali' },
  { code: 'seed-bonnadona', name: 'Clínica Bonnadona Prevenir', type: 'Clínica', city: 'Barranquilla' },
  { code: 'seed-asuncion', name: 'Clínica La Asunción', type: 'Clínica', city: 'Barranquilla' },
  { code: 'seed-hucaribe', name: 'Hospital Universitario del Caribe', type: 'Hospital', city: 'Cartagena' },
  { code: 'seed-foscal', name: 'Clínica FOSCAL', type: 'Clínica', city: 'Bucaramanga' },
  { code: 'seed-hus', name: 'Hospital Universitario de Santander', type: 'Hospital', city: 'Bucaramanga' },
  { code: 'seed-meoz', name: 'Hospital Universitario Erasmo Meoz', type: 'Hospital', city: 'Cúcuta' },
  { code: 'seed-hudn', name: 'Hospital Universitario Departamental de Nariño', type: 'Hospital', city: 'Pasto' },
  { code: 'seed-lab-general', name: 'Laboratorio clínico (por definir)', type: 'Laboratorio clínico', city: 'Bogotá', specialty: 'Laboratorio' },
  { code: 'seed-img-general', name: 'Centro de imágenes diagnósticas (por definir)', type: 'Centro de imágenes diagnósticas', city: 'Bogotá', specialty: 'Imágenes diagnósticas' },
  { code: 'seed-telemed', name: 'Consulta por telemedicina de tu EPS', type: 'Telemedicina', city: 'Virtual', specialty: 'Medicina general' },
];

export async function ensureHealthProviders(prisma: PrismaClient): Promise<number> {
  for (const p of PROVIDER_DEFS) {
    await prisma.healthProvider.upsert({
      where: { code: p.code },
      // Nothing is refreshed on existing rows: an administrator may have renamed or deactivated them on purpose
      update: {},
      create: { code: p.code, name: p.name, type: p.type, city: p.city, specialty: p.specialty ?? null },
    });
  }
  return PROVIDER_DEFS.length;
}

/** Same rule as the sign-up form (auth.dto.ts): 10–128 characters with upper, lower, digit and symbol. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'debe tener al menos 10 caracteres';
  if (pw.length > 128) return 'no puede superar 128 caracteres';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) {
    return 'debe incluir mayúscula, minúscula, número y símbolo';
  }
  return null;
}

/**
 * Extra rule for the administrator of a PRODUCTION system. In development the password the developer put in
 * backend/.env is accepted (it used to be rejected silently, so the administrator was never created).
 */
export function commonPasswordProblem(pw: string): string | null {
  if (/(password|contrase|admin|12345|qwerty|changeme|contigo)/i.test(pw)) {
    return 'no puede contener palabras o secuencias comunes ni el nombre del sistema';
  }
  return null;
}

export function randomPassword(): string {
  // 18 random bytes → 24 base64url chars, plus fixed classes so it always satisfies the policy
  return `${randomBytes(18).toString('base64url')}aA1!`;
}

export interface BaseData {
  roleIds: Map<RoleName, string>;
  categories: number;
}

/** Roles and categories. Names/descriptions of existing rows are refreshed; ids and links are untouched. */
export async function ensureRolesAndCategories(prisma: PrismaClient): Promise<BaseData> {
  const roleIds = new Map<RoleName, string>();
  for (const [name, description] of ROLE_DEFS) {
    const role = await prisma.role.upsert({ where: { name }, update: { description }, create: { name, description } });
    roleIds.set(name, role.id);
  }

  for (const cat of CATEGORY_DEFS) {
    // `isActive` is deliberately not in `update`: an administrator may have disabled a category on purpose
    await prisma.requestCategory.upsert({
      where: { slug: cat.slug },
      update: { name: cat.name, description: cat.description, sortOrder: cat.sortOrder },
      create: cat,
    });
  }
  return { roleIds, categories: CATEGORY_DEFS.length };
}

export type SuperAdminOutcome =
  | { status: 'created'; email: string; generatedPassword?: string }
  | { status: 'exists'; email?: string }
  | { status: 'skipped'; reason: string };

export interface SuperAdminOptions {
  email?: string | undefined;
  password?: string | undefined;
  /** Development only: invent a random password (returned once) when none is configured. */
  allowGenerate: boolean;
}

/**
 * Makes sure a SUPER_ADMIN exists. An existing account is never modified except for (re)granting the role,
 * and its password is never rewritten.
 */
export async function ensureSuperAdmin(
  prisma: PrismaClient,
  roleIds: Map<RoleName, string>,
  options: SuperAdminOptions,
): Promise<SuperAdminOutcome> {
  const roleId = roleIds.get(RoleName.SUPER_ADMIN);
  if (!roleId) return { status: 'skipped', reason: 'El rol SUPER_ADMIN no existe' };

  const configuredEmail = options.email?.trim().toLowerCase() || undefined;

  if (configuredEmail) {
    const existing = await prisma.user.findUnique({ where: { email: configuredEmail }, select: { id: true } });
    if (existing) {
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: existing.id, roleId } },
        update: {},
        create: { userId: existing.id, roleId },
      });
      return { status: 'exists', email: configuredEmail };
    }
  } else {
    // Nothing configured: if somebody already administers the platform, there is nothing to do
    const anyAdmin = await prisma.userRole.count({ where: { roleId } });
    if (anyAdmin > 0) return { status: 'exists' };
  }

  const email = configuredEmail ?? (options.allowGenerate ? DEFAULT_ADMIN_EMAIL : undefined);
  if (!email) {
    return { status: 'skipped', reason: 'Define SEED_SUPER_ADMIN_EMAIL y SEED_SUPER_ADMIN_PASS para crear el primer administrador' };
  }

  let password = options.password || undefined;
  let generated = false;
  if (password) {
    const problem = passwordProblem(password) ?? (options.allowGenerate ? null : commonPasswordProblem(password));
    if (problem) return { status: 'skipped', reason: `SEED_SUPER_ADMIN_PASS ${problem}` };
  } else if (options.allowGenerate) {
    password = randomPassword();
    generated = true;
  } else {
    return { status: 'skipped', reason: 'Falta SEED_SUPER_ADMIN_PASS' };
  }

  await prisma.user.create({
    data: {
      email,
      passwordHash: await argon2.hash(password, ARGON2_OPTIONS),
      firstName: 'Super',
      lastName: 'Admin',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      roles: { create: { roleId } },
    },
  });
  return generated ? { status: 'created', email, generatedPassword: password } : { status: 'created', email };
}
