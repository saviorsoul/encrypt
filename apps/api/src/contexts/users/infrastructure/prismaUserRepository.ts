import { prisma, type PrismaTx } from '@/lib/prisma.js';
import { forbidden } from '@/lib/httpError.js';
import type { UserRepository } from '@/contexts/users/domain/ports/UserRepository.js';
import type {
  RegisterKeysInput,
  UserKeyRecord,
} from '@/contexts/users/domain/types.js';
import {
  USER_STATUS_ACTIVE,
  USER_STATUS_INACTIVE,
} from '@/contexts/users/domain/constants.js';

export async function markUserInactive(
  keyId: string,
  tx?: PrismaTx,
): Promise<void> {
  const client = tx ?? prisma;
  await client.user.updateMany({
    where: { keyId },
    data: { status: USER_STATUS_INACTIVE },
  });
}

export const userRepository: UserRepository = {
  async registerKeys(input: RegisterKeysInput): Promise<void> {
    const existing = await prisma.user.findUnique({
      where: { keyId: input.keyId },
      select: { status: true },
    });
    if (existing?.status === USER_STATUS_INACTIVE) {
      throw forbidden('This key cannot be used to create a new account.');
    }
    await prisma.user.upsert({
      where: { keyId: input.keyId },
      create: {
        keyId: input.keyId,
        mlDsaPublicKey: input.mlDsaPublicKey,
        mlKemPublicKey: input.mlKemPublicKey,
        bindingCredential: input.bindingCredential,
        status: USER_STATUS_ACTIVE,
      },
      update: {
        mlDsaPublicKey: input.mlDsaPublicKey,
        mlKemPublicKey: input.mlKemPublicKey,
        bindingCredential: input.bindingCredential,
      },
    });
  },

  async findStatuses(keyIds: string[]): Promise<Map<string, string>> {
    if (keyIds.length === 0) {
      return new Map();
    }

    const rows = await prisma.user.findMany({
      where: { keyId: { in: keyIds } },
      select: { keyId: true, status: true },
    });

    return new Map(rows.map((row) => [row.keyId, row.status]));
  },

  async findKeyRecordsByKeyIds(
    keyIds: string[],
  ): Promise<Map<string, UserKeyRecord>> {
    if (keyIds.length === 0) {
      return new Map();
    }

    const rows = await prisma.user.findMany({
      where: { keyId: { in: keyIds }, status: USER_STATUS_ACTIVE },
      select: {
        keyId: true,
        mlDsaPublicKey: true,
        mlKemPublicKey: true,
        bindingCredential: true,
      },
    });

    return new Map(
      rows.map((row) => [
        row.keyId,
        {
          mlDsaPublicKey: row.mlDsaPublicKey,
          mlKemPublicKey: row.mlKemPublicKey,
          bindingCredential: row.bindingCredential,
        },
      ]),
    );
  },

  async exists(keyId: string): Promise<boolean> {
    const row = await prisma.user.findUnique({
      where: { keyId },
      select: { status: true },
    });
    return row?.status === USER_STATUS_ACTIVE;
  },

  async markInactive(keyId: string, tx?: PrismaTx): Promise<void> {
    await markUserInactive(keyId, tx);
  },
};
