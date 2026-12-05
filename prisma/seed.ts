/**
 * Database seed. Idempotent: safe to run several times.
 *
 * - Roles and request categories always.
 * - The SUPER_ADMIN account from SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASS (password policy enforced,
 *   never overwritten if the account already exists).
 * - Demo users ONLY when NODE_ENV is explicitly "development" or "test" AND SEED_DEMO_USERS=true.
 *   Their password comes from SEED_DEMO_PASSWORD or, if absent, is random and printed once.
 */
import { PrismaClient, RoleName } from '@prisma/client';
import * as argon2 from 'argon2';
import * as dotenv from 'dotenv';
import {
  ARGON2_OPTIONS,
  ensureHealthProviders,
  ensureRolesAndCategories,
  ensureSuperAdmin,
  passwordProblem,
  randomPassword,
} from '../src/bootstrap/base-data';

dotenv.config();

const prisma = new PrismaClient();

async function main(): Promise<void> {
  console.log('Iniciando seed de la base de datos...\n');

  // Roles, categorías y primer SUPER_ADMIN (lo mismo que hace la API al arrancar)
  const { roleIds, categories } = await ensureRolesAndCategories(prisma);
  const providers = await ensureHealthProviders(prisma);
  console.log(`  ✓ ${roleIds.size} roles, ${categories} categorías, ${providers} prestadores (IPS)`);

  const nodeEnv = process.env['NODE_ENV'];
  const admin = await ensureSuperAdmin(prisma, roleIds, {
    email: process.env['SEED_SUPER_ADMIN_EMAIL'],
    password: process.env['SEED_SUPER_ADMIN_PASS'],
    allowGenerate: nodeEnv === 'development' || nodeEnv === 'test',
  });
  if (admin.status === 'created') {
    console.log(`  ✓ Super admin creado: ${admin.email}`);
    if (admin.generatedPassword) console.log(`    Contraseña (solo se muestra ahora): ${admin.generatedPassword}`);
  } else if (admin.status === 'exists') {
    console.log(`  ✓ Super admin ya existía${admin.email ? `: ${admin.email}` : ''} (contraseña sin cambios)`);
  } else {
    throw new Error(admin.reason);
  }
  const roleId = (name: RoleName): string => {
    const id = roleIds.get(name);
    if (!id) throw new Error(`Rol ${name} no encontrado`);
    return id;
  };

  // ─── Demo users (explicit opt-in, never in production) ──
  const demoAllowed = (nodeEnv === 'development' || nodeEnv === 'test') && process.env['SEED_DEMO_USERS'] === 'true';

  if (demoAllowed) {
    const configured = process.env['SEED_DEMO_PASSWORD'];
    if (configured) {
      const demoProblem = passwordProblem(configured);
      if (demoProblem) throw new Error(`SEED_DEMO_PASSWORD ${demoProblem}`);
    }
    const demoPassword = configured ?? randomPassword();
    const demoHash = await argon2.hash(demoPassword, ARGON2_OPTIONS);

    const demoUsers: Array<{ email: string; firstName: string; lastName: string; role: RoleName }> = [
      { email: 'usuario.demo@contigo247.local', firstName: 'María', lastName: 'García', role: RoleName.USER },
      { email: 'asesor.demo@contigo247.local', firstName: 'Carlos', lastName: 'López', role: RoleName.ADVISOR },
      { email: 'admin.demo@contigo247.local', firstName: 'Ana', lastName: 'Martínez', role: RoleName.ADMIN },
    ];

    let created = 0;
    for (const u of demoUsers) {
      const found = await prisma.user.findUnique({ where: { email: u.email }, select: { id: true } });
      if (found) continue;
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
  } else {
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
