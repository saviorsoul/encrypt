# 0026. Intentional ML-KEM key rotation with bounded forward secrecy

- **Status:** Postponed
- **Date:** 2026-12-19

> **2026-12-27 — Postponed.** Rotation depends on the PQ-only protocol itself: envelope v10, the v2 key file, and the directory record (with `kemChangedAt` / rate limit) are the surfaces this ADR evolves, and none of them are implemented yet. **First implement the post-quantum protocol properly for both Encrypt and Feednt** ([0024](./0024-post-quantum-only-protocol.md), [0025](./0025-single-multi-key-private-key-file.md), [migration plan](../migration/post-quantum-migration-plan.md)), **then revisit this ADR and implement key rotation** on top of the completed baseline. The design below stays as recorded — it is the agreed direction to pick back up once the PQ foundation lands.

## Context

Per [ADR 0024](./0024-post-quantum-only-protocol.md), v10 wraps each recipient's DEK with a **static** ML-KEM-768 public key: the recipient's long-term KEM private key is the only decryption path for every message ever addressed to them. A compromise of that key retroactively exposes the user's entire history — **forward secrecy is absent** (ADR 0024 Consequences; migration plan §6.7, §11).

The industry answer to this is Signal's Double Ratchet: fresh per-message secrets, erased after use, yielding forward secrecy (FS) and post-compromise security (PCS). It does not port to this protocol's shape:

- Feed posts, shares, and comments are **one-way broadcasts** — stored, read asynchronously by many recipients, on multiple devices, possibly fully offline. There is no interactive session whose state both parties advance and erase.
- **An information-theoretic limit:** a post that must remain readable during the retention period requires its decryption material to *exist* during that period. Anything that exists can be compromised. Per-message FS for a retained broadcast would mean erasing the key after publication — which makes the post permanently unreadable, defeating storage.

The achievable goal is therefore **bounded forward secrecy**: bound each key's exposure window so a single compromise exposes a bounded slice of history rather than everything, and new traffic heals at rotation. The bound comes from **rotation** — and rotation must be designed around this app's realities: private keys are user-managed local artifacts (key file / safeStorage / in-memory cache), the directory is a simple store, and users can be offline for long stretches.

Three product constraints shape the design:

1. **Rotation is intentional and frontend-initiated.** The user decides when to rotate; nothing in the system rotates or expires keys on a timer.
2. **Skipping rotation must never break delivery.** If the user does not create a new KEM key, messages must remain sendable to them with the existing public key.
3. **Rotation is rate-limited and confirmed before it takes effect.** The server accepts **at most one key change per 24 hours** per identity, and a key becomes current only on a **successful backend response**. Pathological frequency (e.g., rotating every second) is therefore rejected at the source: excess attempts stay as a single local "pending" entry, never touch the directory record, and never change the current key — the system stays functional and bounded instead of absorbing churn.

## Decision

Adopt **bounded forward secrecy via intentional, user-initiated ML-KEM-768 rotation**: the directory holds exactly one current KEM key per identity plus the server-stamped timestamp of its last accepted change; rotations are limited to **one per 24 hours** and take effect only on **successful backend confirmation** — each key entry carries a `pending` / `accepted` status — its `createdAt` is the acceptance timestamp returned by the database, empty while `pending`; superseded private keys are kept **locally, in the user's key file**, for **epoch + 1 day** (31 days — the 30-day epoch/message retention horizon plus a 1-day margin), so already-stored messages stay decryptable.

### 1. Rotation is intentional and client-initiated

- Rotation is an explicit user action in the app (Settings → Security → "Rotate encryption key"). There is **no automatic rotation, no scheduled expiry, and no server-driven invalidation** — keys never age out.
- Rationale: the KEM private key lives in user-managed artifacts. A forced rotation would strand offline devices (unable to decrypt the new current key until they re-import material) and break senders holding cached material. Intentional rotation places the decision — and the resulting FS responsibility — with the user, matching the local-first key model.

### 2. Key lifecycle: one current key in the directory, confirmed rotation, epoch + 1 day of local retention

Each `keyId` has exactly one **current** ML-KEM-768 public key, published in the directory with a fresh binding credential (ADR 0024 Decision). The directory holds **only that one record** — there is no window in which it serves two keys, no superseded-key state, and no visibility into pending keys. Rotating means:

