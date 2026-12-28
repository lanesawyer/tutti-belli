# Tutti Belli

A web app for running musical ensembles: members and voice parts, seasons, rehearsals and performances, attendance, repertoire, and announcements. Built with Astro, Drizzle (libSQL/Turso), and Bulma via [`astro-bulma`](https://github.com/lanesawyer/astro-bulma). Live at [tuttibelli.org](https://tuttibelli.org).

## Features

- **Roles**: site admins manage all ensembles and users; ensemble admins run their ensemble; members join with an invite code, agree to the code of conduct, and wait for an admin to approve them.
- **Members and voice parts**: per-ensemble voice parts, member profiles with avatars and part assignments, and arbitrary groups (e.g. "Section Leaders").
- **Seasons**: group events, repertoire, tasks, and membership by season.
- **Events**: rehearsals, performances, sectionals, and socials, with RSVPs and a running program of songs, breaks, and other items.
- **Attendance**: members check in from the event page or by scanning a per-event QR code within the check-in window; admins can mark attendance by hand. Per-member attendance stats, exportable as CSV along with the member list.
- **Data export**: admins can download everything in their ensemble as a zip of CSV spreadsheets and all uploaded sheet music and recordings, from the Edit Ensemble page.
- **Repertoire**: songs with composer, arranger, runtime, and voice parts, plus sheet music (PDF), recordings (MP3), and links. Files live in S3-compatible storage and are served only to ensemble members.
- **Arrangements**: members submit a score, recordings and a track for each part, a review group leaves feedback on each version and approves or declines it, everyone involved is emailed along the way, and approving it adds it to the song library.
- **Equipment**: a list for admins of what the ensemble uses in rehearsals and performances, with how many there are, where they are kept and what needs repair.
- **Auditions**: admins post solos and parts to try out for, members sign up, and results are posted when the audition is closed.
- **Announcements**, optionally posted to Discord; **tasks** with per-member completion; a site-wide **banner** for admins.
- **Accounts**: sign-up with email verification, password reset, and email changes confirmed by password and email.
- Light and dark mode, mobile-friendly.

## Getting Started

### Prerequisites

Node.js 24.15.0 and pnpm 11.15.1. Both are pinned in `mise.toml`, so `mise install` sets them up ([mise](https://mise.jdx.dev)). CI and the Docker image install from the same file.

### Setup

```bash
git clone https://github.com/lanesawyer/tutti-belli.git
cd tutti-belli
pnpm install
cp .env.example .env
pnpm dev
```

The app runs at `http://localhost:4321/`. `pnpm dev` creates, migrates, and seeds a local SQLite database at `.astro/content.db`, so development doesn't need the remote database. Delete that file to reset and reseed.

### Seed Data

| Account        | Email                | Password    |
| -------------- | -------------------- | ----------- |
| Site admin     | admin@example.com    | admin123    |
| Ensemble admin | ensadmin@example.com | ensadmin123 |
| Regular user   | test@example.com     | test123     |

The seed also creates a "Chamber Orchestra" ensemble (invite code `TEST1234`) with voice parts, a "Spring 2026" season, groups, sample events, and repertoire. It only runs against the local development database.

### Environment Variables

See `.env.example`.

| Variable                                                                                         | Purpose                                                                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `ASTRO_DB_REMOTE_URL`, `ASTRO_DB_APP_TOKEN`                                                      | Turso database URL and token (names kept from the Astro DB era)                |
| `DATABASE_URL`                                                                                   | Local libSQL URL that overrides Turso; `pnpm dev` and the tests set it for you |
| `JWT_SECRET`                                                                                     | Signs session tokens                                                           |
| `SITE_URL`                                                                                       | Base URL for links in emails and QR codes; optional in development             |
| `EMAIL_API_KEY`, `EMAIL_FROM`                                                                    | Resend, for verification and password-reset email                              |
| `EMAIL_DISABLED`                                                                                 | Set to log emails instead of sending them                                      |
| `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Tigris object storage (Fly.io) for song files                                  |
| `STORAGE_DISABLED`                                                                               | Set to skip real uploads and deletes                                           |
| `DISCORD_DISABLED`                                                                               | Set to skip Discord posts                                                      |

`pnpm dev` runs with whatever is set. The production image checks at start and exits if `JWT_SECRET`, the database, email or storage variables are missing, unless that service is disabled.

## Development

```bash
pnpm dev           # Dev server with a local, seeded SQLite database
pnpm dev:remote    # Dev server against the remote Turso database (reads .env)
pnpm build         # Production build
pnpm preview       # Preview the production build
pnpm check         # Type checking (astro check)
pnpm lint          # Oxlint
pnpm fmt           # Format everything with oxfmt
pnpm test          # Unit and integration tests (Vitest)
pnpm test:e2e      # End-to-end tests (Playwright, against the dev server)
pnpm db:generate   # Generate a migration from db/schema.ts changes
pnpm db:migrate    # Apply migrations to the remote database
```

- **Architecture and conventions**: [CLAUDE.md](CLAUDE.md) covers the code layout, Astro Actions, the `astro-bulma` component rules, client-side scripts with `ClientRouter`, authentication, migrations, and import aliases.
- **Database schema**: [`db/schema.ts`](db/schema.ts), with migrations in `drizzle/`.
- **Testing**: [docs/testing.md](docs/testing.md).

## Technology Stack

- [Astro](https://astro.build/) 7, server-rendered with the Node adapter
- [Drizzle ORM](https://orm.drizzle.team/) on [libSQL](https://github.com/tursodatabase/libsql) / [Turso](https://turso.tech/)
- [Bulma](https://bulma.io/) 1.0 through [`astro-bulma`](https://github.com/lanesawyer/astro-bulma) components, with [Font Awesome](https://fontawesome.com/) 6 icons
- JWT sessions in an HTTP-only cookie; passwords hashed with bcrypt
- [Resend](https://resend.com/) for email, Tigris (Fly.io) for file storage
- Vitest and Playwright for tests, Oxlint and oxfmt for linting and formatting
- Deployed on [Fly.io](https://fly.io/) with Docker, with a preview app per pull request

## Self-Hosting

See [docs/self-hosting.md](docs/self-hosting.md) for the external services (Turso, Resend, Tigris), environment variables, Docker, Fly.io deployment, and first-login setup, and [docs/backup-restore.md](docs/backup-restore.md) for backups.

## License

AGPL v3. See [LICENSE](LICENSE).

## Contributing

Contributions are welcome! Please read the [Contributing Guide](CONTRIBUTING.md) to learn how to get set up, what to work on, and how to submit a pull request. By participating in this project, you agree to abide by the [Code of Conduct](CODE_OF_CONDUCT.md).
