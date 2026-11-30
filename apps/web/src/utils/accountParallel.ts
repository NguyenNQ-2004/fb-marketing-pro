import type { FacebookGroup } from '../types/domain';
import { normalizeFacebookGroupUrl } from './validation';

export function parallelGroupKey(group: FacebookGroup): string {
  return group.groupUid || normalizeFacebookGroupUrl(group.groupUrl)?.toLowerCase() || group.id;
}
