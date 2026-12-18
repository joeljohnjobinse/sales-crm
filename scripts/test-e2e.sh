#!/usr/bin/env bash
# End-to-end API tests: real API + real PostgREST + real row-level security on a DISPOSABLE Postgres 16.
# Needs: PGHOST/PGUSER/PGPASSWORD/PGDATABASE (empty database), and POSTGREST_BIN (see POSTGREST_VERSION).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${POSTGREST_BIN:?set POSTGREST_BIN to the postgrest binary}"
export JWT_SECRET="test-secret-test-secret-test-secret-123" POSTGREST_PORT=3100 GATEWAY_PORT=3101 API_PORT=3102

cat supabase/tests/00_local_stub.sql supabase/migrations/*.sql | psql -q -v ON_ERROR_STOP=1 -o /dev/null
psql -q -v ON_ERROR_STOP=1 -c "create role authenticator noinherit login password 'x'; grant anon, authenticated to authenticator;"

PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null || true' EXIT
PGRST_DB_URI="postgres://authenticator:x@${PGHOST}:${PGPORT:-5432}/${PGDATABASE}" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon \
  PGRST_JWT_SECRET="$JWT_SECRET" PGRST_SERVER_PORT=$POSTGREST_PORT "$POSTGREST_BIN" & PIDS+=($!)
(cd apps/api && exec node --import tsx test/gateway.ts) & PIDS+=($!)
(cd apps/api && SUPABASE_URL="http://127.0.0.1:$GATEWAY_PORT" SUPABASE_PUBLISHABLE_KEY=test PORT=$API_PORT exec node --import tsx src/main.ts >/tmp/api-e2e.log 2>&1) & PIDS+=($!)

for _ in $(seq 1 60); do curl -s "http://127.0.0.1:$API_PORT/api/v1/me" >/dev/null 2>&1 && break; sleep 1; done
(cd apps/api && npx tsx --test test/e2e.test.ts)
