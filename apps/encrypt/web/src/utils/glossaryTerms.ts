export const GLOSSARY_TERM_IDS = [
  'post-quantum',
  'symmetric-key',
  'aes-256',
  'aes-gcm',
  'dek',
  'kek',
  'salt',
  'asymmetric-key',
  'private-key',
  'public-key',
  'ml-dsa',
  'key-id',
  'binding-credential',
  'ml-kem',
  'key-manifest',
  'iv-nonce',
  'hkdf',
  'signing',
] as const;

export type GlossaryTermId = (typeof GLOSSARY_TERM_IDS)[number];

export type GlossaryTerm = {
  id: GlossaryTermId;
  title: string;
  summary: string;
  inAppPurpose?: string;
  parentId?: GlossaryTermId;
  seeAlso?: GlossaryTermId[];
};

export const GLOSSARY_TERMS: GlossaryTerm[] = [
  {
    id: 'post-quantum',
    title: 'Post-quantum cryptography',
    summary:
      'A future quantum computer running Shor’s algorithm could derive private keys from public keys, decrypt stored traffic (“harvest now, decrypt later”), and forge signatures. Lattice-based schemes standardized by NIST (FIPS 203 and FIPS 204) are the replacements.',
    inAppPurpose:
      'This app is post-quantum-only: every identity uses an ML-DSA-65 signing key and an ML-KEM-768 key-agreement key, with no elliptic-curve fallback. Symmetric cryptography (AES-256-GCM, HKDF-SHA-256, SHA-256) is already quantum-resistant and unchanged.',
    seeAlso: ['ml-kem', 'ml-dsa', 'aes-256'],
  },
  {
    id: 'symmetric-key',
    title: 'Symmetric key',
    summary:
      'A single secret used for both encryption and decryption. Anyone who holds the key can read or alter protected data, so it must only be shared over trusted channels or protected with another layer (such as asymmetric wrapping).',
    inAppPurpose:
      'Messages are encrypted with symmetric AES keys. Symmetric encryption is much faster and cost grows roughly in proportion to size of plaintext. Public-key algorithms gets significantly slower on long messages and the ciphertext gets much larger than plaintext.',
    seeAlso: ['aes-256', 'aes-gcm', 'dek', 'kek', 'salt'],
  },
  {
    id: 'aes-256',
    title: 'AES-256',
    parentId: 'symmetric-key',
    summary:
      'Advanced Encryption Standard with a 256-bit key length. It is widely used for bulk data encryption and is considered a strong default when implemented with a modern mode such as GCM.',
    seeAlso: ['dek', 'kek', 'aes-gcm'],
  },
  {
    id: 'aes-gcm',
    title: 'AES-GCM',
    parentId: 'symmetric-key',
    summary:
      'AES in Galois/Counter Mode: an authenticated encryption mode that provides both confidentiality and integrity. Decryption verifies an authentication tag; modified ciphertext or wrong key/IV should fail verification instead of yielding trusted plaintext.',
    seeAlso: ['aes-256', 'iv-nonce', 'dek', 'kek'],
  },
  {
    id: 'dek',
    title: 'DEK',
    parentId: 'symmetric-key',
    summary:
      'Data Encryption Key: a symmetric key used to encrypt the actual content (the data at rest or in transit). In envelope encryption, the DEK is often random per object or message and itself encrypted separately for each recipient.',
    inAppPurpose:
      'One random DEK per feed message encrypts the post body once. Every intended recipient unwraps the same DEK via their own shard. Comments reuse that parent DEK instead of generating a new DEK.',
    seeAlso: ['kek', 'aes-256', 'aes-gcm', 'key-manifest'],
  },
  {
    id: 'kek',
    title: 'KEK',
    parentId: 'symmetric-key',
    summary:
      'Key Encryption Key: a symmetric key whose job is to encrypt (wrap) other keys, such as a DEK, rather than the user payload directly. Different recipients can receive different KEKs wrapping the same DEK.',
    seeAlso: ['dek', 'hkdf', 'aes-gcm', 'key-manifest', 'salt'],
  },
  {
    id: 'salt',
    title: 'Salt',
    parentId: 'symmetric-key',
    summary:
      'Extra input for key derivation (for example in HKDF) so the same underlying secret does not always yield the same derived key. In the manifest flow, each recipient gets a random salt stored in the key manifest so they can re-derive the same KEK from the ML-KEM shared secret.',
    inAppPurpose:
      'Each manifest shard stores a random 32-byte salt so the recipient can re-derive the same KEK from the ML-KEM shared secret. Comments carry their own salt so the comment AES key is distinct from the raw message DEK.',
    seeAlso: ['hkdf', 'kek', 'key-manifest', 'iv-nonce'],
  },
  {
    id: 'asymmetric-key',
    title: 'Asymmetric key',
    summary:
      'A mathematically related key pair: one part is kept private, the other can be distributed publicly. Typical uses include key agreement (deriving shared secrets) and digital signatures (proving who created or approved data).',
    inAppPurpose:
      'Each user has two long-term key pairs: an ML-DSA-65 key that is the identity (its thumbprint is the `keyId`) and an ML-KEM-768 key for key agreement. The public material is exchanged out-of-band; the private keys stay local and are required to decrypt your shards and to sign posts, shares, and comments.',
    seeAlso: ['private-key', 'public-key', 'ml-kem', 'signing'],
  },
  {
    id: 'private-key',
    title: 'Private key',
    parentId: 'asymmetric-key',
    summary:
      'The secret half of an asymmetric key pair. It must be stored and handled confidentially; possession of the private key is what grants the ability to decrypt wrapped material or produce valid signatures.',
    inAppPurpose:
      'Stored only on your device in a single key file. Your ML-KEM secret key decapsulates every shard addressed to you and unwraps the DEK; your ML-DSA secret key signs posts, shares, comments, and API requests.',
    seeAlso: ['ml-kem', 'ml-dsa', 'public-key'],
  },
  {
    id: 'public-key',
    title: 'Public key',
    parentId: 'asymmetric-key',
    summary:
      'The non-secret half of an asymmetric key pair, safe to publish or distribute. Others use it to encrypt or agree keys for you, or to verify signatures that only your matching private key could have created.',
    inAppPurpose:
      'A recipient is identified by the SHA-256 thumbprint of their ML-DSA public key (`keyId`). Shards no longer carry the recipient’s public key — the sender resolves the ML-KEM key out-of-band and encapsulates to it. The feed core payload carries the sender’s ML-DSA public key for signature verification.',
    seeAlso: ['key-id', 'ml-kem', 'key-manifest'],
  },
  {
    id: 'ml-dsa',
    title: 'ML-DSA',
    parentId: 'public-key',
    summary:
      'ML-DSA (FIPS 204), the NIST-standardized post-quantum digital signature algorithm — the key pair used for signing. Signing mixes in fresh randomness by default (“hedged” mode), so there is no nonce-reuse or fault-attack surface of the kind ECDSA had.',
    inAppPurpose:
      'Used for signing everything: the ML-DSA-65 secret key signs feed posts, shares, comments, and API requests, and the matching public key is the user’s identity key — it appears in every signed payload and its SHA-256 thumbprint is the `keyId`. Signatures are larger than ECDSA (up to ~3.3 KB) — the accepted cost of quantum resistance.',
    seeAlso: ['signing', 'public-key', 'key-id', 'post-quantum'],
  },
  {
    id: 'key-id',
    title: 'keyId',
    parentId: 'public-key',
    summary:
      'A user’s stable address: the base64url SHA-256 thumbprint of their ML-DSA-65 public key (43 characters). It is used to identify recipients in key manifests, friendships, and invitations.',
    inAppPurpose:
      'Each key-manifest shard is keyed by the recipient `keyId`, so a client fetches exactly one shard per message. The sender address used in KEK derivation is recomputed from the signed core, never taken from unsigned shard material.',
    seeAlso: ['public-key', 'key-manifest', 'binding-credential'],
  },
  {
    id: 'binding-credential',
    title: 'Binding credential',
    parentId: 'public-key',
    summary:
      'An ML-DSA-65 signature over `{ keyId, mlKemPublicKey }` that binds a user’s ML-KEM key to their ML-DSA identity. It is verified when key material is acquired (import or stored-record load), so a substituted KEM key is rejected before it is ever used for encapsulation.',
    inAppPurpose:
      'Carried with every public key material exchange alongside both public keys, which makes out-of-band key exchange self-authenticating without a trusted server.',
    seeAlso: ['key-id', 'ml-kem', 'ml-dsa'],
  },
  {
    id: 'ml-kem',
    title: 'ML-KEM',
    parentId: 'asymmetric-key',
    summary:
      'ML-KEM (FIPS 203), the NIST-standardized post-quantum Key Encapsulation Mechanism. Instead of two parties agreeing on a secret (as ECDH does), one party encapsulates to a public key and gets back a ciphertext plus a shared secret; only the matching secret key can decapsulate the ciphertext to the same secret.',
    inAppPurpose:
      'For each recipient the sender runs `Encaps(recipientPublicKey)` — randomized, so every message gets fresh key-agreement material — and HKDF turns the 32-byte shared secret into a KEK that wraps the DEK. Encapsulation is one-way, so only the recipient’s secret key can open their shard; the sender holds no private key that pairs with the recipient’s public key.',
    seeAlso: ['kek', 'hkdf', 'key-manifest', 'post-quantum'],
  },
  {
    id: 'key-manifest',
    title: 'Key manifest',
    summary:
      'A structured bundle of per-recipient keying material—such as encrypted content keys, IVs, salts, and KEM ciphertexts—so each intended recipient can recover the keys needed to decrypt the payload. It is separate from the encrypted message body itself.',
    inAppPurpose:
      'Split for storage: each recipient’s shard (`kemCiphertext`, `salt`, `iv`, `encryptedDek`) is stored separately by `keyId` and delivered one shard per request. The recipient’s ML-KEM public key is not in the shard — it is resolved out-of-band via the binding credential.',
    seeAlso: ['dek', 'kek', 'hkdf', 'iv-nonce', 'ml-kem', 'key-id'],
  },
  {
    id: 'iv-nonce',
    title: 'IV / nonce',
    summary:
      'Initialization vector or nonce: a value that must be unique (or unique per key) for each encryption under the same key, so identical plaintexts produce different ciphertexts. For AES-GCM, reuse of an IV with the same key is unsafe.',
    inAppPurpose:
      'A fresh random IV accompanies every AES-GCM operation: the message body, each DEK wrap in a manifest shard, and each encrypted comment.',
    seeAlso: ['aes-gcm', 'dek', 'kek', 'hkdf'],
  },
  {
    id: 'hkdf',
    title: 'HKDF',
    summary:
      'HMAC-based Key Derivation Function: a standard way to expand input key material with optional salt and context info into one or more cryptographically strong keys. The app uses it between the ML-KEM shared secret and the AES-GCM KEK, so derivation is domain-separated and bound to its context.',
    inAppPurpose:
      'The KEK derivation `info` binds the wrap scheme, derivation version, and sender/recipient `keyId`s, so the same underlying secret can never produce a key usable in another context.',
    seeAlso: ['kek', 'salt', 'ml-kem', 'iv-nonce'],
  },
  {
    id: 'signing',
    title: 'Signing',
    summary:
      'Creating a digital signature over a message or structured data using a private key. Verifiers use the corresponding public key to check that the data was not altered and was signed by whoever holds that private key.',
    inAppPurpose:
      'Before decrypting, the app verifies the sender’s ML-DSA-65 signature on the core payload (and on share and comment payloads). The same scheme authenticates API requests.',
    seeAlso: ['ml-dsa', 'public-key', 'private-key'],
  },
];

const termById = new Map(GLOSSARY_TERMS.map((t) => [t.id, t]));

export function getGlossaryTerm(id: GlossaryTermId): GlossaryTerm | undefined {
  return termById.get(id);
}

/**
 * Top-level sections in display order; each parent is immediately followed
 * by its children in depth-first pre-order, to any nesting depth.
 */
export function glossaryTermsInDisplayOrder(): GlossaryTerm[] {
  const ordered: GlossaryTerm[] = [];
  const visit = (term: GlossaryTerm) => {
    ordered.push(term);
    for (const child of GLOSSARY_TERMS.filter((t) => t.parentId === term.id)) {
      visit(child);
    }
  };
  for (const root of GLOSSARY_TERMS.filter((t) => !t.parentId)) {
    visit(root);
  }
  return ordered;
}
