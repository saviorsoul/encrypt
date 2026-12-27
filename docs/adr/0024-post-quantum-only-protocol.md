# 0024. Post-quantum-only protocol (no hybrid, no classical fallback)

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The Encrypt protocol is built entirely on classical public-key cryptography today (P-256 ECDH/ECDSA, WebCrypto). A future quantum computer running Shor's algorithm can derive long-term private keys from public keys, then **decrypt every stored message, forge every signature, and impersonate every user** — including traffic captured today ("harvest now, decrypt later"). Public keys are everywhere: feed cores, shards, `X-Public-Key` headers, invitation flows.

The migration question is therefore not _whether_ to go post-quantum but _how_: **hybrid** (keep classical algorithms alongside PQ) or **PQ-only** (replace classical entirely). The industry default for _existing_ deployments is hybrid — the TLS community, Cloudflare the most visible early adopter, ships hybrid key agreement (X25519MLKEM768) precisely as a migration safety net.

The deciding constraint here is that the app is **not yet in production**: there are no existing users, messages, or identities to preserve, no backward-compatibility burden, and no migration machinery to build. v10 can be designed cleanly from scratch.

## Decision

Version 10 is **fully post-quantum — PQ-only**. No ECDH, no ECDHE, no ES256, no P-256 anywhere in the protocol, and no hybrid or classical fallback:

- **Key agreement:** ML-KEM-768 (FIPS 203). Per-recipient encapsulation → HKDF-derived KEK. No ephemeral ECDH: ML-KEM's one-way encapsulation removes the need for per-message ephemeral keys and makes recipient-only shard binding inherent.
- **Signatures + identity:** ML-DSA-65 (FIPS 204) only — no ES256. The ML-DSA-65 key pair _is_ the identity key, and `keyId` is the thumbprint of its public key.
- **Binding:** the recipient's ML-KEM public key is bound to the identity via an ML-DSA-signed credential — a **single signature** over the material's own `{ keyId, mlKemPublicKey }` fields (no nested payload copy; a user is always one ML-DSA + ML-KEM key pair, so rotation updates just the KEM key and the signature).
- **Symmetric crypto unchanged:** AES-256-GCM and HKDF-SHA-256 are already quantum-resistant.
- **Algorithm agility is mandatory:** all choices live behind the `version` + `wrap` registry, so ML-KEM-1024 / ML-DSA-87 (CNSA 2.0) or SLH-DSA (FIPS 205, conservative fallback) can be added later as new wrap identifiers without renegotiating the design.
- **Capability model:** every user is PQ. There is no "classic-only" state and no v9 fallback.

This ADR records the foundational choice and the rejection of hybrid; the per-artifact design (envelope v10, share v2, comment v2, API auth v3), size budget, and testing strategy are implementation details outside this ADR's scope.

## Consequences

### Positive

- **No dual-algorithm complexity:** no dual-signature window, no `alg` negotiation, no "hybrid-aware" protocol changes — one set of algorithms, one code path.
- **No migration machinery:** no user-migration window, no re-wrapping of legacy posts, no dual-read formats.
- **Quantum-resistant identity going forward:** stored messages and signatures are protected against harvest-now/decrypt-later from launch.
- **Hedged signatures by default:** ML-DSA is hedged per FIPS 204, and with ES256 gone the platform ECDSA nonce surface (random / deterministic / fault-attack class) is _removed_ rather than hedged.
- **Inherent recipient-only binding:** unwrapping a recipient's shard requires that recipient's ML-KEM private key — the "sender key as universal opener" attack that ephemeral ECDHE (ADR 0003) existed to prevent cannot even be expressed.
- **Simpler education:** the step-by-step UI surfaces a single KEM path (ML-KEM encaps/decaps → HKDF → AES-GCM), with no two-secret hybrid concatenation to explain.

### Negative / limitations

