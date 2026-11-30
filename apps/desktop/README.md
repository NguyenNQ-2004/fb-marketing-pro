# Desktop updates

## Parallel posting

On the posting screen, choose **Đăng song song 2 tài khoản**. Prepare separate
drafts (Bài 1, Bài 2, etc.) with their images/videos, then assign posts and groups
under each profile. Select 2–10 personal profiles for the batch; at most two
profiles work concurrently, with only one active group per profile. A group can
only be selected once in the batch. Each profile retains its own browser data
and proxy. The delay applies between groups on the same profile.

The batch finishes when its selected groups are exhausted; it does not repeat
automatically. Stop/resume applies to the batch. Facebook authentication or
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
