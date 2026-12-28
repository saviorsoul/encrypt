import type { InboxOrder } from '@/contexts/feed/domain/ports/InboxRepository.js';

export type ListAuthoredMessagesQuery = {
  authorKeyId: string;
  limit: number;
  cursor?: string;
  /**
   * The wire query accepts `sort=date` (the only authored-list sort), but the
   * handler always orders by createdAt — no sort field is needed here.
   */
  order: InboxOrder;
  before?: string;
};
