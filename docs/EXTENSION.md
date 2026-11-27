# Chrome companion v1.1.0

IMPLEMENTED_NOT_TESTED. No build, installation, browser check or actual Facebook post has been performed. The owner explicitly requested group browser automation and removal of AGENTS.md; earlier manual-only group scope is superseded. The separate prohibition on running tests/builds remains unchanged until requested.

## Install and pair (later operator action)

Install root dependencies and, when separately authorized, run bun run build:extension. Open chrome://extensions, enable Developer mode and Load unpacked apps/extension/dist. Output contains popup, module background, isolated groupComposer.js and manifest. There is no remote executable code. Add the exact chrome-extension://<id> to API EXTENSION_ORIGINS and restart API. Use HTTPS except loopback development.

In Accounts create a five-minute, one-use pairing code. In the popup enter the API base ending in /api and code, then grant access to that API host. Backend stores only device token hashes. Chrome storage.session survives popup close/service-worker suspension but clears at browser restart; re-pair then. One-minute alarm heartbeats rotate device credentials, serialized with other API calls.

## Post one selected group item automatically

Create a real group task with explicit post/destination pairs. Log into Facebook in the same Chrome profile using the Facebook identity you intend to post as. The task's Facebook account label does not switch the logged-in Facebook identity. Use only groups where you are allowed to post and content you intend to publish.

In the popup select the eligible current item and click **Đăng tự động lượt này**. The confirmation authorizes exactly that item's snapshot/destination. Chrome asks for optional scripting, access to www.facebook.com and attachment hosts. The background claims that item atomically, opens a visible group tab, injects the isolated composer adapter, verifies the destination path, opens an empty composer, fills text/link, transfers attachments, checks readiness, rechecks the server lease and clicks Post once.

This is automatic browser submission of one item per explicit start, not an unattended batch scheduler. The backend retains MANUAL_GROUP as the group task type; no new database table/migration is needed. Page publishing remains the separate official Meta API path.

The adapter uses ordinary visible UI controls. It does not read cookies/tokens, use private Facebook endpoints, emulate human typing, hide automation or bypass login/checkpoints/restrictions. English/Vietnamese accessible controls are supported in the source selectors; actual Facebook DOM compatibility is unverified. Unsupported or ambiguous controls stop execution rather than clicking another target. Existing user-opened/populated composer dialogs are not overwritten. Attachments are capped at 100 MiB total per browser attempt for memory safety; larger content retains the manual path.

## Results, cancellation and recovery

Clicking Post does not prove publication. It may fail validation or enter group moderation. SUBMITTED/UNKNOWN is recorded as NEEDS_REVIEW. Inspect the actual Facebook result and explicitly confirm SUCCESS/FAILED/NEEDS_REVIEW in the existing popup/dashboard; never retry an uncertain attempt automatically. Confirmed failures before the submit boundary get BROWSER_NOT_SUBMITTED and may be explicitly retried from the dashboard.

A server claim has a 90-second lease, refreshed every 15 seconds while running, and checks device/user/subscription/task eligibility. Only one device may attempt an item. Pause/cancel/disconnect and the popup's stop button stop further browser steps. A request already sent to Facebook cannot be recalled. Service-worker interruption is checkpointed as interrupted and becomes review, never resumed/reposted. The existing PostgreSQL worker recovers expired PROCESSING claims conservatively.

Manual copy/open/confirm remains available. Copy/open/submit never fabricates API confirmation or external IDs. Popup polls tasks every five seconds while open; background execution does not depend on the popup remaining open.

Permissions: storage, alarms and clipboardWrite; optional scripting plus individually requested API/Facebook/media hosts. No cookies permission or static Facebook content-script injection. The dynamic composer is injected only into the explicitly opened destination tab.

Meta's Groups API publishing permission was removed for all versions on April 22, 2024: https://developers.facebook.com/documentation/development/graph-api/changelog/version19.0 . Browser automation is a UI integration, not an official Groups API replacement or a guarantee of platform compatibility.
