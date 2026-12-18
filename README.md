# Sales CRM
Phase 0: database, isolation tests, shared validation, CI.

    npm ci
    npm run typecheck
    npm run test:db   # disposable Postgres 16 only, see scripts/test-db.sh

See docs/SECURITY.md before contributing.

## Tests
`npm run test:db` runs the database rules. `npm run test:e2e` runs the real API against a disposable
Postgres 16 and a PostgREST binary (set POSTGREST_BIN). Both need an empty, disposable database and
run automatically on GitHub for every pull request.
