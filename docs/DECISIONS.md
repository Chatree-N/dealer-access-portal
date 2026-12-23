# Architecture & Technical Decisions

This file tracks significant technical and architectural decisions made throughout the project lifecycle.

## 1. Package Manager: pnpm
- **Decision:** Use `pnpm` instead of `npm` or `yarn`.
- **Rationale:** Fast, disk-space efficient (content-addressable store), and strict dependency resolution to avoid phantom dependencies.

## 2. Runtime: Node 22 LTS
- **Decision:** Standardize on Node 22 LTS (or newer LTS).
- **Rationale:** Ensures long-term support, security updates, and performance improvements over older EOL versions like Node 20.

## 3. Database ORM: Drizzle ORM
- **Decision:** Use Drizzle ORM instead of Prisma.
- **Rationale:** 
  - **SQL-like Builder:** Generates predictable and optimizable SQL queries with excellent TypeScript inference.
  - **Lightweight:** Does not require a separate heavy query engine process.
  - **Migrations:** Uses plain SQL migrations that are easy to review and run.

## 4. Scope & Architecture
- **Decision:** The project is a mini/demo application running locally only via Docker Compose.
- **Rationale:** Keeps infrastructure simple and avoids unnecessary cloud deployment complexity for a portfolio piece.

## 5. Rate Limiting
- **Decision:** Implement rate limiting using Postgres counters (`rate_limits` table) and a honeypot field.
- **Rationale:** Avoids the operational burden and vendor lock-in of Upstash/Redis while providing adequate protection for a demo. Cloudflare Turnstile remains a documented future upgrade path.

## 6. Branch Data Seeding
- **Decision:** Use a fixed seed for branch data instead of an external master list.
- **Rationale:** Simplifies setup and guarantees consistent fictional data for the demo.

## 7. Invite Links
- **Decision:** Use fixed room URLs implemented via an `InviteLinkBuilder` interface (`FixedUrlInviteLinkBuilder`). The `invite_tokens` table is included in the schema but unused.
- **Rationale:** Meets current requirements simply while documenting the future expiry mode. The link is never shown on the success page, only sent via email.

## 8. Email
- **Decision:** Use SMTP to Mailpit for local development, abstracted behind an `EmailSender` interface.
- **Rationale:** Provides reliable local testing of outbound emails (e.g., OTPs) without a real provider. Domain-match checks are warning-only and never block submission.

## 9. Admin Authentication
- **Decision:** Single admin login via email/password, hashing stored in `.env.local`, with a signed session cookie. Handled via an `AuthProvider` interface.
- **Rationale:** Avoids the complexity of Auth.js / SSO for a simple demo while keeping the architecture open for future SSO integration.

## 10. File Storage
- **Decision:** Store signature images on local disk under `.data/` (gitignored) via a `StorageProvider` interface.
- **Rationale:** Avoids external dependencies like Google Cloud Storage for local development.

## 11. Design Tokens Update (Axe Accessibility)
- **Finding:** The design token for secondary text (`#6B7280`) on `#F3F4F6` failed WCAG 2.1 AA color contrast (4.39:1 vs required 4.5:1). On `#FAFAFB` it is 4.63:1 and on `#F7F8FA` it is 4.55:1 (both pass).
- **Decision:** Modified the implementation to use `#4B5563` (a darker shade) for secondary text when placed on `#F3F4F6` or darker grey surfaces to ensure accessibility compliance.

- I added fixtures/seed-data.json (34 branches, 4 dealers, 9 rooms, sample requesters) and fixtures/branches.csv. Use seed-data.json as the single source of truth: replace the contents of fixtures/branches.ts with a typed loader over seed-data.json (no duplicated data). Treat status "inactive" as notfound (same generic response). Keep leading zeros (codes are strings). Cover these in unit tests: 0042, 9999, 6001, a dealer with no emailDomains (no warning), a dealer with two domains, uppercase email. Keep room URLs out of anything imported by client components.

