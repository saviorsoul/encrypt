# USERS-11 — Get invited via invitation ID

**As** a new key holder  
**I want** to accept an invitation ID from a registered friend with my v10 key  
**So that** I can join their network with my key already registered via key upload.

## Acceptance criteria

- A registered inviter creates an invitation and receives a one-time invitation ID.
- The invitee's key arrives registered via key upload (open mode, ADR 0028) — the accept route is auth-only by design and registers no one.
- The invite page keeps its own GDPR consent before accepting.
- Accepting the invitation creates a mutual friendship and gives the invitee feed access (message creation enabled).

## Related

- E2E: `apps/feed-lab/web/e2e/users/USERS-11-get-invited-via-id.spec.ts` (also seeds the shared registered identity later specs depend on)
- ADR: [0028](../../adr/0028-registration-via-key-upload.md)
- Supersedes [USERS-3](USERS-3-get-invited-via-id.md) (deprecated).