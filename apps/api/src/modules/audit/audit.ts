import type { Prisma } from '@fb-marketing-pro/database';
export function audit(tx: Prisma.TransactionClient, actorUserId: string | null, action: string, entityId: string | null = actorUserId) {
  // Fixed fields only: never pass request bodies, headers, tokens, credentials or arbitrary metadata.
  return tx.auditLog.create({ data: { actorUserId, action, entityType: 'users', entityId, metadata: {} } });
}