## 12. Mock Logic updates (Phase 2A)
- **Decision:** Phase 2 mock lookup runs client-side; Phase 3 moves lookup and domain check to the server and returns only masked data.
- **Rule:** The masking rule is "First word + space + first letter of the second word + …", returning standard generic responses for inactive or invalid branches.

## 13. High-Fidelity Design Implementation (Phase 2B & 2C)
- **Decision:** The application UI was updated to strictly match the design specifications (see `docs/DESIGN_SPEC.md`).
- **Rationale:** Ensure the application accurately reflects the approved design tokens, spacing, typography, and specific component behaviors.
- **Approved Deviations & Standards:**
  - Wording is sanitized for real brands/people, and we exclusively use fictional `*.example` domains (e.g., `jane@example.com`, `lotustelecom.example`) for all fixtures, scenarios, and tests.
  - The use of `#B91C1C` for error text/borders (deviating from `#DC3E3E` in the design) is strictly enforced to satisfy WCAG AA contrast requirements.
  - The Stepper component exactly mirrors the design (e.g. pale green fill `#DCF5E7` with dark green `#2E7D5B` checkmark for completed steps, and violet connectors).
  - The Branch Information card layout, "Next" button label, and required field asterisks were brought to 1:1 parity with the design.
  - The OTP Resend flow perfectly matches the design layout and cooldown text ("Resend code in Ns").

## 14. Database schema (Phase 3A)
- **Status:** Approved & Implemented
- **Context:** Transitioning the application from client-side mock fixtures to a robust PostgreSQL database foundation using Drizzle ORM.
- **Tables (12 tables):**
  1. `dealers`: Dealer entity (`id` PK, `name`, `created_at`).
  2. `dealer_email_domains`: Allowed email domains for warning detection (`id` PK, `dealer_id` FK, `domain`, `created_at`).
  3. `branches`: Branch master data with `dms_code` unique constraint, dealer FK, name, province, region, `status` enum (`active`/`inactive`), and `created_at`.
  4. `openchat_rooms`: Stores OpenChat room configurations (`id` PK, `name`, `url`, `created_at`).
  5. `room_to_dealer_region`: Routing/mapping table linking dealer and region to a specific room (`id` PK, `room_id` FK, `dealer_id` FK, `region_name`, `created_at`).
  6. `consent_texts`: Versions of terms and legal consent text (`version` PK, `content`, `active_from`, `active_to`, `created_at`).
  7. `admin_users`: Administrative accounts for approval back-office (`id` PK, `email` unique, `password_hash`, `role`, `created_at`, `last_login_at`).
  8. `requests`: Public access requests (`id` PK like `REQ-0001`, `branch_id` FK, `first_name`, `last_name`, `email`, `email_verified_at`, `consent_text_version` FK, `consent_at`, `signature_kind` enum, `signature_ref`, `status` enum, `rejection_reason`, `reviewer_id` FK, `room_id` FK, `invite_sent_at`, `ip_hash`, `user_agent`, `created_at`). Composite index on `(email, status)` for duplicate-pending checks.
  9. `email_verifications`: OTP verification tracking (`id` PK, `email`, `code_hash`, `expires_at`, `attempts`, `last_sent_at`, `resend_count`, `locked_until`, `created_at`).
  10. `audit_log`: System and admin audit records (`id` PK, `actor`, `action`, `entity`, `entity_id`, `before` jsonb, `after` jsonb, `created_at`).
  11. `rate_limits`: Postgres counters for IP / request rate limiting (`key` PK, `window_start`, `count`).
  12. `invite_tokens`: Future token-based invite access table (`token_hash` PK, `request_id` FK, `room_id` FK, `expires_at`, `used_at`, `created_at`).
- **Enums:**
  - `branch_status`: `active`, `inactive`
  - `request_status`: `pending_review`, `approved`, `invite_sent`, `rejected`
  - `signature_kind`: `drawn`, `typed`
