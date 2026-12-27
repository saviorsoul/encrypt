/-
T2 — server-side confidentiality (computational tier).

Security case: `docs/verification/0001-security-case-v10.md` §6, Path B (owner
decision 2026-12-24): CONCRETE security bounds via game-hop reductions over the
idealized primitives of `IdealCrypto`, replacing the asymptotic "negligible in λ"
of the frozen §6 statements with explicit concrete bounds. (The §6 restatement is
an owner-review item; until then this tier is stated relative to `CompBounds`.)

Claim scoped to the passive-server adversary (substitution degrades to an
availability loss only); Byzantine senders are out of scope for T2.

*T2 (informal, frozen):* a passive server that observes the wire cannot learn a
message sealed for the recipient.

Computational content. Model the adversary's random tape as a finite sample space
`ws`. Confidentiality is a *distinguishing* claim, so we work with the
distinguishing advantage `distAdv g0 g4 ws` between the real protocol game `g0`
and the ideal (message-hidden) game `g4`. The real-to-ideal transition is a chain
of four game hops down the key-derivation hierarchy, each hop bounded by the
concrete bound of the primitive it idealizes:

  g0 ──A1 ML-KEM IND-CPA──▶ g1 ──A4 HKDF random oracle──▶ g2
     ──A5 AES-GCM AEAD──▶ g3 ──A6 fresh encapsulation randomness──▶ g4

  * hop 1 (A1): the encapsulated secret is indistinguishable from random
    (`B.kemIndCpa`);
  * hop 2 (A4): the HKDF-derived KEK is indistinguishable from a random oracle
    output (`B.hkdfRo`);
  * hop 3 (A5): the AES-GCM sealing of the DEK and the message is idealized
    (`B.aeadForge`);
  * hop 4 (A6): fresh encapsulation randomness rules out reuse attacks
    (`B.freshRandom`).

Each hop is a hybrid step (`distAdv_triangle`, §C3); the chain telescopes by
monotonicity of addition (`add_le_add`), giving the end-to-end bound

  distAdv g0 g4 ws ≤ B.kemIndCpa + B.hkdfRo + B.aeadForge + B.freshRandom.

The hop bounds are the hypotheses — the concrete counterparts of A1/A4/A5/A6
together with the correctness of each hybrid step, exactly as the symbolic tier
is stated relative to `IdealCrypto`. The proved content is the game-hop
telescoping arithmetic. Axiom footprint: Lean's standard kernel axioms only
(`propext`, `Classical.choice`, `Quot.sound`), never `sorryAx` (owner-approved
2026-12-24); the symbolic tier remains fully axiom-free.
-/

import EncryptV10.Model.Computational

namespace EncryptV10

open Computational

/-- **T2 (computational tier)** — server-side confidentiality with a concrete
bound. The real-to-ideal distinguishing advantage is at most the sum of the four
game-hop bounds (A1 IND-CPA + A4 HKDF random oracle + A5 AES-GCM AEAD + A6 fresh
randomness). -/
theorem t2_computational {α : Type} (ws : List α)
    (g0 g1 g2 g3 g4 : α → Bool) (B : CompBounds)
    (h1 : distAdv g0 g1 ws ≤ B.kemIndCpa)
    (h2 : distAdv g1 g2 ws ≤ B.hkdfRo)
    (h3 : distAdv g2 g3 ws ≤ B.aeadForge)
    (h4 : distAdv g3 g4 ws ≤ B.freshRandom) :
    distAdv g0 g4 ws ≤ B.kemIndCpa + B.hkdfRo + B.aeadForge + B.freshRandom := by
  -- Hop 1 + 2: real → KEK-random.
  have h02 : distAdv g0 g2 ws ≤ B.kemIndCpa + B.hkdfRo :=
    Rat.le_trans (distAdv_triangle g0 g1 g2 ws) (add_le_add h1 h2)
  -- Hop 3 + 4: AEAD → fresh randomness.
  have h24 : distAdv g2 g4 ws ≤ B.aeadForge + B.freshRandom :=
    Rat.le_trans (distAdv_triangle g2 g3 g4 ws) (add_le_add h3 h4)
  -- Telescope the two halves through the middle hybrid.
  have hmain : distAdv g0 g4 ws ≤
      (B.kemIndCpa + B.hkdfRo) + (B.aeadForge + B.freshRandom) :=
    Rat.le_trans (distAdv_triangle g0 g2 g4 ws) (add_le_add h02 h24)
  -- Re-associate to the flat four-term sum.
  have hassoc : (B.kemIndCpa + B.hkdfRo) + (B.aeadForge + B.freshRandom) =
      B.kemIndCpa + B.hkdfRo + B.aeadForge + B.freshRandom := by
    rw [← Rat.add_assoc]
  rw [← hassoc]
  exact hmain

#print axioms t2_computational

end EncryptV10