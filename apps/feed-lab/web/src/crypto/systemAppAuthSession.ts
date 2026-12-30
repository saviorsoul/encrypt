let authKeyId: string | null = null;
let authPublicKey: string | null = null;

export function syncSystemAppAuthSession(
  keyId: string | null,
  publicKey: string | null,
): void {
  authKeyId = keyId;
  authPublicKey = publicKey;
}

export function getSystemAppAuthKeyId(): string | null {
  return authKeyId;
}

/** ML-DSA-65 public key in standard Base64 wire form (auth header). */
export function getSystemAppAuthPublicKey(): string | null {
  return authPublicKey;
}
