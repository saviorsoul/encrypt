function safeKeyDownloadStem(username: string): string {
  return username.trim().replace(/[^a-zA-Z0-9._-]+/g, '_') || 'user';
}

/**
 * Safe filename for a user's v10 private key envelope download (ADR 0025:
 * ML-DSA-65 + ML-KEM-768 in one `{username}-private-key.json`).
 *
 * Signature change vs v9: the `-ecdh-private-key` suffix described the old
 * P-256-only file; the envelope is multi-key, so the suffix is generic.
 */
export function privateKeyDownloadFilename(username: string): string {
  return `${safeKeyDownloadStem(username)}-private-key.json`;
}

/**
 * Safe filename for a user's v10 public key download.
 *
 * v10 public material is the ML-DSA-65 + ML-KEM-768 pair (published via the
 * directory binding credential); the legacy `-ecdh-public-key` suffix is gone.
 */
export function publicKeyDownloadFilename(username: string): string {
  return `${safeKeyDownloadStem(username)}-public-key.json`;
}

const PRIVATE_KEY_DOWNLOAD_SUFFIX = '-private-key';
const MAX_USERNAME_FROM_FILENAME_LENGTH = 16;

/** Guess a username from a private key envelope download filename. */
export function usernameFromPrivateKeyFilename(filename: string): string {
  const basename = filename.replace(/^.*[/\\]/, '').trim();
  if (!basename) return '';

  let stem = basename.replace(/\.(json|jwk)$/i, '');
  if (stem.endsWith(PRIVATE_KEY_DOWNLOAD_SUFFIX)) {
    stem = stem.slice(0, -PRIVATE_KEY_DOWNLOAD_SUFFIX.length);
  }

  stem = stem.trim();
  if (!stem) return '';

  const truncated = stem.slice(0, MAX_USERNAME_FROM_FILENAME_LENGTH);
  return truncated.charAt(0).toUpperCase() + truncated.slice(1).toLowerCase();
}