1. The client generates a new ML-KEM-768 key pair locally and records it in the key file with status **`pending`** and an **empty `createdAt`** — no database timestamp exists for a key the backend has not accepted yet (§5). A new rotation attempt replaces any existing pending entry — a pending key was never in effect, so discarding it is lossless.
2. The ML-DSA-65 identity key signs a new binding credential `{ keyId, mlKemPublicKey }` for the new key — the credential shape of ADR 0024 is unchanged.
3. The client uploads the public key + credential to the backend (authenticated).
4. **On a successful backend response**, the client flips the entry's status to **`accepted`** and stores the acceptance timestamp returned by the backend as the entry's `createdAt` (the value the server stamped as `kemChangedAt`, §4/§8) — only then does the key become current, locally and in the directory. The previously accepted entry becomes superseded (retained per §6).
5. **On rejection** (24-hour rate limit, auth failure, network error), the entry **stays `pending`**: the current key is unchanged locally and in the directory. The user may retry once the window has elapsed, or discard the pending key. There is no partial state — the key changes only on a successful response.

The directory record is replaced only on success, stamping `kemChangedAt` — the server time of the last accepted KEM change, the **only rotation metadata the database keeps** (§4) — and returns that timestamp to the client, which mirrors it as the new entry's `createdAt` (§5).

Rules:

- **Senders** resolve the recipient's key out-of-band at send time (D2). Because the directory holds exactly one record per `keyId`, the resolved key is **always the current (accepted) one** — no selection logic, no staleness reconciliation on the sender side.
- **Stored messages keep their original ciphertexts.** Key manifests already in the database carry the `kemCiphertext` of whichever key was current when they were encrypted; rotation never re-wraps or rewrites them.
- **Recipients** decrypt with any retained private key (§6): each superseded private key stays **in the user's key file, locally**, for **epoch + 1 day** after its supersession, so every stored ciphertext addressed to it remains decryptable. After that it is pruned.
- **Stale-material sends still deliver, best-effort.** A sender holding a superseded public key (cached, or exchanged out-of-band) can still encapsulate to it — ML-KEM performs no validity check — and the recipient decapsulates it while the private key is retained. But nothing re-advertises the superseded key: conformant senders always re-fetch at send time (D2), so after rotation new traffic goes to the current key.
- **Rate limiting bounds churn at the source.** At most one key change is accepted per 24 hours per `keyId`; excess attempts are rejected without touching the record or the current key, and locally they can only ever produce a single pending entry. Even if the user initiates rotation every second, the app, the key file, and the directory stay functional and bounded (constraint 3).

The epoch + 1 day window is therefore a **recipient-side, local-retention bound — not a directory or sender bound**: delivery never hard-fails on key age, because the key file — not the directory — is what guarantees decryption of stored messages.

### 3. Skipping rotation is always safe

- A key's validity does not depend on its age. If the user never rotates, the current key stays current indefinitely and every send keeps working exactly as today — **no delivery path regresses** (constraint 2).
- The epoch + 1 day retention window begins only when a *new* key is accepted; it is a property of supersession, not of age.
- The app surfaces the current key's age (from `kemChangedAt` / the key file) and nudges rotation after the 30-day epoch — **non-blocking**. FS is voluntary: the nudge educates, the user decides.

### 4. `kemChangedAt`: the timestamp of the last accepted KEM change — the only rotation metadata in the database

- The directory record carries `kemChangedAt`, a UTC timestamp **stamped by the server** on a successful rotation acceptance (server time — a client-supplied value could not authoritatively enforce the rate limit). Besides the current public material and its binding credential, it is the **only** rotation-related information the database keeps: no sequence counters, no superseded-key records, no pending keys, no status flags. On a successful rotation the response carries this timestamp back to the client, which mirrors it as the accepted entry's `createdAt` in the key file (§5).
- What it is for: the **24-hour rate-limit anchor** (§8 — a rotation within 24 hours of it is rejected), **key age** (the Settings display and the 30-day nudge, §7), and a **best-effort staleness signal** — a client may remember the newest `kemChangedAt` it has seen per `keyId` and flag a directory record that looks older, prompting a re-fetch or a fresh out-of-band exchange.
- What it is **not**: a security anchor. It is directory metadata — the binding credential's signature remains the sole trust anchor for the KEM key. Tampering with it degrades the rate limit, the age UX, and the staleness hint, not key trust.
- The client may pre-check the age locally for early UX feedback ("next rotation allowed at …"), but the server is authoritative.

### 5. Private key envelope v2: KEM history with `pending` / `accepted` status

Rotation must not strand old ciphertexts, and the key file remains the single backup/restore unit (ADR 0025). The envelope evolves to **version 2** with a status-carrying KEM key list:

