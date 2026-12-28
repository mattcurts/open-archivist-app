#!/bin/sh
set -e

# Runs on every `api` container start. Safe at this project's scale (single
# self-hosted instance, not multiple replicas) - would need a different
# approach (e.g. a one-off migration job) if the api service ever scales out.
uv run --no-sync alembic upgrade head

exec "$@"
