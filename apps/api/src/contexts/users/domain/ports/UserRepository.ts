import type { PrismaTx } from '@/lib/prisma.js';
import type {
  RegisterKeysInput,
  UserKeyRecord,
} from '@/contexts/users/domain/types.js';

export type { RegisterKeysInput, UserKeyRecord };

export interface UserRepository {
  registerKeys(input: RegisterKeysInput): Promise<void>;
  findStatuses(keyIds: string[]): Promise<Map<string, string>>;
  findKeyRecordsByKeyIds(keyIds: string[]): Promise<Map<string, UserKeyRecord>>;
  exists(keyId: string): Promise<boolean>;
  markInactive(keyId: string, tx?: PrismaTx): Promise<void>;
}