- **Key Architectural Decisions:**
  - **No `drafts` table:** A server-side drafts table would persist unverified personal identifiable information (PII such as unfinished names, emails, and signatures) prior to consent. To adhere to strict privacy-by-design and prevent unnecessary PII retention, drafts are held strictly in client component state during the session.
  - **`invite_tokens` is unused (per ADR 7):** Fixed room invite URLs are delivered directly via email upon admin approval. The `invite_tokens` table is created in the schema to ensure forward schema compatibility for future single-use token-based invite expiration, but remains unused in the current architecture.
  - **Hashed OTP codes (`code_hash`):** Raw OTP codes are never stored in plaintext in `email_verifications`. Storing one-way cryptographic hashes prevents database read leaks or exposure in logs/backups from compromising verification security.
  - **OpenChat room URL server-side only:** The `url` column in `openchat_rooms` is strictly kept on the server and never exposed to client bundles or public API responses (enforced by `check:bundle` script and `server-only` guards).

## 15. Desktop-Only Architecture
- **Decision:** Desktop-only. Target viewport 1440px. Mobile/responsive layouts are out of scope; WCAG 2.1 SC 1.4.10 Reflow is knowingly not met, all other AA checks still apply.
- **Rationale:** The application is an enterprise internal dealer web portal meant for desktop workstation environments. Dropping mobile complexity allows cleaner styling, reduced maintenance overhead, and focused accessibility on desktop screens.

## 16. Server-Side Lookup Transport and Rate-Limiting Design (Phase 3B)
- **Status:** Approved & Implemented
- **Context:** Transitioning branch lookup, email domain checks, and duplicate request checks from client-side mock fixtures (ADR 12) onto the server backed by PostgreSQL, ensuring the browser never receives dealer/branch data it does not need.
- **Decision 1 (Transport - Route Handlers over Server Actions):**
  - Implemented Next.js App Router Route Handlers (`POST /api/branch/lookup`, `POST /api/checks`) rather than Server Actions.
  - **Rationale:** Route Handlers provide standard HTTP semantics, enabling explicit HTTP 429 Too Many Requests status codes with `Retry-After` headers, standard HTTP 400 Bad Request responses for invalid schemas, clean decouple from React client runtime, and robust rate-limiting controls.
- **Decision 2 (Data Minimization & Masking):**
  - Input: 4-digit branch code validated by Zod (`branchCodeSchema`).
  - Output: strictly `{ status: "found" | "not_found", maskedDealer?: string, maskedBranch?: string }`.
  - Masking rule: First word + first letter of the second word + "…" (e.g., `Lotus Telecom` -> `Lotus T…`). Single word: word + "…".
  - Never returns dms_code, room info, email domains, or full names. Inactive branches collapse to `{ status: "not_found" }`, ensuring that inactive branches are completely indistinguishable from non-existent codes in both the API response and the UI to prevent status enumeration.
- **Decision 3 (Server-Side Checks):**
  - **Domain Mismatch Check:** Server checks whether the email domain matches any of the branch dealer's configured domains in `dealer_email_domains`. Returns a warning flag only (`isDomainMismatch: boolean`), never blocks. If the dealer has 0 configured domains, returns false.
  - **Duplicate Request Check:** Server checks the `requests` table for existing `pending_review` requests for the same branch and email (case-insensitive). Returns only a boolean flag (`isDuplicate: boolean`) without revealing request identifiers or requester identities.
