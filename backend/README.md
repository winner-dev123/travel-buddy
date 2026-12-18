# Travel Buddy backend

Python 3.12 · FastAPI · Pydantic v2 · SQLAlchemy 2 (async) · Alembic · PostgreSQL 16 + PostGIS · Redis.
It is a modular monolith ([ADR-0001](../docs/adr/0001-modular-monolith.md)): one codebase deployed as several process roles.

## Status

| Area | State |
|---|---|
| Kernel: settings with production guards, JSON logging with redaction, request IDs, RFC 9457 errors, UUIDv7, signed cursors, feature flags | ✅ Implemented and tested |
| Authorization primitives: `Principal`, platform RBAC, `Allow`/`Deny` decisions, bearer authentication | ✅ Implemented and tested |
| Entitlement evaluator and group premium status ([docs/07](../docs/07-subscription-entitlement-policy.md)) | ✅ Pure logic, tested. Every user is on the free plan until billing lands (Phase 3) |
| **Identity (Phase 1)**: `POST /v1/auth/register`, `/login`, `/refresh`, `/logout`, `GET /v1/users/me`, `GET`/`DELETE /v1/users/me/sessions`, development IdP (`/v1/dev/idp/*`) | ✅ Implemented. Integration-tested against PostgreSQL, responses validated against the contract |
| **Profiles (Phase 1, BL-1.04)**: `PATCH /v1/users/me`, `POST /v1/users/me/onboarding/complete`, `GET`/`PATCH /v1/users/me/preferences`, `GET`/`PATCH /v1/users/me/privacy`, `GET`/`POST /v1/users/me/consents` | ✅ Implemented. Integration-tested, contract-validated |
| Health: `/health/live`, `/health/ready` | ✅ |
| Migrations: `0001` baseline (extensions, outbox, jobs, idempotency, append-only audit log), `0002` identity and profiles, `0003` Supabase access token hook (no-op without Supabase Auth), `0004` handle change tracking, `0005` destinations, `0006` user-selected locations, `0007` posts, `0008` social interactions, `0009` user blocks, `0010` feed, `0011` reports and moderation, `0012` rate-limit counters, `0013` notifications, `0014` restriction kinds, `0015` periodic tasks, `0016` data subject requests, `0017` media assets, `0018` post media, `0019` connections, `0020` discovery sessions | ✅ Verified against models (autogenerate diff); full up/down runs in CI with PostGIS |
| Other domain endpoints | ⏳ Per backlog. Nothing is mocked or stubbed |
| **Destinations (BL-1.05/1.06)**: directory, search, featured, lookup by path, children, point resolution (PostGIS); `python -m app.modules.destinations.seeding` loads the launch catalog | ✅ Implemented; resolution tests run in CI (PostGIS) |
| **Location (BL-1.07)**: browse destination (GET/PUT/DELETE, shown in `Me`), upcoming destinations | ✅ Implemented and integration-tested |
| **Posts (BL-1.10)**: create (idempotent), get, edit, delete, user post list; destination fan-out; visibility rules; photo posts | ✅ Implemented and integration-tested |
| **Social (BL-1.11)**: reactions, comments, bookmarks, shares, follows and follow requests; guest-mode public posts | ✅ Implemented and integration-tested |
| **Public profiles (BL-1.27)**: `GET /v1/users/{id}`, `GET /v1/users/by-handle/{handle}` with counts, follow status, restriction for private accounts and `indexable` | ✅ Implemented and integration-tested |
| **Blocks (BL-1.12)**: immediate, bidirectional, silent; removes follows | ✅ Implemented and integration-tested |
| **Feed (BL-1.13)**: `GET /v1/feed` (fallback chain, tabs, filters, v1 ranker, diversity, snapshots), `POST /v1/feed/feedback` | ✅ Implemented; Nearby tests run in CI (PostGIS) |
| **Reports & moderation (BL-1.14/1.26)**: `POST /v1/reports` (evidence snapshot, dedup, report + block); admin queue, report detail, assign, resolve, moderation actions (idempotent), user view, suspend/reinstate under `/v1/admin`; restrictions shown in `Me` and enforced on posting and commenting (BL-1.28). Staff routes need a platform role + MFA, enforce 30 min idle / 12 h absolute session limits and an `X-Audit-Justification` header on sensitive actions; every action is audit-logged in the same transaction | ✅ Implemented and integration-tested |
| **Rate limiting (BL-1.15)**: every route classed per the contract (`x-rate-limit-class`), sliding window in Redis, PostgreSQL or memory (`RATE_LIMIT_STORE`, off in tests), `RateLimit-*` headers, `429` + `Retry-After`, auth limits per IP, IdP subject and session, BFF client-IP forwarding (ADR-0021) | ✅ Implemented and tested |
| **Notifications (BL-1.16)**: `GET /v1/notifications` (cursor, `unread_only`, localized), `GET /v1/notifications/unread-count`, `POST /v1/notifications/read`; created from follow, reaction, comment and moderation events | ✅ Implemented and integration-tested |
| **Retention (BL-1.18)**: daily per-module purges per docs/04 §14, scheduled through `periodic_tasks` on every tick (worker, cron, after-response) | ✅ Implemented and integration-tested |
| **Account deletion (BL-1.17)**: `POST`/`DELETE /v1/users/me/deletion`, 30-day grace (login cancels), hourly erasure saga with Supabase Auth Admin deletion and cache purge | ✅ Implemented and integration-tested |
| **Media (BL-1.08, ADR-0022)**: `POST /v1/media/uploads`, `GET /v1/media/{id}`, `POST /v1/media/{id}/finalize`; presigned PUT to quarantine, verification, EXIF/GPS-free WebP variants; S3-compatible storage (own SigV4) or an in-process store in development (in memory, or in `MEDIA_LOCAL_DIR` shared with the worker) | ✅ Uploads, photo posts and avatars |
| **Editorial content (BL-1.23)**: `python -m app.modules.social.seeding` loads the editors' account and evergreen launch posts (after the destination seed); `python -m app.modules.social.editorial_photos fetch|load DIR` adds one credited Wikimedia Commons photo per post and the editors' avatar | ✅ Implemented; posts seeded on staging (photos not yet) |
| **Connections (BL-2.04)**: `/v1/connections/requests` (inbox, send, accept, decline, cancel), `/v1/connections` (list, remove); policies, cooldown, new-account limits, block hook, notifications | ✅ Implemented and integration-tested |
| **Traveler discovery (BL-2.02/2.03)**: `/v1/users/me/discovery-location` (destination or GPS resolved and discarded, TTL, invisible mode), `GET /v1/travelers/discover` (reciprocal, destination-scoped, bucketed matching, no coordinates) | ✅ Implemented and integration-tested (GPS path in CI) |
| **Trips (BL-4.04)**: `/v1/trips` (days, items with fractional ordering and tombstones, `If-Match` versions) and `POST /v1/trips/{id}/sync` for offline edits with conflict reporting | ✅ Implemented and integration-tested |
| **Groups (BL-3.07..3.10)**: `/v1/groups` (create with premium, settings and edits with `If-Match`, roles, members, restrictions, removal, leave, archive), invitations (direct and hashed links), ownership transfer, announcements; group chat with membership-synced access and moderation | ✅ Implemented and integration-tested |
| **Billing (BL-3.01/3.02)**: `GET /v1/billing/products`, `GET /v1/billing/entitlements`, `POST /v1/billing/purchases/verify` and `/restore`; subscription state machine and materialized grants; dev store (`DEV_BILLING_ENABLED`, `/v1/dev/billing/events`) | ✅ Core implemented and integration-tested; Apple/Google adapters need store credentials (503 until then) |
| **Push (BL-3.06)**: `POST`/`DELETE /v1/users/me/devices`, push job per notification (type preferences, quiet hours, live sessions, no message bodies), Expo adapter (`PUSH_PROVIDER`, optional `EXPO_ACCESS_TOKEN`) | ✅ Implemented and integration-tested |
| **Messaging (BL-3.03)**: `/v1/conversations` list/open/get, messages (seq history and gap sync, idempotent send, edit, tombstone delete), reactions, threads, receipts, mute, clear, pins; re-authorized on every send; `new_message` notifications; message reports | ✅ Implemented and integration-tested (realtime delivery is BL-3.04) |
| **Jobs (BL-1.09)**: Postgres job queue, outbox relay, `python -m app.worker [--once]`, `/internal/jobs/tick` (cron secret), after-response tick for serverless | ✅ Implemented and integration-tested |
| **Web cache webhooks (BL-1.25)**: signed `webCacheRevalidation` on profile visibility, handle and indexing changes | ✅ Implemented; enable with `WEB_REVALIDATE_URL`/`WEB_REVALIDATE_SECRET` (docs/11 §1.1) |
| **Realtime gateway (BL-3.04, ADR-0023)**: `wss://…/v1/realtime` (subprotocol `travelbuddy.v1`), auth frame, acks, fanout, receipts, typing, sync; `REALTIME_BUS=memory|redis` | ✅ Implemented and integration-tested; needs a long-running host (not Vercel serverless) |

