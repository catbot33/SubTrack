# SubTrack Dependencies

Last reviewed: 2026-12-10 (Phase 2). Installed versions are from `node_modules`. Sizes are on disk, not in the client bundle.
No direct dependency is deprecated (checked each with `npm view <pkg>@<version> deprecated`). Knip found no unused packages.

## Runtime (`dependencies`) — 18

| Package | Version | Used by | Notes |
|---|---|---|---|
| `next` | 16.3.3 | Frontend framework | `npm audit` lists 16.0.0–16.4.4 as vulnerable (from before Phase 1). Upgrading is out of scope for Phase 2. |
| `react`, `react-dom` | 19.2.8 | Frontend | `react-dom` has no import because Next uses it internally |
| `express` | 4.22.2 | `server.ts` | `npm audit` flags its `body-parser`, `qs` and `proxy-addr` (from before Phase 1) |
| `cookie-parser` | 1.4.7 | `server.ts` | |
| `cors` | 2.8.6 | `server.ts` | Used, but set to allow any origin. Review in Phase 3 security. |
| `dotenv` | 16.6.1 | `server.ts`, `Authentication-JWT.ts`, `db.ts` | Loaded 3 times (P2-R11) |
| `passport`, `passport-google-oauth20` | 0.7.0 / 2.0.0 | Google sign-in | |
| `jsonwebtoken` | 9.0.3 | Sessions | |
| `@prisma/client`, `@prisma/adapter-pg`, `pg` | 5.22.0 / 5.22.0 / 8.23.0 | Database | |
| `googleapis` | 144.0.0 | `gmail-service.ts` | **Heavy (115 MB).** Only Gmail is used, and `@googleapis/gmail` would cover it. Not replaced, because it works and it's server-only. |
| `mammoth` | 1.12.2 | `.docx` attachments | |
| `pdf-parse` | 1.1.1 | PDF attachments | 34 MB, mostly sample PDFs shipped in the package. Old, last released in 2019, but not deprecated. Imported through an internal path to avoid a known bug. |
| `@solar-icons/react` | 2.1.0 | 8 files | Main icon set. 96 MB on disk. The client build only includes the icons used. |
| `react-icons` | 5.7.0 | `reminder-panels.tsx` (`FaWhatsapp` only) | **Overlaps** `@solar-icons/react`. Kept, because Solar has no WhatsApp brand icon and swapping it would change how the page looks. |

## Development (`devDependencies`) — 13

| Package | Version | Notes |
|---|---|---|
| `typescript` | 5.9.3 | `typecheck` script and `next build` |
| `prisma` | 5.22.0 | `db:*` scripts and client generation |
| `@types/node` | 20.19.43 | The runtime is Node 24. The mismatch is noted, but upgrading counts as a package upgrade and is out of scope. |
| `@types/express`, `@types/cookie-parser`, `@types/cors`, `@types/jsonwebtoken`, `@types/pdf-parse` | — | Type-checking only |
| `@types/passport`, `@types/passport-google-oauth20`, `@types/pg`, `@types/react`, `@types/react-dom` | — | Type-checking only. Moved from `dependencies` in Phase 2, Batch 2. |

## History

| Phase | Change | Commit |
|---|---|---|
| 1 | Removed `express-session`, `@types/express-session`, `ts-node`, and the duplicate `@prisma/client` dev entry | `2784ab2` |
| 2 | Moved 5 `@types/*` packages from `dependencies` to `devDependencies`. Versions unchanged. | `chore(deps): phase 2 batch 2` |