- **Decision 4 (Atomic Rate Limiting & Honeypot):**
  - Rate limiting is tracked in the PostgreSQL `rate_limits` table using atomic `INSERT ... ON CONFLICT ("key") DO UPDATE RETURNING` queries to prevent race conditions.
  - Keys are SHA-256 hashes of client identifier (IP) + action + salt. Raw IP addresses and emails are NEVER stored in the database or logs.
  - Salt handling: `RATE_LIMIT_SALT` environment variable is required in production (throws on startup if missing); in dev/test, uses a clearly named dev-only default (`dev-insecure-rate-limit-salt`).
  - Configurable limits: 10 requests / 60 seconds for branch lookup, 20 requests / 60 seconds for checks. Over-limit requests return HTTP 429 with generic message `"Too many requests. Please try again later."`.
  - Honeypot protection: If the hidden `honeypot` field contains a value, the server silently returns a safe success-looking response (`status: 200`) without querying PostgreSQL or touching sensitive records.
- **Decision 5 (Zero PII Logging):**
  - Server logger strictly outputs only event names and HTTP status codes (`{"event": event, "status": statusCode}`).
  - Automated unit tests enforce that any log line containing an email, 4-digit code, or personal name fails immediately.
- **Known Limitations:**
  - `x-forwarded-for` can be spoofed (acceptable for a local demo).
  - `rate_limits` rows are not purged yet (Phase 5).
  - Duplicate check moved behind verified OTP proof in Phase 3C-1.

## 17. Server-Side Real OTP Verification & Signed Proof Tokens (Phase 3C-1)
- **Status:** Approved & Implemented (Hardened)
- **Context:** Moving email OTP verification off the client onto the server, backed by PostgreSQL `email_verifications` and delivered via Mailpit SMTP.
- **Decision 1 (Hashed OTP Storage, Pepper & Domain Separation):**
  - Raw 6-digit numeric OTP codes (`crypto.randomInt(100000, 1000000)`) are generated on the server and hashed with HMAC-SHA256 using dedicated `OTP_CODE_PEPPER`.
  - Domain separation between secrets: `OTP_CODE_PEPPER` is used strictly for hashing codes, while `OTP_PROOF_SECRET` is used strictly for signing verification proofs. Both secrets are required in production runtime (throws on server startup if missing).
  - Raw codes are NEVER stored in the database (`code_hash` column only) and NEVER logged.
  - Constant-time comparison (`crypto.timingSafeEqual`) prevents timing attack vulnerabilities during code verification.
- **Decision 2 (Atomic Life-Cycle Controls & Single-Use Enforcement):**
  - **Atomicity:** Replaced read-then-write logic with single SQL conditional `UPDATE ... RETURNING` and atomic `INSERT ... ON CONFLICT (email)` statements so concurrent requests cannot race or bypass limits.
  - **Verify atomicity:** Single conditional UPDATE atomically increments `attempts` only while under limit and not locked/expired, and automatically sets `locked_until` upon reaching 3 failed attempts before comparing hashes. Parallel guesses are guaranteed to be serialized and counted correctly.
  - **Single Use:** On successful verification, the verification code is invalidated in the same transaction/operation (`DELETE FROM email_verifications WHERE id = ...`), ensuring a code can never be reused.
  - **Expiry & Cooldown:** 10 minutes expiry (`EXPIRY_MS = 600,000`), 60 seconds resend cooldown (`COOLDOWN_MS = 60,000`).
  - **Failed Attempts Lockout:** Maximum 3 attempts (`MAX_ATTEMPTS = 3`). On the 3rd failed attempt, locked for 15 minutes (`LOCK_DURATION_MS = 900,000`). Resend attempts inside the window cannot clear attempts or active locks.
  - **Resend Cap & 1-Hour Rolling Window:** Resends are capped at 5 (`MAX_RESENDS = 5`). Counters (`resend_count`, `attempts`, `locked_until`) reset once the previous record is older than a 1-hour window (`WINDOW_MS = 3,600,000`), preventing permanent lockouts.
- **Decision 3 (Signed Proof Token with Nonce):**
  - Proof payload contains `{ email, verifiedAt, exp, jti }` where `jti` is a 16-byte random hex nonce for future single-use consumption in the submit step.
  - Signed with HMAC-SHA256 using `OTP_PROOF_SECRET`.
  - Duplicate request check in `/api/checks` is placed behind verified proof token presentation, preventing email request status discovery by unverified callers.