- **No classical fallback:** if ML-DSA / ML-KEM are broken — algorithmically or via implementation — there is no safety net. Mitigations: parameter agility via the wrap registry (switch to ML-KEM-1024 / ML-DSA-87 / SLH-DSA without renegotiating), watching NIST/CFRG updates, and reserving SLH-DSA (hash-based, conservative) as the fallback path.
- **Larger material:** ~9 KB key file, ~8 KB core inline (~5.5 KB directory-resolved), ~4.6 KB auth headers — affordable for this app but a real cost.
- **Forward secrecy is bounded and voluntary, not inherent:** the baseline uses a static long-term ML-KEM key — compromising it retroactively exposes messages addressed to that key, and PQ-only does not change this. [0026](./0026-intentional-kem-key-rotation.md) — **postponed** until the PQ-only baseline itself is implemented for Encrypt and Feednt — adds *bounded* forward secrecy via intentional, user-initiated KEM rotation: the directory holds one current key, superseded private keys are retained locally in the key file for epoch + 1 day so stored messages stay decryptable. Rotation is voluntary, though — users who never rotate stay on the no-FS static baseline. Per-message (ratchet-based) FS stays out of scope.
- **Key-material handling:** PQ private keys are raw bytes in JS memory on every runtime rather than non-extractable `CryptoKey` objects — Web Crypto in the supported runtimes has **no non-extractable key type for ML-DSA / ML-KEM**, so the `exportKey()`-blocking guarantee that [ADR 0002](./0002-in-memory-non-extractable-private-key-cache.md)'s in-memory cache rested on cannot hold for PQ keys. ADR 0002 is therefore **superseded by this ADR**: the memory-cache mechanism itself (and ADR 0016's safeStorage persistence) survives, but its non-extractability premise does not. Native non-extractable WebCrypto PQ keys were considered as a hardening alternative and rejected for now — see Alternatives.

## Alternatives considered

### Hybrid: keep classical cryptography alongside PQ (the industry default for existing deployments)

