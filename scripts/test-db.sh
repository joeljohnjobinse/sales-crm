#!/usr/bin/env bash
# Needs an EMPTY, disposable Postgres 16 (set PGHOST, PGUSER, PGPASSWORD, PGDATABASE).
# Never point this at a Supabase project.
set -euo pipefail
cd "$(dirname "$0")/../supabase"
cat tests/00_local_stub.sql migrations/*.sql tests/[1-9]*.sql | psql -q -v ON_ERROR_STOP=1 -o /dev/null
