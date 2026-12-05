"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_ADMIN_EMAIL = exports.ARGON2_OPTIONS = void 0;
exports.passwordProblem = passwordProblem;
exports.randomPassword = randomPassword;
exports.ensureRolesAndCategories = ensureRolesAndCategories;
exports.ensureSuperAdmin = ensureSuperAdmin;
/**
 * Data the application cannot work without: roles, request categories and the first SUPER_ADMIN.
 *
 * Shared by the API (runs it on every start) and by prisma/seed.ts. It must stay free of any import from
 * config/env or config/logger: the seed runs without the API's environment validation.
 * Everything here is idempotent — running it twice changes nothing.
 */
const node_crypto_1 = require("node:crypto");
const client_1 = require("@prisma/client");
const argon2 = __importStar(require("argon2"));
// Same profile as the auth service (OWASP argon2id recommendation)
exports.ARGON2_OPTIONS = {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
};
exports.DEFAULT_ADMIN_EMAIL = 'admin@contigo247.local';
const ROLE_DEFS = [
    [client_1.RoleName.USER, 'Usuario estándar de la plataforma'],
    [client_1.RoleName.ADVISOR, 'Asesor de acompañamiento en salud'],
    [client_1.RoleName.ADMIN, 'Administrador de la plataforma'],
    [client_1.RoleName.SUPER_ADMIN, 'Super administrador con acceso total'],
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
function passwordProblem(pw) {
    if (pw.length < 10)
        return 'debe tener al menos 10 caracteres';
    if (pw.length > 128)
        return 'no puede superar 128 caracteres';
    if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) {
        return 'debe incluir mayúscula, minúscula, número y símbolo';
    }
    if (/(password|contrase|admin|12345|qwerty|changeme|contigo)/i.test(pw)) {
        return 'no puede contener palabras comunes ni el nombre del sistema';
    }
    return null;
}
function randomPassword() {
    // 18 random bytes → 24 base64url chars, plus fixed classes so it always satisfies the policy
    return `${(0, node_crypto_1.randomBytes)(18).toString('base64url')}aA1!`;
}
/** Roles and categories. Names/descriptions of existing rows are refreshed; ids and links are untouched. */
async function ensureRolesAndCategories(prisma) {
    const roleIds = new Map();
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
/**
 * Makes sure a SUPER_ADMIN exists. An existing account is never modified except for (re)granting the role,
 * and its password is never rewritten.
 */
async function ensureSuperAdmin(prisma, roleIds, options) {
    const roleId = roleIds.get(client_1.RoleName.SUPER_ADMIN);
    if (!roleId)
        return { status: 'skipped', reason: 'El rol SUPER_ADMIN no existe' };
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
    }
    else {
        // Nothing configured: if somebody already administers the platform, there is nothing to do
        const anyAdmin = await prisma.userRole.count({ where: { roleId } });
        if (anyAdmin > 0)
            return { status: 'exists' };
    }
    const email = configuredEmail ?? (options.allowGenerate ? exports.DEFAULT_ADMIN_EMAIL : undefined);
    if (!email) {
        return { status: 'skipped', reason: 'Define SEED_SUPER_ADMIN_EMAIL y SEED_SUPER_ADMIN_PASS para crear el primer administrador' };
    }
    let password = options.password || undefined;
    let generated = false;
    if (password) {
        const problem = passwordProblem(password);
        if (problem)
            return { status: 'skipped', reason: `SEED_SUPER_ADMIN_PASS ${problem}` };
    }
    else if (options.allowGenerate) {
        password = randomPassword();
        generated = true;
    }
    else {
        return { status: 'skipped', reason: 'Falta SEED_SUPER_ADMIN_PASS' };
    }
    await prisma.user.create({
        data: {
            email,
            passwordHash: await argon2.hash(password, exports.ARGON2_OPTIONS),
            firstName: 'Super',
            lastName: 'Admin',
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
            roles: { create: { roleId } },
        },
    });
    return generated ? { status: 'created', email, generatedPassword: password } : { status: 'created', email };
}