```json
{
  "version": 2,
  "keys": {
    "mlDsa65": { "alg": "ML-DSA-65", "priv": "<base64>" },
    "mlKem768": [
      { "alg": "ML-KEM-768", "priv": "<base64>", "createdAt": null, "status": "pending" },
      { "alg": "ML-KEM-768", "priv": "<base64>", "createdAt": "2026-12-19T10:15:00.000Z", "status": "accepted" },
      { "alg": "ML-KEM-768", "priv": "<base64>", "createdAt": "2026-11-19T10:15:00.000Z", "status": "accepted" }
    ]
  }
}
```

- `mlKem768` becomes an array of `{ alg, priv, createdAt, status }` entries: accepted entries **newest first** by `createdAt`, plus at most one `pending` entry with an **empty (`null`) `createdAt`**, always at index 0 (it is the newest key by generation order; once accepted it keeps index 0 as the newest accepted entry).
- `status` is **`pending`** (generated, not yet confirmed by the backend — not in effect) or **`accepted`** (backend-confirmed — was or is the directory's current key). At most **one** entry is `pending` at a time; a new rotation attempt replaces any existing pending entry.
- **Current key = the first entry with `status: "accepted"`** (index 0 when no pending entry exists; index 1 while one does, since the pending entry always sits at index 0). When the pending entry is accepted it becomes the newest accepted entry — i.e. the current key — and the previous one becomes superseded. Position plus status carry the roles; there is no separate `current` flag that could diverge.
- `createdAt` is **the acceptance timestamp returned by the database**, never a locally generated one: the empty (`null`) value is present whenever `status` is `pending` — a key the backend has not accepted has no database timestamp — and a successful rotation response supplies the timestamp the server stamped as `kemChangedAt` (§4/§8), which the client stores verbatim. It is **functional metadata, not inert**: it drives the retention deadline (§6 — a superseded key's deadline is epoch + 1 day past the `createdAt` of the key that superseded it), the ordering of accepted entries, and the key-age display. The signed binding credential deliberately carries no timestamp — this is local file metadata mirroring directory state, not a wire claim.
- Version 1 envelopes remain importable (normalized in memory to a one-entry `accepted` history) so key files downloaded before rotation support never break; the app writes version 2 only. A v1 import has no locally known acceptance timestamp, so its `createdAt` is backfilled from the directory record's `kemChangedAt` once the record is available — and stays empty until a later fetch or rotation response supplies it (the age display shows "unknown" meanwhile). That is an import shim, not dual-format persistence.
- **Multi-device:** rotation updates the local envelope; other devices pick up the new current key by re-importing the updated file (the app prompts to download it after a successful rotation). Until then, a stale device can still decrypt old messages (retained history) and can still send (its own keys are unchanged) — but not messages addressed to the new current key. This is a documented limitation of the user-managed-file model; meanwhile already-stored messages stay readable, and sends to stale material still deliver best-effort (§2).

### 6. Decryption and pruning: try retained keys; prune at epoch + 1 day, hard-capped

- The shard carries `kemCiphertext` but not which KEM key produced it — **no wire change**. The recipient tries each retained **accepted** private key (current + superseded within the retention window; pending keys are never addressed by stored ciphertexts) until the AES-GCM tag check on the DEK unwrap passes, the implicit validation v10 already relies on (migration plan §6.2). The set is bounded (§6 cap), so try-all is negligible.
- **Retention rule:** a superseded private key is pruned (envelope + local store) **epoch + 1 day (31 days) after its supersession** — i.e., 31 days past the `createdAt` (acceptance timestamp) of the key that superseded it — the ~30-day message retention horizon plus a 1-day margin. Rationale: conformant senders re-fetch at send time (D2), so every ciphertext addressed to the superseded key was created before rotation, and stored messages live ~30 days — the window covers all of them. Stale-material sends after rotation are best-effort (§2) and carry no decryption guarantee past the window.
- **Hard cap (safety valve):** the envelope keeps at most **32 entries**; when exceeded, the oldest superseded accepted entry is pruned first (current and pending entries are never cap-pruned). With the 24-hour rate limit, normal operation stays within the cap on its own (current + at most ~30 superseded within the 31-day window + at most one pending), so the cap rarely bites — it is enforcing insurance against pathological local state. An earlier draft relied on this cap as the primary defense against every-second rotation; the server-side rate limit now handles churn at the source, and the cap remains as redundancy.
- Steady state: monthly rotation → 2 entries (~12 KB); daily rotation → up to ~32 entries with the full window; every-second rotation → at most one pending entry plus the accepted history, bounded.

### 7. Rotation UX

- Settings → Security shows the current key (first `accepted` entry) with its fingerprint and age (from its `createdAt` / `kemChangedAt`), a "Rotate encryption key" action, and — when one exists — the pending key with its `pending` status and no timestamp yet ("awaiting backend confirmation") plus **Retry** (re-upload once the 24-hour window has elapsed) and **Discard** actions.
- The confirmation dialog states the consequences: the new key is generated as *pending* and takes effect only on a successful backend response; at most one key change is accepted per 24 hours, so a rotation attempted within 24 hours of the last one is rejected and stays pending; messages already stored for the old key stay readable for epoch + 1 day; the updated key file must be downloaded and distributed to other devices.
- After a successful rotation, the app prompts to download the updated envelope (the file is the artifact other devices import; the directory record is already updated, so the prompt can be dismissed without affecting delivery).
- After a rejection, the app states the reason (e.g., "a key change was already accepted within the last 24 hours — next one allowed at …") and offers Retry / Discard.
- A non-blocking nudge appears when the current key is older than the 30-day epoch.

### 8. Directory

- The `users` record holds the single current `{ mlDsaPublicKey, mlKemPublicKey, bindingCredential, kemChangedAt }`. `kemChangedAt` is the only additional rotation metadata; the directory never holds or serves a superseded key, a history, a counter, or a pending key — one record per `keyId`, always the accepted current one.
- **Rate limit:** a rotation upload is accepted **at most once per 24 hours** per `keyId`, anchored on `kemChangedAt` (server-stamped). A rejection (HTTP 429 with a retry hint) leaves the record untouched — the client's pending key simply stays pending. On success the record is replaced, `kemChangedAt` is stamped with the server's acceptance time, and **that timestamp is returned in the response** — the client stores it as the entry's `createdAt` (§5).
- **Concurrent rotations resolve cleanly:** if two devices rotate independently, the first acceptance wins; the second is rate-limited, keeps its key pending, and is prompted to re-import the winning envelope rather than race a last-write.
- The server stays a dumb store otherwise: it checks the credential signature and auth, enforces the rate limit, stamps `kemChangedAt`, and never re-orders, re-signs, or interprets keys.

## Forward secrecy accounting

| Scenario | Exposure |
| --- | --- |
| Current key compromised | Messages encrypted to it since publication — bounded by the time until the next accepted rotation (≤ ~30 days of traffic with a ≤30-day cadence). |
| Superseded key compromised | Messages encrypted while it was current — created before rotation, stored within the retention horizon. The directory no longer directs traffic to it; stale-material sends are best-effort additions (§2). |
| Rotating at least every 30 days | Any single key's exposure ≤ ~30 days of traffic; new traffic heals at rotation + propagation. |
| Never rotating | Unbounded — equivalent to today's no-FS baseline. The user's explicit, prompted choice. |

The 24-hour rate limit bounds rotation *frequency* (churn), not exposure — a key can still be rotated less often than daily, and its exposure ends only when the next rotation is accepted. Frequent rotation strictly improves the bound (the current key's lifetime shrinks); its cost is local history, bounded by the retention window and the §6 cap.

The guarantee is **bounded FS + healing at rotation**, not per-message FS or PCS. That is the honest ceiling for stored broadcast messaging (§Context); claiming more would contradict the information-theoretic limit.

## Consequences

### Positive

- **Bounded exposure:** one compromised key exposes a bounded window (~30 days of traffic with a ≤30-day rotation cadence), not the full history.
- **Healing:** after rotation, new traffic uses a fresh key; a compromised old key does not expose new traffic once senders re-fetch — the directory serves only the current key.
- **No partial states:** a key becomes current only on backend confirmation — a rejected or failed rotation can never leave the client encrypting to a key the directory does not serve. A pending entry carries no database timestamp at all, so it can never be mistaken for a key the directory serves.
- **No delivery regression:** skipping rotation changes nothing; local retention keeps already-stored ciphertexts decryptable; stale-material sends still deliver best-effort; recipients never lose decryption of old messages within the retention horizon.
- **Bounded at any frequency:** the 24-hour rate limit rejects excess churn at the source; locally, at most one pending entry can exist and the key file stays within its cap — every-second rotation cannot bloat, break, or lock out the system (constraint 3).
- **Minimal database footprint:** the directory stores the current key material, its binding credential, and one server-stamped timestamp — nothing else about rotation, and no visibility into pending keys.
- **One artifact:** envelope v2 keeps the key file as the single backup/restore unit (ADR 0025 philosophy) — any device importing it can decrypt the retained history.
- **No wire format change:** no shard or schema edits; the binding credential shape is untouched; decryption is try-all over a bounded set.
- **Consistent with the existing design:** rotation is binding-credential replacement (already anticipated in ADR 0024 and migration plan §6.1) over directory replace semantics (plan §7.1).

### Negative / limitations

- **FS is voluntary:** a user who never rotates has the no-FS baseline. Mitigated by nudges, not enforced — enforcement would violate constraint 2.
- **The 24-hour limit can frustrate:** a user who rotates by accident (or whose device rotates, e.g. a sync bug) must wait a full day to rotate again; the pending key simply waits. Accepted as the cost of churn resistance.
- **Pending keys linger:** a rate-limited pending key stays in the file until accepted or discarded; the UI surfaces it, but nothing auto-expires it.
- **Superseded private keys stay on the device for epoch + 1 day:** required to keep stored messages readable; a device compromised within that window exposes the superseded key's pre-rotation traffic.
- **Multi-device propagation is manual:** other devices must re-import the updated envelope; a stale device cannot decrypt new-current-key messages until it does.
- **The key file grows with rotation history:** bounded by the retention window and the 32-entry cap (~12 KB for monthly rotation), but no longer constant-size.
- **Weak rollback resistance:** a compromised directory can replay an old — but credential-valid — key with a stale `kemChangedAt`, and clients have no signed ordering signal to detect it (Alternatives). The credential anchor still authenticates the key as belonging to the identity, so the damage is an FS regression, not impersonation; the best-effort staleness hint (§4) may surface it.
- **Try-all decryption scales with history:** bounded by the cap; if it ever needs to be O(1), a key identifier on the shard would do it — deferred, since no wire change is wanted today.

## Alternatives considered

### Automatic / scheduled rotation (timer-driven)

- Would make exposure windows predictable without user action.
- **Rejected:** violates the intentional-rotation constraint; forced rotation strands offline/stale devices (they cannot decrypt the new current key until they re-import) and breaks senders holding cached material past any hard cut-off. With retained key history, automatic rotation buys no additional FS over intentional rotation — the exposure bound is set by compromise timing either way — while adding background machinery and failure modes.

### Optimistic local rotation (switch to the new key at generation, reconcile later)

- Would make rotation feel instantaneous and avoid the pending state entirely.
- **Rejected:** a rejected (rate-limited) or failed rotation would leave the client current on a key the directory does not serve — senders resolving the directory key could not reach it, and self-encryption of new messages would silently use a key nobody resolves. Confirm-before-switch avoids every partial state: the key changes only when the backend confirms. The cost is a short pending window plus the 24-hour rate limit, both acceptable.

### Signal-style Double Ratchet (per-message FS + PCS)

- **Rejected for broadcasts:** information-theoretically incompatible with stored, re-readable, multi-device posts (§Context — retained readability requires retained key material). For an interactive 1:1 session it is feasible (PQXDH-style initial agreement + a KEM ratchet), but this protocol has no session-based 1:1 surface today; recorded as future work if 1:1 becomes interactive. A pure-PQ ratchet is itself research-grade — ML-KEM is unidirectional, there is no canonical PQ double-ratchet standard, and Signal itself only made the *initial* handshake PQ (PQXDH); its ongoing ratchet remains classical.

### MLS / TreeKEM (group FS + PCS)

- **Rejected:** assumes coordinated, generally-online group state with epoch synchronization and a group controller — a poor fit for a stored personal feed with offline recipients.

### Per-message ephemeral KEM keys with sender-side erasure

- **Rejected:** the recipient's decryption capability requires the recipient's key material to exist at read time (asynchronous, multi-device); erasing it makes stored messages unreadable. The same wall as broadcasts.

### Directory-side overlap: serve the superseded key alongside the current one for 30 days

- An earlier draft of this ADR had the directory keep serving the superseded key during the window, with senders reconciling cached material.
- **Rejected for simplicity:** one record per `keyId` means the resolved key is always the current one — no sender-side selection or reconciliation logic, no window bookkeeping on the server. Delivery to stale material is already covered by recipient-side retention (§2/§6), so directory-side overlap added complexity without a delivery guarantee it did not already have.

### Deleting the superseded private key at rotation (no retention)

- **Rejected:** stored ciphertexts addressed to the old key — key manifests that stay in the database — would become permanently undecryptable the moment the user rotates. Retention for epoch + 1 day is what keeps "stored messages stay readable" true.

### Absorbing churn client-side (no server rate limit; cap the key file instead)

- An earlier draft tolerated every-second rotation and bounded the damage with the 32-entry envelope cap.
- **Superseded by the server rate limit + confirmation:** accepting arbitrary rotation frequency means every attempt hits the directory and the key file churns locally; the rate limit rejects excess changes at the source (one accepted per 24 hours) and confirmation guarantees no partial state. The envelope cap is retained as a safety valve, no longer the primary defense.

### Signed monotonic counter (`kemSeq`) in the binding credential

- An earlier draft of this ADR signed a per-`keyId` counter into the binding credential (`{ keyId, mlKemPublicKey, kemSeq }`) and paired it with a client high-water mark, giving strong rollback detection against a compromised directory.
- **Rejected for simplicity:** the directory holds only the current key and conformant senders re-fetch at send time (D2), so a signed counter defends a narrow scenario — replay of old, credential-valid keys, whose damage is an FS regression rather than impersonation. A plain `kemChangedAt` timestamp delivers the useful parts (rate-limit anchor, key age, best-effort staleness hint) as one field, keeps the credential shape exactly as ADR 0024 fixed it, and adds no ordering machinery. The accepted gap is recorded in Consequences (weak rollback resistance).

### Keep envelope v1; store superseded private keys outside the file (platform-local only)

- **Rejected:** splits the backup unit — a user restoring from the key file alone would lose decryption of old ciphertexts, and a new device importing the file could not read history. Envelope v2 keeps one artifact authoritative (ADR 0025).

## Flow (summary)

```
User initiates rotation (Settings → Security)
        │
        ▼
generate new ML-KEM-768 pair → key-file entry status "pending", createdAt empty
        │
        ▼
ML-DSA signs binding credential { keyId, mlKemPublicKey }   (shape unchanged, ADR 0024)
        │
        ▼
upload → backend validates (auth v3 + credential signature + 24h rate limit vs kemChangedAt)
        │
        ├─► success: record replaced; kemChangedAt = server acceptance time (returned to client);
        │           entry flips "pending" → "accepted", createdAt = returned timestamp  →  new key is current
        │
        └─► rejected (rate limit / auth / network): entry stays "pending";
                    current key unchanged; Retry later or Discard
        │
        ▼
key file v2: superseded accepted entries pruned at epoch + 1 day, cap 32 (safety valve)
        │
        ├─► senders: resolve the record (always the current accepted key) → encapsulate
        ├─► recipients: try retained accepted keys → decrypt old + new ciphertexts
        └─► other devices: re-import the updated envelope
```

## References

- Code (touch points, to be adapted when implemented):
  - `packages/core/src/crypto/pq/pqKeyEnvelope.ts` — envelope v2 (KEM array newest-first by `createdAt`; `createdAt` = DB acceptance timestamp, `null` while `status` is `pending`; 32-entry cap, epoch + 1 day pruning)
  - `packages/core/src/crypto/privateKeyMaterial.ts` — material carries the current (accepted) key + retained history
  - `apps/encrypt/web/src/services/db/storedPublicKeys.ts` — local records + newest-`kemChangedAt` tracking
  - `apps/encrypt/web/src/hooks/useKeys.ts` — rotation action (generate pending → upload → confirm → accept) + updated-envelope download
- Related ADRs: [0024](./0024-post-quantum-only-protocol.md) (PQ-only protocol — the binding credential and the static-KEM no-FS baseline this ADR bounds), [0025](./0025-single-multi-key-private-key-file.md) (key file — envelope v2 evolves its shape), [0022](./0022-registration-via-friendship.md) (registration/friendship vouching — initial key ownership), [0016](./0016-electron-safe-storage-private-key-persistence.md)/[0017](./0017-electron-main-process-private-key-crypto.md) (Electron persistence — envelope text in safeStorage).
- Migration plan: §6.1 (binding credential), §6.7 (forward secrecy), §7.1 (`users` table, rotation endpoint + rate limit), §11 (non-goals — amended by this ADR).
- External: FIPS 203 (ML-KEM); Signal PQXDH design notes (prekey-based hybrid agreement — context for the rejected ratchet alternative); RFC 9420 (MLS/TreeKEM — context for the rejected group alternative).
