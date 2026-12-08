import type { PrismaClient, User } from '@prisma/client';

/**
 * The seed's platform admin: the user with SEED_ADMIN_EMAIL or, when nobody has that email but a
 * platform admin already exists (for example after the admin's email was changed in the database),
 * the oldest existing SUPER_ADMIN (`fallback: true`). Either way the seed never creates a second
 * admin and company. `admin: null` means a fresh database: the seed creates the admin.
 */
export async function findSeedAdmin(prisma: Pick<PrismaClient, 'user'>, email: string): Promise<{ admin: User | null; fallback: boolean }> {
  const byEmail = await prisma.user.findUnique({ where: { email } });
  if (byEmail) return { admin: byEmail, fallback: false };
  const existing = await prisma.user.findFirst({ where: { platformRole: 'SUPER_ADMIN' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  return { admin: existing, fallback: existing !== null };
}
