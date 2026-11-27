# Repository instructions

- The main product repository is `fb-marketing-pro`; the official frontend is `apps/web/`.
- Frontend V3 baseline: `NguyenNQ-2004/GIAODIENTOOLFB` commit `c8f508a6be903d717dbd3506f9a7df99168c13db`.
- Preserve the approved design system, layout, 13 screens and working frontend behavior. Do not rebuild the frontend or add features outside the approved scope.
- Database First and API Contract First: use `docs/frontend/DATA_CONTRACT.md`, `API_MAPPING.md`, `ACTIONS.md`, `SCREEN_MAPPING.md`, `TASK_STATE_MACHINE.md` and `apps/web/src/types/` as references. Every field must match the contract; every action must have defined business behavior.
- Preserve immutable snapshots, reactive state, IndexedDB media, validation, idempotency, the task state machine and service abstractions.
- Retain MockAppService until a real backend is implemented. DEMO is local mock data, not production authentication or PostgreSQL. Never weaken the production build guard.
- Group publishing assists the user in preparing and confirming posts on Facebook. Future Fanpage publishing uses official Meta APIs with valid permissions.
- Use Bun 1.4.5 and the single root `bun.lock`; do not add competing lockfiles, submodules, secrets or generated build output.
- Run `bun run typecheck:web`, `bun run test:web` and an explicitly opted-in DEMO build before completing each phase. Report all checks not performed and remaining limitations accurately.
- Preserve existing owner changes. Do not force push, rewrite history, merge without instruction or implement later roadmap phases during Phase 01.
