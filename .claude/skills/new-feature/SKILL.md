---
name: new-feature
description: Scaffolds a full-stack feature for tutti-belli — lib functions, actions, and an optional page — following the project's established patterns
user-invocable: true
---

You are scaffolding a new feature in the tutti-belli Astro 7 SSR app. Follow these steps exactly.

## Step 1 — Clarify the feature

If `$ARGUMENTS` is provided, treat it as the feature name/description and proceed.
Otherwise, ask the user: "What feature are you building? Give a short name (e.g. `announcements`, `song-requests`) and describe what it does."

From the feature name, derive:

- **`<name>`** — a lowercase, hyphen-separated identifier (e.g. `song-requests`)
- **`<camelName>`** — camelCase version (e.g. `songRequests`)
- **`<PascalName>`** — PascalCase version (e.g. `SongRequests`)

## Step 2 — Ask what to scaffold

Ask the user which pieces they want created:

1. `src/lib/<name>.ts` — DB query / business logic functions
2. `src/actions/<name>.ts` — Astro Actions (form handlers)
3. A page stub (ask for the path, e.g. `src/pages/ensembles/[id]/<name>.astro`)

Default is all three. Let them opt out of any piece.

Also ask: **What permission level does this feature require?**

- `member` — any active ensemble member
- `admin` — ensemble admin only
- `site-admin` — site-wide admin (`user.role === 'admin'`)

## Step 3 — Scaffold `src/lib/<name>.ts`

Create the file. Use this structure as a template:

```ts
import { db, eq, <TableNames> } from '@db';

// TODO: add query functions for <name>

export async function get<PascalName>s(ensembleId: string) {
  return await db
    .select()
    .from(<Table>)
    .where(eq(<Table>.ensembleId, ensembleId));
}

export async function create<PascalName>(/* params */) {
  await db.insert(<Table>).values({
    id: crypto.randomUUID(),
    // fields...
  });
}
```

Rules:

- Import the client, tables and query operators from `@db` — never import `@db` in page frontmatter
- Use `crypto.randomUUID()` for all primary keys
- Export all functions individually (no default export)
- A new table goes in `db/schema.ts` with a migration from `pnpm db:generate`; if it belongs to an ensemble, add a kind for it in `src/lib/ownership.ts`

## Step 4 — Scaffold `src/actions/<name>.ts`

Create the file. Use this structure as a template:

```ts
import { defineAction } from 'astro:actions';
import { z } from 'astro/zod';
import { assertEnsembleAdmin, assertInEnsemble, requireUser } from './utils';
import { create<PascalName>, update<PascalName>, delete<PascalName> } from '@lib/<name>';

export const <camelName> = {
  create: defineAction({
    accept: 'form',
    input: z.object({
      ensembleId: z.string(),
      // feature-specific fields...
    }),
    handler: async (input, context) => {
      const user = requireUser(context);
      // permission check:
      await assertEnsembleAdmin(input.ensembleId, user);  // if admin
      // or: await assertEnsembleMember(input.ensembleId, user);  // if member
      // every other record ID in the form:
      // await assertInEnsemble('<kind>', input.<recordId>, input.ensembleId);
      await create<PascalName>(/* args */);
    },
  }),

  // add update/delete actions as appropriate
};
```

Rules:

- Always start with `requireUser(context)`, which throws `UNAUTHORIZED` for signed-out visitors
- Use `assertEnsembleAdmin` from `./utils` for ensemble admin checks
- After the permission check, call `assertInEnsemble(kind, id, ensembleId)` for every record ID in the input and `assertUserInEnsemble` for any target user — they are as attacker-controlled as `ensembleId`
- Use `ActionError` (from `astro:actions`) for all error cases — never return error objects
- Keep handlers thin — delegate all logic to `@lib/<name>` functions
- Use `accept: 'form'` for all actions (HTML form POSTs)

Then **add the export to `src/actions/index.ts`**:

- Import: `import { <camelName> } from './<name>';`
- Add `<camelName>` to the `server` export object

## Step 5 — Scaffold the page (if requested)

Create the `.astro` file at the requested path. Use this structure:

```astro
---
import { actions } from 'astro:actions';
import EnsemblePageLayout from '@layouts/EnsemblePageLayout.astro';
import { actionMessage, rejectedForm } from '@lib/action-result';
import { loadEnsemblePage } from '@lib/ensemble';
// import any needed lib functions from @lib/<name>

// Pass { adminOnly: true } if only ensemble admins may see the page.
const page = await loadEnsemblePage(Astro);
if (page.response) return page.response;
const { user, ensemble, canonicalId, isAdmin } = page;

const rejected = await rejectedForm(Astro, { createForm: actions.<camelName>.create });
const { message, messageType } = actionMessage(
  Astro,
  [[actions.<camelName>.create, '<PascalName> created.']],
  rejected,
);

// const items = await get<PascalName>s(ensemble.id);
---

<EnsemblePageLayout {page} pageTitle="<PascalName>" {message} {messageType}>
  <!-- TODO: page content -->
</EnsemblePageLayout>
```

Rules:

- **Never import `@db` in page frontmatter** — all DB access goes through `@lib/*` functions
- Every page under `ensembles/[id]/` starts with `loadEnsemblePage(Astro)` and uses `@layouts/EnsemblePageLayout.astro`. Use `@layouts/SingleColumnLayout.astro` for narrow forms elsewhere
- Use `astro-bulma` components (`import { Box, Button, ... } from 'astro-bulma'`) — never raw Bulma HTML. CLAUDE.md has the full list. Key components:
  - `Box` instead of `<div class="box">`
  - `Button` instead of `<button>` or `<a class="button">`
  - `Icon` instead of `<i class="fas ...">`
  - `TextInput` instead of `<input class="input">`
  - `Select` instead of `<div class="select"><select>`
  - `Table`, `Modal`, `Notification`, `Tag` as needed
- `@components/*` holds app-specific components built on those (`MemberCard.astro`, `DashboardSection.astro`)
- Say when an action worked with `actionMessage`, and give a rejected form back with `rejectedForm` (see "Request Handling Pattern" in CLAUDE.md)
- All client-side `<script>` DOM manipulation must be inside `document.addEventListener('astro:page-load', () => { ... })`

## Step 6 — Write and run tests

Invoke the `/test-feature <name>` skill to write integration and e2e tests for the scaffolded feature and run them.

## Step 7 — Summary

After all files are created and tests pass, output:

- A bullet list of files created/modified
- Any TODO items left for the user to fill in (field names, table names, etc.)
- A reminder to run `pnpm check` to catch TypeScript errors
