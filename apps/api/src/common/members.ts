import type { MemberRef } from '@splec/shared';

/** Prisma `include` fragment to load the user behind a membership. */
export const memberInclude = { user: { select: { id: true, email: true, firstName: true, lastName: true, avatarUrl: true } } } as const;

type MembershipWithUser = {
  id: string;
  user: { id: string; email: string; firstName: string; lastName: string; avatarUrl: string | null };
};

/** Maps a membership (with `user` included) to the shared `MemberRef` shape. */
export function toMemberRef(m: MembershipWithUser | null | undefined): MemberRef | null {
  if (!m) return null;
  return {
    membershipId: m.id,
    userId: m.user.id,
    name: `${m.user.firstName} ${m.user.lastName}`.trim(),
    email: m.user.email,
    avatarUrl: m.user.avatarUrl,
  };
}
