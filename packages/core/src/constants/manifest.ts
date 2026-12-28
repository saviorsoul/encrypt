export const MANIFEST_VERSION = 10 as const;
export const MANIFEST_WRAP = 'mlkem768-hkdf-aes' as const;

/**
 * HKDF `info` derivation-scheme label for DEK-wrap KEK derivation (ADR 0027).
 *
 * Versioned **independently** of `MANIFEST_VERSION` — continuing the existing
 * convention (protocol v9 used `manifest-v3`, the original unbound v10 scheme
 * used `manifest-v4`). Bump this label whenever the `info` structure changes:
 * the label is part of every KEK derivation, so different labels can never
 * produce the same keying material.
 *
 * The bound `info` itself is built by `manifestKekHkdfInfo` in
 * `crypto/kekBinding.ts` — this constant is only the version segment.
 */
export const HKDF_INFO_VERSION = 'manifest-v5' as const;

export const HKDF_SALT_LENGTH = 32;
