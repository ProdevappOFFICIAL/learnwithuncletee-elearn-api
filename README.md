# Learnwithuncletee Elearn API (`api-elearn`)

Standalone Express + TypeScript + Prisma API for the Elearn sub-site. It has its **own database, accounts, JWT secret and permissions** and shares nothing with the school API (`../api`) except the short-lived admin link secret.

## Quick start

```bash
pnpm install
pnpm prisma migrate deploy   # applies migrations to the Neon database
pnpm seed                    # imports classes, subjects, lessons, videos, questions, CBT sets, Q&A, news + demo learners
pnpm dev                     # http://localhost:4100
```

Optional: create a native Elearn admin account (for staff who are not school admins):

```bash
ADMIN_EMAIL="admin@example.com" ADMIN_PASSWORD="a-strong-password" pnpm create:admin
```

## Environment (`.env`)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Runtime Postgres/Neon URL |
| `DIRECT_URL` | Direct (non-pooled) URL used by Prisma migrations |
| `PORT` | API port (default `4100`) |
| `JWT_SECRET` | Own secret for Elearn access tokens (32+ chars) |
| `ELEARN_LINK_SECRET` | Shared with the school API; verifies 60s school-admin link tokens |
| `FRONTEND_URL` / `ALLOWED_ORIGINS` | CORS allow-list for the web app |

## Accounts & roles

- `STUDENT` — public learner account. Signup (`POST /api/auth/register`) is the only public account creation path: role is hard-coded to `STUDENT`, and the session scope is `LEARNER`. Students can never reach `/api/admin/*`.
- `MEMBER` — teacher/contributor. Created only by an Elearn `ADMIN`. Starts with **zero** console permissions; an admin assigns each section individually. Sessions have `STAFF` scope.
- `ADMIN` — full console access. School admins are auto-linked: the school API mints a 60-second, single-use link token (`POST /api/auth/elearn-link`, school ADMIN only) which the web exchanges at `POST /api/auth/admin/link`. If the email already belongs to a non-admin Elearn account the link is refused — existing students/members are never promoted.

### Security model

- Access tokens are bound to a server-side session + scope; every request re-reads the user's role and status from the DB (JWT role claims are not trusted for authorization).
- `STAFF` sessions require an active `ADMIN`/`MEMBER`; `LEARNER` sessions require an active `STUDENT`. Role changes and suspensions revoke sessions immediately.
- Member permissions are explicit rows in `ElearnMemberPermission`. `sanitizeMemberPermissions` drops unknown keys and admin-only keys (`accounts.*`, `classes.manage`, `settings.manage`), which can never be assigned to a member.
- `requirePermission(key)` guards every admin route; `ADMIN` passes, `MEMBER` only passes keys assigned to them. Sidebar visibility mirrors these permissions.
- Self-protection rules: nobody can change their own role/status or delete themselves; the last active ADMIN cannot be demoted, suspended or deleted.
- Auth endpoints are rate-limited; CORS is origin-restricted; practice CBTs are graded server-side (answers never sent before submission, client-sent scores ignored).

## API surface

| Prefix | Audience |
| --- | --- |
| `/api/auth` | `register`, `login/student`, `login/staff`, `admin/link`, `refresh`, `logout`, `me` |
| `/api/public/elearn` | Public content: `home`, `bootstrap`, `subjects`, `lessons`, `videos`, `practice` (+ `POST /:id/submit`), `past-questions`, `questions` (+ learner-only ask/answer), `leaderboard`, `news`, `search`, `ai/quiz`, `sitemap` |
| `/api/me/elearn` | Learner-only: `overview`, `lessons/:slug/complete`, `bookmarks` |
| `/api/admin/elearn` | Staff console: `overview`, accounts + member permissions, content CRUD, question bank, practice sets, attempts, Q&A moderation, leaderboard, settings + upcoming exams |

## Scripts

- `pnpm dev` — run with ts-node
- `pnpm build` / `pnpm start` — compile and run `dist/`
- `pnpm test` — Vitest unit tests
- `pnpm prisma migrate deploy` / `pnpm prisma generate`
- `pnpm seed`, `pnpm create:admin`
