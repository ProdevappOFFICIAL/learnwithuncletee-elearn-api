import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

/**
 * Create or repair a native Elearn ADMIN account.
 * Usage: ADMIN_PASSWORD="..." pnpm create:admin [email] [name]
 */
async function main() {
  const email = String(process.env.ADMIN_EMAIL || process.argv[2] || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || process.argv[3] || '');
  const name = String(process.env.ADMIN_NAME || process.argv[4] || 'Elearn Admin').trim() || 'Elearn Admin';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Provide a valid admin email: ADMIN_EMAIL="..." ADMIN_PASSWORD="..." pnpm create:admin');
  }
  if (password.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
  const passwordHash = await bcrypt.hash(password, 10);
  const existing = await prisma.elearnUser.findUnique({ where: { email } });
  if (existing && existing.role !== 'ADMIN') {
    throw new Error(`Account ${email} exists with role ${existing.role}. Refusing to overwrite.`);
  }
  const user = existing
    ? await prisma.elearnUser.update({
        where: { id: existing.id },
        data: { name, passwordHash, role: 'ADMIN', status: 'ACTIVE' },
      })
    : await prisma.elearnUser.create({
        data: { name, email, passwordHash, role: 'ADMIN', status: 'ACTIVE' },
      });
  console.log(`Elearn admin ready: ${user.email} (${user.id}).`);
}

main()
  .catch((error) => {
    console.error(error?.message ?? error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