The alternative is to keep P-256 / ECDH / ECDSA and add ML-KEM / ML-DSA — e.g. hybrid key agreement (X25519MLKEM768) and/or composite (hybrid) ML-DSA signatures. The industry case for hybrid is real, but it is a _migration_ case. The TLS community, Cloudflare the most visible early adopter, ships hybrid key agreement (X25519MLKEM768), not PQ-only, and is explicit that this is a migration safety net: "we like to play it safe and deploy a hybrid key-agreement" ([State of the post-quantum Internet, 2025](https://blog.cloudflare.com/pq-2025)). Their reasons are all about _transitioning an existing deployment_ — a security-level margin against future lattice cryptanalysis, a hedge against a hypothetical total ML-KEM break, and a hedge against implementation bugs in brand-new PQ code (they cite KyberSlash, which hit Cloudflare's own library).

That reasoning does not apply here. It is anchored to a large, already-deployed user base that cannot drop classical cryptography overnight — harvest-now/decrypt-later traffic still in flight, legacy peers to interoperate with, PQ code too new to trust without a classical fallback. None of those conditions exist here: the protocol has **no production users and no migration**. There is no deployed base to protect, no traffic to hedge, no classical-only peers, no legacy files to dual-read.

The signatures layer points the same way. Composite/hybrid ML-DSA signatures were only standardized in late 2026 (RFC 10073 for X.509/PKIX; RFC 10082 for CMS), and RFC 10073 frames them as a regulatory _stepping stone_ for operators bolting PQ onto classical deployments they already run. Nor are they a security upgrade: Composite ML-DSA offers EUF-CMA rather than the SUF-CMA of pure ML-DSA (none of its combinations are SUF-CMA secure against a quantum adversary), so the RFC marks it NOT RECOMMENDED except where EUF-CMA is shown acceptable. Pure ML-DSA is the stronger, conservative choice here.

For these reasons the hybrid approach is rejected: PQ-only is justified on its own terms — the hybrid safety nets exist to manage a transition this protocol is not undergoing.

### Native non-extractable WebCrypto PQ keys (considered, rejected for now)

Instead of raw key bytes, private keys could be held as **native non-extractable `CryptoKey` handles** (`generateKey` / `importKey` with `extractable: false`): a compromised same-origin script could still _use_ the key but could not export it — a real hardening against key exfiltration that raw bytes in JS memory cannot offer. The API surface exists: the WICG _Modern Algorithms in the Web Cryptography API_ draft (unofficial, October 2026) defines ML-KEM-768/1024 and ML-DSA-44/65/87 with `raw-seed`, `pkcs8`, `spki`, `jwk` formats and `encapsulateKey` / `decapsulateKey` usages. It has shipped in Chromium 155+ (on by default October 2026) and Node.js ≥ 24.7.0 (requires OpenSSL ≥ 3.5).

Rejected for now on two independent grounds.

**Incompatible with the pure-noble backend.** noble-post-quantum cannot hold non-extractable keys. Its pure-JS API returns seed bytes as `Uint8Array`; even its runtime-native `webcrypto.js` wrapper generates with `extractable: true`, immediately exports the seed (`exportKey('raw-seed')`), and re-imports it on every operation. True non-extractability requires bypassing noble for all PQ operations — contradicting the Decision above. The two halves of the idea — noble does the math, and the keys are non-extractable — are mutually exclusive by construction.

**Platform availability is fragmented, and the benefit is bounded even where it exists.** As of December 2026, native PQ is on by default only in Chromium 155+; Firefox ships ML-KEM only (on by default in Nightly; ML-DSA unshipped); WebKit/Safari has none and no timeline. Electron pins Chromium per release: the desktop apps' current pin (Electron 43.2.0) bundles Chromium 150, where the algorithms exist only behind a developer-trial flag; the first Electron with native PQ is 45.0.0 (Chromium 156, October 2026), so desktop would need an Electron ≥ 45 floor. The mobile builds are Capacitor shells, not Electron: Android runs the device's Play-updatable system WebView (version-dependent), iOS runs WKWebView — no native PQ at all. A native-key path would therefore still need noble fallback for iOS and older Chromium — the dual code path this ADR avoids. And even on supported platforms the guarantee is exfil-hardening only: key-file bytes transit the JS heap at `importKey` time, in-tab use remains possible (ADR 0002's standing concession), and the key file itself is raw bytes on disk.

Conditions for revisiting: narrowing platform support to Chromium ≥ 155 browsers and Electron ≥ 45 desktop (while consciously accepting raw bytes on iOS and older Chromium) would make a native-key path feasible for those platforms. That would be a deliberate reopening of the key-material trade-off recorded in Consequences above — not a consequence of this ADR.

## References

- Related ADRs:
  - [0025](./0025-single-multi-key-private-key-file.md) — single multi-key private key file (the key-file consequence of holding ML-DSA + ML-KEM with no P-256).
  - [0026](./0026-intentional-kem-key-rotation.md) — intentional ML-KEM key rotation with bounded forward secrecy (the rotation mechanism the forward-secrecy limitation above relies on).
  - [0003](./0003-ephemeral-sender-ecdhe-for-key-manifest-shards.md) — ephemeral sender ECDHE for shards; the mechanism this decision retires (ML-KEM makes recipient-only binding inherent).
  - [0002](./0002-in-memory-non-extractable-private-key-cache.md) — in-memory non-extractable private key cache; **superseded by this ADR** (no non-extractable `CryptoKey` type exists for ML-DSA / ML-KEM in the supported runtimes; the memory-cache mechanism survives with raw key bytes). [0016](./0016-electron-safe-storage-private-key-persistence.md) — Electron safeStorage persistence (mechanism unchanged; payload shape per 0025).
- External:
  - FIPS 203 (ML-KEM), FIPS 204 (ML-DSA), FIPS 205 (SLH-DSA)
  - Cloudflare, _State of the post-quantum Internet in 2025_: https://blog.cloudflare.com/pq-2025
  - RFC 10073 (Composite ML-DSA for X.509/PKIX), RFC 10082 (Composite ML-DSA for CMS)
  - draft-ietf-tls-mlkem (hybrid key-agreement pattern for TLS 1.3)
  - WICG, _Modern Algorithms in the Web Cryptography API_ (draft CG report): https://wicg.github.io/webcrypto-modern-algos/
  - Node.js, _Web Crypto API — Modern Algorithms_: https://nodejs.org/api/webcrypto.html
  - Electron timelines (Electron ↔ Chromium/Node version mapping): https://www.electronjs.org/docs/latest/tutorial/electron-timelines
  - noble-post-quantum, `webcrypto.js` native-wrapper module: https://github.com/paulmillr/noble-post-quantum
