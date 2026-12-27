/-
T5 — authenticity and identity-binding integrity (computational tier).

Security case: `docs/verification/0001-security-case-v10.md` §6, Path B (owner
decision 2026-12-24): CONCRETE security bounds via game-hop reductions over the
idealized primitives of `IdealCrypto`, replacing the asymptotic "negligible in λ"
of the frozen §6 statements with explicit concrete bounds. (The §6 restatement is
an owner-review item; until then this tier is stated relative to `CompBounds`.)

Assumptions: A3 (ML-DSA SUF-CMA), A7 (SHA-256 second-preimage / `keyId`
thumbprint collision).

*T5 (informal, frozen):* no efficient adversary holding the stored/observed
material K can produce a valid ML-DSA signature over any canonical signable body
for a `keyId` whose ML-DSA private key it does not hold — so it cannot poison the
directory mapping `keyId -> (ML-DSA public key, ML-KEM public key)` for a `keyId`
it does not own.

Computational content. Model the adversary's random tape as a finite sample space
`ws`; directory-poisoning success is the event `poison`. Poisoning can only
succeed via one of two bad events:
  * `forged`   — a valid ML-DSA signature on a never-signed canonical body is
                 produced. The tight reduction "any protocol forger is an ML-DSA
                 SUF-CMA forger (same advantage)" transfers the concrete A3 bound
                 `B.dsaSufCma` to this event.
  * `collided` — a SHA-256 second preimage of the victim's `keyId` thumbprint is
                 found, letting the adversary substitute the binding; bounded by
                 the concrete A7 bound `B.hashSecondPre`.

Since `poison` implies `forged ∨ collided`, monotonicity (`Pr_mono`) + the union
bound (`Pr_or_le`) + the two concrete assumption bounds give
`Pr[poison] ≤ B.dsaSufCma + B.hashSecondPre`.

The per-event bounds `hForged`/`hCollided` are the hypotheses — the concrete
counterparts of A3/A7 together with the correctness of the tight reductions,
exactly as the symbolic tier is stated relative to `IdealCrypto`. The proved
content is the game-hop / union-bound arithmetic. Axiom footprint: Lean's standard
kernel axioms only (`propext`, `Classical.choice`, `Quot.sound`), never `sorryAx`
(owner-approved 2026-12-24); the symbolic tier remains fully axiom-free.
-/

import EncryptV10.Model.Computational

namespace EncryptV10

open Computational

/-- **T5 (computational tier)** — directory-poisoning / signature-unforgeability
with a concrete bound. Any adversary that poisons the directory for a `keyId` it
does not own must either forge an ML-DSA signature (bounded by the concrete A3
bound) or find a SHA-256 `keyId`-thumbprint second preimage (bounded by the
concrete A7 bound); the union bound adds the two. -/
theorem t5_computational {α : Type} (ws : List α)
    (poison forged collided : α → Bool)
    (hBad : ∀ a ∈ ws, poison a → forged a || collided a)
    (B : CompBounds)
    (hForged : Pr forged ws ≤ B.dsaSufCma)
    (hCollided : Pr collided ws ≤ B.hashSecondPre) :
    Pr poison ws ≤ B.dsaSufCma + B.hashSecondPre :=
  Rat.le_trans
    (Pr_mono ws (fun a ha hp => hBad a ha hp))
    (Rat.le_trans (Pr_or_le forged collided ws) (add_le_add hForged hCollided))

#print axioms t5_computational

end EncryptV10