- **Decision 4 (Swappable Email Sender & Configurable TLS):**
  - Abstracted behind `EmailSender` interface (`src/server/email/`).
  - Default `SmtpEmailSender` implementation communicates with local Mailpit on `SMTP_HOST:SMTP_PORT`. Direct `nodemailer` imports are strictly isolated to `src/server/email/`.
  - TLS behavior is env-driven via `SMTP_SECURE` (defaults to `false` for Mailpit) rather than hardcoded `ignoreTLS`.
  - Email content strictly contains the 6-digit code and expiration statement; room invite links are never included.
- **Known Limitations:**
  - `x-forwarded-for` can be spoofed (acceptable for local demo).
  - `rate_limits` rows and expired/unverified `email_verifications` rows are not purged yet (Phase 5 maintenance).
  - Submit endpoint (`/api/request/submit`) records and checks `jti` via UNIQUE database constraint to prevent proof token replay (implemented in ADR 18).

## 18. Request Submission Endpoint, Proof Replay Protection, & Signature Storage (Phase 3C-2)
- **Status:** Approved & Implemented
- **Context:** Requester submits verified branch access request with digital signature, legal consent confirmation, and HMAC proof token.
- **Decision 1 (Cryptographic Proof Verification & Database-Enforced Single-Use Replay Protection):**
  - Verification proof token issued by Step 2 OTP verification must be presented to `/api/request/submit`.
  - Server verifies proof token HMAC signature (`OTP_PROOF_SECRET`), ensures `Date.now() <= exp`, matches requester email, and extracts 16-byte random hex nonce `jti`.
  - Database schema enforces replay protection at the PostgreSQL level via `requests.proof_jti` UNIQUE constraint (`drizzle/0002_funny_magma.sql`). Any attempt to reuse a proof token fails immediately with HTTP 409 (`reason: 'proof_replayed'`).
