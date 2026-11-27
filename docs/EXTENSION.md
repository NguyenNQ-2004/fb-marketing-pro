# Chrome companion

IMPLEMENTED_NOT_TESTED. No build, browser launch, installation or publication performed.

When the owner requests verification: install root dependencies, run bun run build:extension, open chrome://extensions, enable Developer mode and Load unpacked apps/extension/dist. Output contains local popup, module service worker and manifest; no remote executable code.

Add Chrome's extension ID to the API's comma-separated EXTENSION_ORIGINS as an exact chrome-extension://<id> origin and restart API. Use HTTPS except loopback development. In Accounts open the extension guide, create a five-minute one-use pairing code, then enter API base ending in /api and code in the popup. Grant access only to that API host.

Backend stores token hashes. Chrome storage.session holds credentials across popup close and service-worker suspension; browser restart clears them and requires pairing. One-minute background alarms rotate token/update lastSeenAt. API calls serialize rotation/actions. Disconnect, device revocation and user locking invalidate device access.

Popup polls every five seconds while open: permitted due manual tasks, snapshots/media links, copy, open normalized group URL, explicit SUCCESS/FAILED/NEEDS_REVIEW confirmation, pause/resume/cancel, disconnect and dashboard. Copy/open never confirms publication. Paused tasks remain visible for resume. Page API tasks cannot be manually confirmed through the device path.

Permissions: storage, alarms, clipboardWrite and optional configured API host. No cookies/content scripts/Facebook host permissions, credential extraction, typing simulation or automated Facebook UI posting. Offline status derives from heartbeat, never fake latency.
