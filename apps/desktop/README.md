# Desktop updates

## Parallel posting

Prepare each profile directly on the main posting page: select A, edit its ten
draft slots and media, tick its posts and groups; select B and prepare B's own
drafts and assignments. Switching profiles or restarting the app restores the
profile's editor/filter/selection preferences. Draft/media metadata is kept in
the workspace, and profile preferences are saved alongside the profile's proxy
in `account-configs.json`. On upgrade, legacy shared drafts are preserved and
copied independently into existing profiles. New profiles start with blank slots.

Click **Đăng nhiều TK** to expand the inline account selector. Choose prepared
profiles and set the common posting delay, repeat toggle and rest between rounds.
No separate composition dialog is required. At most two profiles post concurrently,
with one group active per profile and each profile's own browser data and proxy.
Different Facebook accounts may select the same group; each retains its own
post content and media. Two profiles logged into the same Facebook identity are
still rejected to keep one active operation per actual account.

If repeat is enabled, an account that finishes waits for every other selected
account to finish. The common rest starts only after the entire round completes;
then the whole batch starts the next round together (at most two active profiles).
New-round task creation is idempotent across restarts. Stop/resume applies to the
batch. Facebook authentication or
restriction warnings stop the batch. After an interrupted app session, in-flight
items require review instead of being sent again automatically.

Run `bun run --cwd apps/desktop test:parallel` for the simulated scheduler and
browser UI checks. These tests use synthetic profiles and do not contact Facebook.

## Publishing updates

The installed app checks the public GitHub Releases feed for
`NguyenNQ-2004/fb-marketing-pro`. End users do not need a GitHub account or token.

To release a new desktop version:

1. Increase `version` in `apps/desktop/package.json` and its workspace entry in `bun.lock`.
2. Run `bun run --cwd apps/desktop typecheck`, `bun run typecheck:web`, and `bun run --cwd apps/desktop test`.
3. Run `bun run dist:desktop` from the repository root.
4. Commit the release source and push the branch to GitHub.
5. From the repository root, run `pwsh -File scripts/publish-desktop-release.ps1 -Publish`.

The publisher uses `GH_TOKEN` or the existing Git Credential Manager sign-in.
It validates the generated installer checksum, uploads the installer, blockmap,
and `latest.yml` into a draft, verifies all three uploads, and then publishes the
release. Without `-Publish`, it leaves a draft for review. Never put a GitHub
token in the desktop build or frontend environment.

Use a new version for each release. The publisher refuses to replace an existing
published release. The Git tag points to the current committed source, so push
that commit before publishing. Do not change the app ID or data directory when
releasing updates; existing browser profiles should continue using their data.

Users on older versions can click **Cập nhật**, download the new version, and
restart to install. Merely making the source repository public does not create
an update; a published stable release with its three assets is required.
