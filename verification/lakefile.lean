import Lake
open Lake DSL

package verification where
  leanOptions := #[⟨`autoImplicit, false⟩]

@[default_target]
lean_lib EncryptV10
