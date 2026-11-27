import type { User } from '@fb-marketing-pro/database';
export function publicUser(user: User) {
  return {
    id: user.id, email: user.email, displayName: user.displayName, avatarUrl: user.avatarUrl,
    role: user.role, status: user.status, emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null, createdAt: user.createdAt.toISOString(), updatedAt: user.updatedAt.toISOString(),
  };
}
