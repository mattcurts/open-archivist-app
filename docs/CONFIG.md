# Configuration

Environment variables the stack reads, in more depth than the comments in `.env.example`.

Docker Compose reads `.env` from the repository root, so copy `.env.example` to `.env` for a
deployment. The Python code does **not** load `.env` files: when running without Compose, export
any variable you want to change in your shell.

## `DATABASE_URL`

- **Read by:** the API, in `server/app/db.py`.
- **Format:** an async SQLAlchemy URL, e.g. `postgresql+asyncpg://<user>:<password>@<host>:<port>/<db>`.
- **Bare-metal default if unset:** `postgresql+asyncpg://postgres:postgres@localhost:5432/open_archivist` -
  fine for local dev against the Postgres container shown in the README.
  **Must be changed** for any real bare-metal deployment: never run with the default
  `postgres`/`postgres` credentials once the database is reachable beyond `localhost`.
- **Under Docker Compose:** the `api`/`worker` services in `docker-compose.yml` always build
  this from `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` pointed at the `postgres` service
  hostname - they ignore a host-set `DATABASE_URL` entirely (one pointed at `localhost` would be
  unreachable from inside a container). Set the `POSTGRES_*` vars below to change it under Compose.
- **Tests:** the test suite creates and **drops all tables** in this database. Never point it at
  one holding real data.

## `CELERY_BROKER_URL`

- **Read by:** the API (to enqueue jobs) and the worker, via `server/app/celery_app.py`.
- **Format:** a Redis URL, e.g. `redis://<host>:<port>/<db>`.
- **Bare-metal default if unset:** `redis://localhost:6379/0` - fine for local dev against a
  plain `docker run redis` container.
- **Under Docker Compose:** always hardcoded to `redis://redis:6379/0` (the `redis` service
  hostname) in `docker-compose.yml`, for the same reason as `DATABASE_URL` above - not
  configurable via `.env` under Compose.

## `SYNC_DATABASE_URL`

- **Read by:** Celery task bodies, in `server/app/db_sync.py`.
- **Format:** a synchronous SQLAlchemy URL, e.g. `postgresql+psycopg://<user>:<password>@<host>:<port>/<db>`.
  Celery's default execution model doesn't run an asyncio event loop, so task bodies use this
  instead of the API's async `DATABASE_URL`/`server/app/db.py`.
- **Default if unset:** `postgresql+psycopg://postgres:postgres@localhost:5432/open_archivist` -
  should point at the same database as `DATABASE_URL`, just via a sync driver.
- **Under Docker Compose:** built from the `POSTGRES_*` variables, like `DATABASE_URL`.

## `DATA_DIR`

- **Read by:** the API and worker, in `server/app/storage.py`.
- **Format:** a filesystem path (absolute or relative to the process's working directory).
- **Bare-metal default if unset:** `data` (relative to wherever `uv run` is invoked from) -
  `server/data/` is gitignored.
- **Under Docker Compose:** hardcoded to `/app/data` in `docker-compose.yml`, mounted from the
  `archivist-data` named volume shared between the `api` and `worker` containers, since the
  worker needs to read the page images the API wrote and the API needs to serve the PDF the
  worker produced.

## `POSTGRES_USER`

- **Read by:** only the `postgres` container itself (via Docker's standard `postgres` image
  entrypoint) and `docker-compose.yml`'s construction of `DATABASE_URL` for `api`/`worker` -
  no Python code reads this directly. Only relevant under Docker Compose - bare-metal dev sets
  the full `DATABASE_URL` directly instead (see above).
- **Default if unset:** `postgres` - fine for local dev.
- **Only applied on first init:** the official Postgres image only reads
  `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` the first time it initializes an empty data
  directory. Changing these after the `postgres-data` volume already exists won't update the
  existing user/password/database and will just cause connection failures - remove the volume
  (`docker compose down -v` or `docker volume rm`, losing existing data) to apply a change.

## `POSTGRES_PASSWORD`

- **Read by:** same as `POSTGRES_USER` above - only relevant under Docker Compose.
- **Default if unset:** `postgres` - fine for local dev. **Must be changed** for any deployment
  reachable beyond a trusted local Docker network, same rule as `DATABASE_URL`'s embedded
  credentials above.

## `POSTGRES_DB`

- **Read by:** same as `POSTGRES_USER` above - only relevant under Docker Compose.
- **Default if unset:** `open_archivist` - fine for local dev.

## `TAILSCALE_HOSTNAME`

- **Read by:** `Caddy`, via `{$TAILSCALE_HOSTNAME}` substitution in the root `Caddyfile`. Only
  relevant under Docker Compose - Caddy is the one service in the stack that needs a real
  Tailscale-assigned hostname to terminate TLS for.
- **Format:** the tailnet hostname Tailscale assigned the host, e.g.
  `my-server.my-tailnet.ts.net` - see `docs/TAILSCALE.md`.
- **Default if unset:** none - required. An unset value resolves to an empty string, which
  Caddy will refuse to start a site block for.

## `CADDY_TLS_CERT_PATH`

- **Read by:** `Caddy`, via `{$CADDY_TLS_CERT_PATH}` substitution in the root `Caddyfile`'s `tls`
  directive. Path is inside the `caddy` container, where `docker-compose.yml` mounts the
  repo-root `./certs` directory (gitignored - it holds private key material) read-only to
  `/certs`.
- **Format:** an absolute filesystem path inside the container.
- **Default if unset:** `/certs/tls.crt` - matches the filename `docs/TAILSCALE.md`'s
  `tailscale cert` command is documented to produce. Only need to override this if you name the
  cert file something else in `./certs`.

## `CADDY_TLS_KEY_PATH`

- **Read by:** `Caddy`, via `{$CADDY_TLS_KEY_PATH}` substitution in the root `Caddyfile`'s `tls`
  directive. Same `./certs` mount as `CADDY_TLS_CERT_PATH` above.
- **Format:** an absolute filesystem path inside the container.
- **Default if unset:** `/certs/tls.key` - matches the filename `docs/TAILSCALE.md`'s
  `tailscale cert` command is documented to produce. Only need to override this if you name the
  key file something else in `./certs`.
