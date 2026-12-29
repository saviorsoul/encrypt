export type RegisterKeysInput = {
  keyId: string;
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  bindingCredential: string;
};

/**
 * Published key material for a registered user (ADR 0024): the ML-DSA-65
 * identity key, the ML-KEM-768 recipient key, and the ML-DSA binding
 * credential signing `{ keyId, mlKemPublicKey }`. Keys are standard Base64.
 */
export type UserKeyRecord = {
  mlDsaPublicKey: string;
  mlKemPublicKey: string;
  bindingCredential: string;
};
