import type { StoredShare } from '@encrypt/core/feed/types';
import { getSenderKeyIdFromCorePayload } from '@encrypt/core/crypto/manifestDecrypt';
import { prisma, type PrismaTx } from '@/lib/prisma.js';
import { badRequest, notFound } from '@/lib/httpError.js';
import { verifyManifestSignature } from '@encrypt/core/crypto/manifestSign';
import type {
  CreateShareWriteInput,
  CreateShareWriteResult,
  ShareRepository,
} from '@/contexts/feed/domain/ports/ShareRepository.js';
import {
  filterRecipientsWithoutMessageAccess,
  insertManifestShards,
} from './prismaManifestShardRepository.js';
import { insertMessage } from './prismaMessageRepository.js';

export async function insertShare(
  tx: PrismaTx,
  id: string,
  messageId: string,
  payload: string,
): Promise<StoredShare> {
  const row = await tx.share.create({
    data: { id, messageId, payload },
  });

  return {
    id: row.id,
    messageId: row.messageId,
    payload: row.payload,
    createdAt: row.createdAt.getTime(),
  };
}

export async function deleteSharesForMessages(
  messageIds: string[],
  tx?: PrismaTx,
): Promise<void> {
  if (messageIds.length === 0) {
    return;
  }

  const client = tx ?? prisma;
  await client.share.deleteMany({
    where: { messageId: { in: messageIds } },
  });
}

export const shareRepository: ShareRepository = {
  async getById(id: string): Promise<StoredShare | null> {
    const row = await prisma.share.findUnique({ where: { id } });
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      messageId: row.messageId,
      payload: row.payload,
      createdAt: row.createdAt.getTime(),
    };
  },

  async createShareWithAccess(
    input: CreateShareWriteInput,
  ): Promise<CreateShareWriteResult> {
    const {
      shareId,
      threadRootId,
      shareCoreJson,
      keyManifest,
      parentMessage,
      messageId,
    } = input;

    return prisma.$transaction(async (tx) => {
      if (!(await tx.message.findUnique({ where: { id: threadRootId } }))) {
        if (!parentMessage) {
          throw notFound(`Parent message not found: ${threadRootId}`);
        }

        await verifyManifestSignature(
          parentMessage as Parameters<typeof verifyManifestSignature>[0],
        );

        const parentId = messageId ?? threadRootId;
        if (parentId !== threadRootId) {
          throw badRequest(
            'messageId must match share.parentMessageId when providing parentMessage.',
          );
        }

        const parentPayload = JSON.stringify(parentMessage);
        const senderKeyId = await getSenderKeyIdFromCorePayload(parentPayload);
        if (!senderKeyId) {
          throw badRequest(
            'Parent message payload is missing senderMlDsaPublicKey.',
          );
        }

        await insertMessage(tx, parentId, parentPayload, senderKeyId);
      }

      const newRecipientKeyIds = await filterRecipientsWithoutMessageAccess(
        threadRootId,
        Object.keys(keyManifest),
        tx,
      );
      if (newRecipientKeyIds.length === 0) {
        return { created: false, reason: 'recipients_already_had_access' };
      }

      const filteredKeyManifest = Object.fromEntries(
        newRecipientKeyIds.map((keyId) => [keyId, keyManifest[keyId]]),
      );

      await insertShare(tx, shareId, threadRootId, shareCoreJson);
      await insertManifestShards(tx, threadRootId, filteredKeyManifest, {
        shareId,
      });
      return { created: true };
    });
  },
};
