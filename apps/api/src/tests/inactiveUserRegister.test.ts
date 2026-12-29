import { afterEach, describe, expect, it, vi } from 'vitest';
import { userRepository } from '@/contexts/users/infrastructure/prismaUserRepository.js';
import {
  USER_STATUS_ACTIVE,
  USER_STATUS_INACTIVE,
} from '@/contexts/users/domain/constants.js';

const prismaMocks = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
}));

vi.mock('@/lib/prisma.js', () => ({
  prisma: prismaMocks,
}));

describe('userRepository inactive accounts', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('does not return key records for inactive users', async () => {
    prismaMocks.user.findMany.mockResolvedValue([]);

    const result = await userRepository.findKeyRecordsByKeyIds([
      'inactive-key',
    ]);

    expect(result.size).toBe(0);
    expect(prismaMocks.user.findMany).toHaveBeenCalledWith({
      where: { keyId: { in: ['inactive-key'] }, status: USER_STATUS_ACTIVE },
      select: {
        keyId: true,
        mlDsaPublicKey: true,
        mlKemPublicKey: true,
        bindingCredential: true,
      },
    });
  });

  it('rejects registering keys with an inactive key', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      status: USER_STATUS_INACTIVE,
    });

    await expect(
      userRepository.registerKeys({
        keyId: 'inactive-key',
        mlDsaPublicKey: 'ml-dsa-public-key',
        mlKemPublicKey: 'ml-kem-public-key',
        bindingCredential: 'binding-credential',
      }),
    ).rejects.toMatchObject({
      status: 403,
      message: 'This key cannot be used to create a new account.',
    });
    expect(prismaMocks.user.upsert).not.toHaveBeenCalled();
  });

  it('updates key material for an existing active account', async () => {
    prismaMocks.user.findUnique.mockResolvedValue({
      status: USER_STATUS_ACTIVE,
    });
    prismaMocks.user.upsert.mockResolvedValue(undefined);

    await userRepository.registerKeys({
      keyId: 'active-key',
      mlDsaPublicKey: 'ml-dsa-public-key',
      mlKemPublicKey: 'rotated-ml-kem-public-key',
      bindingCredential: 'rotated-binding-credential',
    });

    expect(prismaMocks.user.upsert).toHaveBeenCalledWith({
      where: { keyId: 'active-key' },
      create: expect.objectContaining({ keyId: 'active-key' }),
      update: {
        mlDsaPublicKey: 'ml-dsa-public-key',
        mlKemPublicKey: 'rotated-ml-kem-public-key',
        bindingCredential: 'rotated-binding-credential',
      },
    });
  });
});