### Signing in locally (development IdP)

With `DEV_IDP_ENABLED=true` (development or test only):

```bash
# 1. Mint a development ID token
curl -s localhost:8000/v1/dev/idp/token -H 'content-type: application/json' \
  -d '{"sub": "dev-ana", "email": "ana@example.com", "name": "Ana Souza"}'
# 2. First time: register (the age gate and consent versions are enforced)
curl -s localhost:8000/v1/auth/register -H 'content-type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"id_token": "<id_token>", "client": "web", "birth_date": "1995-05-17",
       "accepted_terms_version": "2026-11-01", "accepted_privacy_version": "2026-11-01", "locale": "en"}'
# 3. Afterwards: POST /v1/auth/login {"id_token": "...", "client": "web"}
```

## Layout

```
app/
  core/            # kernel. Must not import app.modules
  modules/<domain>/  # api.py, schemas.py, service.py (public), domain.py, models.py, repository.py, events.py
  main.py          # API app factory
  models_registry.py  # imports all models for Alembic
migrations/        # Alembic (async env, URL from settings)
tests/
  unit/            # no network
  integration/     # needs TEST_DATABASE_URL (PostGIS) and TEST_REDIS_URL
  contract/        # contracts/openapi/openapi.yaml + contracts/realtime/*.schema.json
```

