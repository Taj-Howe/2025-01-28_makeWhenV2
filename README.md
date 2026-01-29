# MakeWhen

Spec-first, server-authoritative project scheduling.

## Source of truth
- Behavioral spec: `spec.md`

## Dev
```
pnpm dev
```

## Tests
```
pnpm test
```

Note: migration tests are skipped unless `DATABASE_URL_TEST` is set.

## Database migrations
```
pnpm db:migrate
```

Set `DATABASE_URL` (and optionally `DATABASE_URL_TEST`) in your environment. See `.env.example`.
`DEV_USER_ID` is required for the current dev auth placeholder.

## Seed demo data
```
pnpm db:seed
```

Seed is idempotent by default and will skip if projects already exist. Set `SEED_FORCE=true` to override.

## Local API health checks
```
curl -X POST http://localhost:3000/api/query \
  -H "Content-Type: application/json" \
  -d '{"name":"projects_list","params":{}}'

curl -X POST http://localhost:3000/api/ops \
  -H "Content-Type: application/json" \
  -d '{"name":"project.create","payload":{"title":"Health Check Project"}}'

curl -N http://localhost:3000/api/sse
```

## Lint / Format
```
pnpm lint
pnpm format
```

## Architecture (high-level)
- **Server authoritative state**: all writes go through Ops, all reads through Queries.
- **Ops**: validated, transactional mutations that enforce invariants and permissions.
- **Queries**: read-only view models that compute derived fields.
- **Sync**: server emits invalidation events (SSE now, WebSockets later) so clients refetch.
- **UI**: Radix UI primitives with token-first theming (JSON tokens + optional CSS overrides).

See `ARCH.md` for details.
