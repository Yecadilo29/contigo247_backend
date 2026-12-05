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
/**
 * Database seed. Idempotent: safe to run several times.
 *
 * - Roles and request categories always.
 * - The SUPER_ADMIN account from SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASS (password policy enforced,
 *   never overwritten if the account already exists).
 * - Demo users ONLY when NODE_ENV is explicitly "development" or "test" AND SEED_DEMO_USERS=true.
 *   Their password comes from SEED_DEMO_PASSWORD or, if absent, is random and printed once.
 */
const client_1 = require("@prisma/client");
const argon2 = __importStar(require("argon2"));
const dotenv = __importStar(require("dotenv"));
const base_data_1 = require("../src/bootstrap/base-data");
dotenv.config();
const prisma = new client_1.PrismaClient();
async function main() {
    console.log('Iniciando seed de la base de datos...\n');
    // Roles, categorías y primer SUPER_ADMIN (lo mismo que hace la API al arrancar)
    const { roleIds, categories } = await (0, base_data_1.ensureRolesAndCategories)(prisma);
    console.log(`  ✓ ${roleIds.size} roles, ${categories} categorías`);
    const nodeEnv = process.env['NODE_ENV'];
    const admin = await (0, base_data_1.ensureSuperAdmin)(prisma, roleIds, {
        email: process.env['SEED_SUPER_ADMIN_EMAIL'],
        password: process.env['SEED_SUPER_ADMIN_PASS'],
        allowGenerate: nodeEnv === 'development' || nodeEnv === 'test',
    });
    if (admin.status === 'created') {
        console.log(`  ✓ Super admin creado: ${admin.email}`);
        if (admin.generatedPassword)
            console.log(`    Contraseña (solo se muestra ahora): ${admin.generatedPassword}`);
    }
    else if (admin.status === 'exists') {
        console.log(`  ✓ Super admin ya existía${admin.email ? `: ${admin.email}` : ''} (contraseña sin cambios)`);
    }
    else {
        throw new Error(admin.reason);
    }
    const roleId = (name) => {
        const id = roleIds.get(name);
        if (!id)
            throw new Error(`Rol ${name} no encontrado`);
        return id;
    };
    // ─── Demo users (explicit opt-in, never in production) ──
    const demoAllowed = (nodeEnv === 'development' || nodeEnv === 'test') && process.env['SEED_DEMO_USERS'] === 'true';
    if (demoAllowed) {
        const configured = process.env['SEED_DEMO_PASSWORD'];
        if (configured) {
            const demoProblem = (0, base_data_1.passwordProblem)(configured);
            if (demoProblem)
                throw new Error(`SEED_DEMO_PASSWORD ${demoProblem}`);
        }
        const demoPassword = configured ?? (0, base_data_1.randomPassword)();
        const demoHash = await argon2.hash(demoPassword, base_data_1.ARGON2_OPTIONS);
        const demoUsers = [
            { email: 'usuario.demo@contigo247.local', firstName: 'María', lastName: 'García', role: client_1.RoleName.USER },
            { email: 'asesor.demo@contigo247.local', firstName: 'Carlos', lastName: 'López', role: client_1.RoleName.ADVISOR },
            { email: 'admin.demo@contigo247.local', firstName: 'Ana', lastName: 'Martínez', role: client_1.RoleName.ADMIN },
        ];
        let created = 0;
        for (const u of demoUsers) {
            const found = await prisma.user.findUnique({ where: { email: u.email }, select: { id: true } });
            if (found)
                continue;
            await prisma.user.create({
                data: {
                    email: u.email,
                    firstName: u.firstName,
                    lastName: u.lastName,
                    passwordHash: demoHash,
                    status: 'ACTIVE',
                    emailVerifiedAt: new Date(),
                    roles: { create: { roleId: roleId(u.role) } },
                },
            });
            created += 1;
        }
        console.log(`  ✓ Usuarios demo: ${created} creados (${demoUsers.map((u) => u.email).join(', ')})`);
        if (created > 0 && !configured) {
            console.log(`    Contraseña demo (solo se muestra ahora): ${demoPassword}`);
        }
    }
    else {
        console.log('  · Usuarios demo omitidos (requiere NODE_ENV=development|test y SEED_DEMO_USERS=true)');
    }
    console.log('\nSeed completado');
}
main()
    .catch((error) => {
    console.error('Seed fallido:', error instanceof Error ? error.message : error);
    process.exit(1);
})
    .finally(() => {
    void prisma.$disconnect();
});