Module boundary rules are enforced by [tests/unit/test_architecture_boundaries.py](tests/unit/test_architecture_boundaries.py). A module may import another module only via its `service` or `events`, and only downward in the layer DAG.

## Local setup

```bash
# from repo root: start PostGIS, Redis, MinIO
docker compose up -d

cd backend
python -m venv .venv
. .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
cp .env.example .env

alembic upgrade head
uvicorn app.main:create_app --factory --reload
# http://localhost:8000/health/ready · API docs (dev only): http://localhost:8000/v1/docs
```

## Deployments

| Environment | URL | Notes |
|---|---|---|
| Staging API | https://api-production-9dfc555a.up.railway.app | Railway project `travel-buddy` ([ADR-0028](../docs/adr/0028-firebase-platform-and-railway-hosting.md)): services `api` (pre-deploy `alembic upgrade head`, health `/health/live`) and `worker` (`python -m app.worker`), region `us-east4-eqdc4a`, `APP_ENV=staging`. Database and photos: Supabase free plan (session pooler; Storage over S3, ADR-0029). Sign-in: Firebase Auth (`travel-buddy-tb`), with Supabase Auth also accepted during the switch. Deploy with `railway up --service api` / `--service worker` from `backend/` |
| Old staging API | https://travel-buddy-api-jet.vercel.app | Vercel serverless (ADR-0019), no background jobs; replaced by Railway, kept until the cutover is confirmed |
| Database | Supabase project `dmvhbgxxxilcniadoqvb` (`us-east-1`) | Migrations `0001`–`0004` applied. RLS lockdown verified. Data API disabled ([ADR-0018](../docs/adr/0018-supabase-managed-postgres.md)) |
| Identity | Supabase Auth, same project | Trusted issuer in staging ([ADR-0020](../docs/adr/0020-supabase-auth-identity-provider.md)). Dashboard checklist below |

