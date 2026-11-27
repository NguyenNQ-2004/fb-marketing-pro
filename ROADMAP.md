# FB POST PRO delivery roadmap

Owner workflow: **FULL IMPLEMENTATION — MANUAL TEST ONLY**. No further phase approval gates. This tracks source delivery, not production readiness.

- [x] Accepted Frontend V3 baseline, PR #1 (496a4a3).
- [x] Accepted PostgreSQL/Prisma 19-table baseline, PR #2 (e623cf1).
- [x] Express foundation, authentication, authorization and tenant isolation code.
- [x] Accounts, groups, collections, drafts, saved posts, media and quota APIs.
- [x] Explicit task pairs, immutable snapshots and shared state machine.
- [x] PostgreSQL lease worker, scheduled processing and uncertain-outcome recovery.
- [x] Frontend asynchronous API facade, authentication, autosave and controlled polling.
- [x] Manifest V3 companion, device pairing, heartbeat and manual confirmation.
- [x] Subscription/order processing, development payment adapter and controlled Admin actions.
- [x] Docker/Nginx/HTTPS templates and operator documentation.
- [ ] Owner-requested verification of new implementation.
- [ ] Real SMTP, private storage, Meta permissions and chosen payment provider configuration.
- [ ] Deployment and production acceptance, only after explicit authorization.

All new code remains IMPLEMENTED_NOT_TESTED. See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) for configuration and actual execution history. Checked source items do not mean tests passed.