- **Decision 2 (Server-Side StorageProvider & Local Disk Isolation):**
  - Abstracted behind `StorageProvider` interface (`put`, `get`, `delete`) in `src/server/storage/index.ts`.
  - Default `LocalDiskStorageProvider` stores files under `STORAGE_DIR` (default `.data/`, gitignored).
  - Keys are server-generated random UUIDs with extensions (`${crypto.randomUUID()}.${ext}`). User-controlled keys are strictly prohibited.
  - Path traversal protection: Any key containing path separators (`/`, `\`) or `..`, or resolving outside `rootDir` is immediately rejected.
- **Decision 3 (Signature Validation & Content Security):**
  - `drawn`: PNG data URL format (`data:image/png;base64,...`). Server decodes and verifies the 8-byte PNG magic header (`89 50 4E 47 0D 0A 1A 0A`) and enforces a 200 KB size ceiling. Corrupted headers, invalid base64, or non-PNG MIME types are rejected.
  - `typed`: Trimmed text between 2 and 80 characters. Control characters (`[\x00-\x1F\x7F]`) are strictly rejected.
  - Storage & Write ordering: Signature is written through `StorageProvider` first. Next, the request record and audit log are committed in a single database transaction. If the database transaction fails, the stored file is deleted (rollback cleanup).
- **Decision 4 (Server-Side Re-validation & Data Leak Prevention):**
  - Re-validates branch active status (inactive and non-existent branches both return identical generic 404 `Branch not found` to prevent branch enumeration).
  - Re-validates consent text version against the active `consent_texts` record.
  - Re-validates duplicate requests (blocks submission if a `pending_review` request exists for same branch + email).
  - Domain mismatch is calculated server-side and recorded in `requests.domain_mismatch`.
  - API response strictly returns `{ requestId: "REQ-xxxx" }`. No branch details, no user emails, and no room URLs are ever returned or displayed.
  - Audit logging records only IDs and structural event names; requester names, emails, and phone numbers are strictly omitted.
- **Known Limitations:**
  - `x-forwarded-for` can be spoofed (acceptable for local demo).
  - Rate limit counters and expired verification records are not purged yet (scheduled for Phase 5 maintenance).

## 19. Admin Authentication, Scrypt Hashing, Signed Sessions, & Zero-PII Audit Logging (Phase 4A)
- **Status:** Approved & Implemented
- **Context:** Admin coordinators require secure, authenticated access to review branch access requests, inspect signatures, approve/reject requests, and resend invites without exposing credentials, session tokens, or personal identifiable information (PII).
- **Decision 1 (AuthProvider Abstraction & Scrypt Password Security):**
  - Abstracted behind `AuthProvider` interface (`src/server/auth/index.ts`) with default `CredentialsAuthProvider`.
  - Password hashing uses Node.js built-in `crypto.scrypt` (N=16384, r=8, p=1, 16-byte random salt, 64-byte derived key). Zero third-party dependencies.
  - Stored format: `scrypt$16384$8$1$<salt_hex>$<key_hex>`.
  - Constant-time verification (`crypto.timingSafeEqual`) prevents side-channel timing attacks.
  - Account lockout protection: After 5 failed password attempts, the account is locked for 15 minutes (`locked_until`). Atomic conditional `UPDATE ... RETURNING` increments `failed_attempts` and sets `locked_until` upon hitting 5 failures. Successful authentication resets `failed_attempts` and clears `locked_until`.
  - CLI password hashing: `pnpm admin:hash` silently reads password from stdin or prompts interactively, printing only the generated hash to stdout.
- **Decision 2 (Signed Expiring Session Cookies & CSRF Protection):**
  - Session tokens contain `{ sid, adminId, email, role, exp }` signed with HMAC-SHA256 using `ADMIN_SESSION_SECRET`.
  - Token validity is 8 hours (`SESSION_MAX_AGE_SECONDS = 28,800`).
  - Cookie security attributes: `admin_session`, `HttpOnly`, `SameSite=Strict`, `Path=/`, and `Secure` enabled in production (`NODE_ENV=production`).
  - CSRF origin verification: All state-mutating requests (`POST`) verify that the `Origin` or `Referer` matches the server host/origin, rejecting mismatches with HTTP 403 Forbidden.
  - Route protection helper: `requireAdminSession(request)` inspects cookie and validates session signature, returning HTTP 401 Unauthorized upon failure.
- **Decision 3 (Zero PII in Logs):**
  - Admin login, logout, and access attempts emit structural event names and HTTP status codes only via `logEvent(name, status)`.
  - Admin emails, passwords, requester names, requester emails, phone numbers, and raw IP addresses are NEVER logged.
- **Known Limitations:**
  - Stateless sessions: logout only clears the cookie client-side; a deactivated admin remains cryptographically valid until token expiration (max 8 hours). Instant server-side revocation requires rotating `ADMIN_SESSION_SECRET` (server-side session store planned for Phase 5).
  - The per-email login rate limit can be triggered by external actors to temporarily throttle a real admin's login attempts.
  - Scrypt parameters are fixed to `N=16384, r=8, p=1` with 16-byte random salt and 64-byte derived key length.

## 20. Admin Request Review State Machine, Idempotent Concurrency, & Invite Delivery (Phase 4A)
- **Status:** Approved & Implemented
- **Context:** Admin reviewers inspect pending dealer access requests, view submitted signatures, and trigger branch OpenChat room invitations.
- **Decision 1 (Review State Machine & Atomic Transitions):**
  - Allowed status transitions:
    - `pending_review` -> `approved` -> `invite_sent` (upon successful email delivery)
    - `pending_review` -> `rejected` (requires atomic transition, optional rejection reason stored internally in DB)
    - `approved` / `invite_sent` -> `resend-invite` (triggers re-delivery of invite email without resetting approvals)
  - Concurrency & Idempotency:
    - Atomic conditional UPDATE `WHERE id = $id AND status = 'pending_review'` guarantees only one reviewer can approve or reject in concurrent races.
    - Subsequent approval attempts return HTTP 409 Conflict.
- **Decision 2 (Signature Delivery with Security Headers):**
  - `GET /api/admin/requests/[id]/signature`:
    - For `drawn` signatures: streams PNG binary data with `Content-Type: image/png` and strict security headers (`X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition: inline`).
    - For `typed` signatures: returns JSON `{ "kind": "typed", "text": "<string>" }` with `Content-Type: application/json` and `Cache-Control: private, no-store`. Never returns raw `text/plain` bytes.
- **Decision 3 (Room URL Resolution & Private Invite Delivery):**
  - Room URLs are resolved server-side from `branches -> dealer_regions -> rooms` mapping.
  - Room invite links are generated via `InviteLinkBuilder` abstraction (`DirectInviteLinkBuilder` default).
  - OpenChat room links are delivered EXCLUSIVELY via email to the requester (`EmailSender.sendInviteEmail`).
  - Strict leakage prevention: OpenChat room URLs NEVER appear in any public API response, public page, or rejection email.
  - Rejection emails (`EmailSender.sendRejectionEmail`) are completely neutral: notify the requester that the request could not be approved, without disclosing internal review notes or OpenChat room URLs.
- **Decision 4 (Error Resilience & Two-Phase Approval Delivery):**
  - Approval is two-phase: `pending_review` -> `approved`, then the invite email is sent, then `approved` -> `invite_sent`.
  - If delivery fails, the request stays `approved` and the API returns HTTP 502; the reviewer retries via `POST /api/admin/requests/[id]/resend-invite`.
- **Decision 5 (Admin API Response Formats & URL Privacy):**
  - `GET /api/admin/requests`:
    - Returns `{ requests, pagination, counts }`.
    - `counts: { all, pending_review, approved, invite_sent, rejected }` computed over all requests for status tab badges and summary chips.
  - `GET /api/admin/requests/[id]`:
    - Returns request record with `room: { id, name } | null`, `defaultRoom: { id, name } | null` (resolved from `room_to_dealer_region`), `dealerDomains: string[]`, and `auditTrail`.
    - Room URLs and invite links NEVER appear anywhere in list or detail responses (only room ID and room name are exposed).
- **Known Limitations:**
  - Admin UI (Phase 4B: login, list, detail) is implemented; dialogs/toasts are hand-rolled and the session is stateless (see ADR 19).

## 21. Consent notice and PDPA alignment
- **Decision:** One source of truth, `src/lib/consent.ts` (`CONSENT_VERSION = 'v1'`, structured sections for rendering, `CONSENT_TEXT` for storage). Step 3 renders the full notice in a keyboard-scrollable region; `seed.ts` stores the same text in `consent_texts` and closes older versions. Submissions record the version and time of consent.
- **Not legal advice:** The text is a fictional demo (company, contact address and retention periods are invented). A real deployment needs review by qualified counsel and a Thai-language version (the UI is English-only per ADR 15).
- **Retention is policy, not behaviour:** The retention periods in the notice (rejected requests 90 days, approved requests access + 12 months) are policy statements. Automated deletion of request records is out of scope for the demo; `pnpm db:purge` only removes expired OTP rows and rate-limit counters older than 1 day, and it must be run manually.
- **Verified against the code:** stored per request are first/last name, email, branch, signature (file), consent version and time, a hashed IP and the user-agent string (truncated to 500 characters). The invite link is only sent by email; nothing the requester enters is sent to LINE.
- **Notice gap (resolved):** the internal rejection reason, reviewing admin and status-change log are now itemised in section 2. v1 was never published, so it was edited in place; `seed.ts` upserts the v1 row content on every run. The "domain mismatch" flag is derived from the email domain and not stored separately.
