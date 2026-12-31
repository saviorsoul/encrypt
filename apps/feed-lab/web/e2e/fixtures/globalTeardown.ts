import { clearRegisteredIdentityFixture } from './registeredIdentity.ts';

export default async function globalTeardown(): Promise<void> {
  await clearRegisteredIdentityFixture();
}
