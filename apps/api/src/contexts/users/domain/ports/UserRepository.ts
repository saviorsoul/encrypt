import type { PrismaTx } from '@/lib/prisma.js';
import type { RegisterKeysInput } from '@/contexts/users/domain/types.js';

export type { RegisterKeysInput };

export interface UserRepository {
  registerKeys(input: RegisterKeysInput): Promise<void>;
  findStatuses(keyIds: string[]): Promise<Map<string, string>>;
  findPublicKeysByKeyIds(keyIds: string[]): Promise<Map<string, string>>;
  exists(keyId: string): Promise<boolean>;
  markInactive(keyId: string, tx?: PrismaTx): Promise<void>;
}
