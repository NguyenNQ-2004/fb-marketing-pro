import type { PrismaClient } from './generated/client.ts';

// Caller must supply the authenticated user ID; this is not authorization.
export function readUserPosts(db: PrismaClient, userId: string) {
  return db.post.findMany({
    where: { userId }, orderBy: [{ slotNumber: 'asc' }, { createdAt: 'desc' }],
    include: { media: { orderBy: { sortOrder: 'asc' }, include: { media: true } } },
  });
}
