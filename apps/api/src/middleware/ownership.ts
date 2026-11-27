import type { PrismaClient } from '@fb-marketing-pro/database';
import type { AuthContext } from '../modules/auth/service.ts';
import { ApiError } from '../lib/errors.ts';
import { z } from 'zod';

// Explicit allowlist; no dynamic model/table supplied by clients, no Admin bypass.
export function ownershipFor(db: PrismaClient) {
  const lookup = {
    account: (id: string, userId: string) => db.facebookAccount.findFirst({ where: { id, userId }, select: { id: true } }),
    page: (id: string, userId: string) => db.facebookPage.findFirst({ where: { id, userId }, select: { id: true } }),
    group: (id: string, userId: string) => db.facebookGroup.findFirst({ where: { id, userId }, select: { id: true } }),
    collection: (id: string, userId: string) => db.groupCollection.findFirst({ where: { id, userId }, select: { id: true } }),
    post: (id: string, userId: string) => db.post.findFirst({ where: { id, userId }, select: { id: true } }),
    media: (id: string, userId: string) => db.mediaFile.findFirst({ where: { id, userId }, select: { id: true } }),
    task: (id: string, userId: string) => db.publishingTask.findFirst({ where: { id, userId }, select: { id: true } }),
    taskItem: (id: string, userId: string) => db.publishingTaskItem.findFirst({ where: { id, userId }, select: { id: true } }),
    device: (id: string, userId: string) => db.extensionDevice.findFirst({ where: { id, userId }, select: { id: true } }),
    subscription: (id: string, userId: string) => db.subscription.findFirst({ where: { id, userId }, select: { id: true } }),
    order: (id: string, userId: string) => db.paymentOrder.findFirst({ where: { id, userId }, select: { id: true } }),
  };
  return async (context: AuthContext, entity: keyof typeof lookup, id: string) => {
    if (!z.uuid().safeParse(id).success || !await lookup[entity](id, context.userId))
      throw new ApiError(404, 'NOT_FOUND', 'Resource not found.');
    return { id, userId: context.userId };
  };
}