## Supabase (production database)

The database is Supabase-managed PostgreSQL ([ADR-0018](../docs/adr/0018-supabase-managed-postgres.md)):

1. In the Supabase dashboard open **Connect → Session pooler** and copy the URI.
2. Put it in `backend/.env` as `DATABASE_URL`, with the scheme `postgresql+asyncpg://` and `?ssl=require` appended (see [.env.example](.env.example)). `.env` is git-ignored, so never commit the password.
3. Apply the schema: `alembic upgrade head`. Every run ends by enabling Row Level Security on all tables and revoking Supabase's `anon`/`authenticated` access, so the auto-generated Data API cannot reach our data.
4. Recommended: disable the Data API in the dashboard (**Project Settings → Data API**). The backend does not use it.

Never point `TEST_DATABASE_URL` at Supabase. Integration tests truncate tables, and the fixtures refuse non-local hosts.

## Supabase Auth (identity provider)

Supabase Auth issues the ID tokens that `POST /v1/auth/login|register` exchanges for platform sessions ([ADR-0020](../docs/adr/0020-supabase-auth-identity-provider.md)). The backend only needs `OIDC_ISSUERS` (issuer `https://<ref>.supabase.co/auth/v1`, audience `authenticated`, `ES256`, the project's JWKS URL).

Dashboard checklist (Authentication unless noted):

| Setting | Required value | State (2026-11-09) |
|---|---|---|
| Sign In / Providers → anonymous sign-ins | Off (the verifier also rejects `is_anonymous`) | ✅ |
| Sign In / Providers → Confirm email | On | ✅ |
| Multi-Factor → TOTP | Enabled (staff need `aal2`, ADM-007) | ✅ |
| URL Configuration → Site URL | Public web origin | ✅ `https://travel-buddy-six-rho.vercel.app` |
| URL Configuration → Redirect URLs | Exact URLs only: `<web>/api/auth/callback`, `http://localhost:3000/api/auth/callback`, `travelbuddy://auth/callback`. Never wildcard hosts | ⏳ To add |
| Auth Hooks → Customize Access Token (JWT) Claims | Postgres function `auth_hooks.custom_access_token` (migration `0003`). Without it, every email counts as unverified | ⏳ To enable |
| Realtime → Settings → Allow public access to channels | Off (we do not use Supabase Realtime) | ⏳ Currently on |
| Sign In / Providers → Google, Apple | On, with client credentials from Google Cloud / Apple Developer | ⏳ Needs credentials |
| Attack Protection → CAPTCHA; leaked passwords; custom SMTP | Before public launch (T-AUTH-11) | ⏳ BL-6.09 |

Never trust `user_metadata` for security decisions: users can write it with `auth.updateUser`.

## Quality gates (same as CI)

```bash
ruff check app tests migrations && ruff format --check app tests migrations
mypy                       # strict, app/
pytest                     # unit + contract; integration tests skip without TEST_* URLs
TEST_DATABASE_URL=postgresql+asyncpg://travelbuddy:travelbuddy@localhost:5432/travelbuddy_test \
TEST_REDIS_URL=redis://localhost:6379/15 pytest -m integration
```

Link tests to requirements with `@pytest.mark.req("FEED-001")`. `python ../scripts/trace_requirements.py` builds the traceability matrix.

## Configuration

Settings are typed and validated at boot ([app/core/config.py](app/core/config.py)). Outside `development`/`test`, boot **fails** if a development-only adapter is enabled or `CURSOR_SIGNING_KEY` is weak (threat T-AUTH-08). See [.env.example](.env.example).
