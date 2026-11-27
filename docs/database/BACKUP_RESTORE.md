# Local backup and restore

These are development procedures, not an implemented or tested production backup schedule. Docker/pg_dump/pg_restore were unavailable on the execution host; commands require the Compose PostgreSQL image. For production later, design encrypted off-host backups, retention, access controls and restore drills in Phase 09/10.

Use PostgreSQL 17 dump/restore tools from the pinned container. Confirm the target database and sufficient disk space first. Below assumes the example username/db; adapt them to your local .env. Avoid piping binary dumps through PowerShell text redirection.

```sh
docker compose exec postgres pg_dump -U fb_post_pro -d fb_post_pro_dev --format=custom --file=/tmp/fb-post-pro-dev.dump
docker compose cp postgres:/tmp/fb-post-pro-dev.dump ./fb-post-pro-dev.dump
```

The dump includes private content and hashes; store it outside Git with restricted access. `.gitignore` excludes *.dump. To restore for verification, create a **new, explicitly named** local database and restore there, without `--clean` or overwriting the development database:

```sh
docker compose exec postgres createdb -U fb_post_pro fb_post_pro_restore_check
docker compose cp ./fb-post-pro-dev.dump postgres:/tmp/fb-post-pro-restore.dump
docker compose exec postgres pg_restore -U fb_post_pro --dbname=fb_post_pro_restore_check --no-owner --exit-on-error /tmp/fb-post-pro-restore.dump
docker compose exec postgres psql -U fb_post_pro -d fb_post_pro_restore_check -c 'SELECT count(*) FROM users;'
```

If the restore database already exists, stop and choose a fresh name; never drop it automatically. Compare table counts, constraints, custom functions/triggers and migration ledger, then perform read-only business checks. A restored task/payment database must not be connected to a live worker or webhook before reconciliation. Destructive cleanup of a verified restore database is a separate deliberate operator action, not part of these scripts.
