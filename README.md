# Dealer Access Portal

A portfolio demo of a **Line OpenChat access request** workflow. Dealer branch staff verify their branch,
confirm their email with a one-time code, give consent and sign; an admin reviews the request and approves it,
which emails a private OpenChat invite. Built with Next.js, TypeScript and a violet Soft-UI design, desktop-first (1440px).
**All data is fictional** (`*.example` domains); the OpenChat room URL is a placeholder.

```mermaid
flowchart LR
  subgraph Public form
    A[Branch code] --> B[Email + OTP] --> C[Consent + signature] --> D[Request submitted]
  end
  subgraph Admin
    E[Login] --> F[Review request] --> G{Decision}
    G -->|Approve| H[Invite email via Mailpit]
    G -->|Reject| I[Neutral rejection email]
  end
  D -.-> F
```

The invite link only ever appears in the email. It is never shown in the public pages or the admin UI.

## Screenshots

| Branch lookup | Consent + signature | Request submitted |
|---|---|---|
| ![Branch lookup](docs/images/public-1-branch-lookup.png) | ![Consent and signature](docs/images/public-3-consent-signature.png) | ![Submitted](docs/images/public-4-submitted.png) |

| Admin login | Requests list | Request detail | Approve dialog |
|---|---|---|---|
| ![Admin login](docs/images/admin-1-login.png) | ![Requests](docs/images/admin-2-requests.png) | ![Detail](docs/images/admin-3-request-detail.png) | ![Approve](docs/images/admin-4-approve-dialog.png) |

(The email-verified step is in `docs/images/public-2-email-verified.png`.)

## Tech stack

Next.js (App Router) · TypeScript (strict) · Tailwind CSS v4 · React Hook Form + Zod · PostgreSQL 16 + Drizzle ORM ·
Mailpit (local SMTP) · Vitest · Playwright + axe-core · pnpm · Docker Compose.

## Features and security highlights

- Branch lookup returns **masked** names only; inactive and unknown codes look identical.
- OTP codes are **hashed, single-use**, expire in 10 minutes, with resend cooldown, attempt lockout and signed proof tokens (replay-protected).
- **Rate limiting** in Postgres plus a honeypot field; domain mismatch is a warning, never a block.
- Admin login with scrypt hashes, **signed expiring session cookies** (HttpOnly, SameSite=Strict) and **CSRF origin checks**.
- Review state machine with atomic transitions (`pending_review` → `approved` → `invite_sent` / `rejected`) and an audit trail.
- **Private invite link**: resolved server-side and sent by email only; enforced by tests and a client-bundle check.
- **No PII in logs** (event name + status only; a unit test enforces it).
- Signatures (drawn PNG or typed) are stored behind a `StorageProvider`; WCAG 2.1 AA checks run with axe in e2e.

## Known limitations (demo scope)

Single admin, stateless 8-hour sessions, `x-forwarded-for` is trusted for rate limiting, signatures on local disk,
fixed room URLs, placeholder consent text, desktop-only layout, and purging is a manual script (`pnpm db:purge`).
Details and rationale: [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Quick start

Requires Node 22+, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
pnpm admin:hash                      # type a password; it prints a scrypt hash
# edit .env: set ADMIN_PASSWORD_HASH='<the hash>' (keep the single quotes)
pnpm db:up && pnpm db:migrate && pnpm seed:demo
pnpm dev                             # http://localhost:3000
```

- Public form: <http://localhost:3000> (try branch code `1234`, `5678` or `2468`; the OTP arrives in Mailpit)
- Admin: <http://localhost:3000/admin/login> with `ADMIN_EMAIL` from `.env` (default `admin@lotustelecom.example`) and your password
- Mailpit inbox (OTP and invite emails): <http://localhost:8025>

`pnpm seed:demo` adds 10 demo requests across three branches and is safe to re-run. `pnpm db:seed` seeds reference data only.

## Try it

1. Open the public form, enter branch code `1234`, `5678` or `2468`, then your name and an email such as `you@lotustelecom.example`.
   Read the 6-digit code in Mailpit (<http://localhost:8025>), then add consent and a drawn or typed signature and submit.
2. Sign in at `/admin/login`, open the new request (status **Pending review**) and check the signature.
3. **Approve** it: one invite email lands in Mailpit, and the link never appears on any page. **Reject** another request:
   the requester gets a neutral email without your reason.
4. Use an email on another domain (for example `you@mailbox.example`) to see the **Domain mismatch** warning in the admin.
5. Enter a wrong OTP three times to see the 15-minute lockout.

## Troubleshooting

- **Cannot connect to the Docker daemon**: start Docker (Docker Desktop, Colima, ...) before `pnpm db:up`.
- **Admin login always fails**: `ADMIN_PASSWORD_HASH` in `.env` must be wrapped in single quotes; restart `pnpm dev` after editing `.env`.
- **Port 3000 or 5432 already in use**: stop the other process, or change the port mapping in `docker-compose.yml`.
- **Start over with clean data**: `pnpm db:down -v`, then `pnpm db:up && pnpm db:migrate && pnpm seed:demo`.

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js dev server / production build / serve the build |
| `pnpm lint` / `pnpm typecheck` | ESLint / TypeScript |
| `pnpm test` | Unit tests (no Docker needed) |
| `pnpm test:db` | Database integration tests (uses `openchat_test`) |
| `pnpm e2e` | Playwright end-to-end + axe tests (port 3100, `.data-test`) |
| `pnpm check:bundle` | After `pnpm build`: fail if the room URL or sample emails reach the client bundle |
| `pnpm db:up` / `pnpm db:down` | Start / stop Postgres and Mailpit |
| `pnpm db:generate` / `pnpm db:migrate` | Generate / apply Drizzle migrations |
| `pnpm db:seed` / `pnpm seed:demo` | Seed reference data / reference data + demo requests |
| `pnpm db:purge` | Delete OTP rows and rate-limit counters older than 1 day |
| `pnpm admin:hash` | Create a scrypt hash for `ADMIN_PASSWORD_HASH` |

E2E and DB tests never touch your dev data: they use `openchat_test`, port 3100 and `STORAGE_DIR=.data-test`, and clean up what they create.

## Project structure

```
src/app/            pages (public form, /admin/*) and API route handlers (/api/*)
src/components/     ui/ (public form) and admin/ (admin UI)
src/server/         server-only logic: lookup, otp, submit, auth, admin service, email, storage, invite
src/db/             Drizzle schema, seed, purge
src/lib/            shared schemas, form logic, admin formatting helpers
drizzle/            SQL migrations
fixtures/           fictional branches, dealers, rooms (rooms.json is server-only)
e2e/  tests/        Playwright specs / Vitest unit and DB tests
design/  docs/      design mockups / design spec, ADRs (DECISIONS.md), images
```

## Design and decisions

Design mockups: [`design/admin/`](design/admin/), summarised in [`docs/DESIGN_SPEC.md`](docs/DESIGN_SPEC.md). Architecture decisions (ADR 1–20):
[`docs/DECISIONS.md`](docs/DECISIONS.md).

## License

[MIT](LICENSE) © 2026 Chatree Nernplub
