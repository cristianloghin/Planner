# DEV — the technical picture

Everything you need to change this codebase safely, in one place. Written to be
read cold. If something here disagrees with the code, the code is right and this
is a bug — fix it.

- The layer pattern lives in [`ARCHITECTURE.md`](./ARCHITECTURE.md), with open
  questions in [`PATTERN_NOTES.md`](./PATTERN_NOTES.md).
- How to run and deploy lives in the [README](../README.md).
- Superseded docs are in [`archive/`](./archive/README.md) and are **not** current.

---

## 1. What the app is

A PWA for a household to plan a shared week. Sign-in is required. Everything is
scoped to an **account**, which is the sharing boundary — people, events and
preferences all belong to one, and RLS enforces it.

An **event is a pattern, not a diary entry.** `event_series` holds the rule; the
days it produces are computed, never stored. The only rows about a specific day
are sparse *overrides* in `event_occurrence`, written when a day differs from its
series.

A **note is one document, sealed.** `note.body` is the editor library's own
format (`@mikrostack/notes`), stored whole and read whole; the app sees rows
only by parsing it through the library. A note stands on its own in the
Library, or belongs to one series — an event or a template. That is stage 1 of
[`NOTE_MODEL.md`](./NOTE_MODEL.md); per-day divergence and ticks are stage 2
and not built.

Five tabs, every one a route: Day, Week, Month, the Library (templates and
notes) and Settings; `/` redirects to today's `/day`. The event, template and
note editors are full-page routes of their own, so the back button closes them
and a reload keeps them open. The occurrence sheet is the one panel that is
not a route.

---

## 2. The schema

Eleven tables. No enum-as-table lookups; the only check constraint in `public` is
`template_or_scheduled`, which is a structural invariant.

| Table | Holds |
|---|---|
| `account` | the sharing boundary |
| `account_member` | who is in it |
| `app_user` | mirrors `auth.users`; id only |
| `person` | a calendar lane: `name`, `color_key`, `sort_order`. **No kind of person.** |
| `event_series` | the pattern — and templates, told apart by `is_template` |
| `event_occurrence` | sparse per-day overrides |
| `note` | a document: standalone when `owner_series_id` is null, else a series' one |
| `reminder` | per user, per series, an offset in seconds |
| `notification_log` | what the sender already sent (dedup) |
| `push_subscription` | one row per browser |
| `user_preference` | a `prefs` jsonb bag per user per account |

```
event_series   id, account_id, title, all_day, dtstart, duration, rrule,
               attendees uuid[], is_template, color_key, metadata, created_by, …

event_occurrence  series_id, occurrence_start,          -- identity: the ORIGINAL slot
                  rescheduled_to, rescheduled_duration, -- moved
                  cancelled,                            -- removed
                  attendees uuid[],                     -- null = as the series
                  metadata

note           id, account_id, owner_series_id, title, author_id,
               body jsonb,                            -- the editor's document, opaque
               metadata, …
```

Functions: `create_account`, `handle_new_user`, `is_account_member`,
`can_access_series`, `search_events`, `split_series`,
`schedule_reminder_sender`, `unschedule_reminder_sender`.

Realtime publishes `event_series`, `event_occurrence`, `person`, `reminder`,
`note`.

---

## 3. Decisions worth knowing

**Tenancy is `account`.** Every table reaches it directly or through
`can_access_series`. RLS is membership-based and uniform; there is no per-row
sharing yet (see §8).

**Occurrence identity is the original slot.** A per-day row is keyed by the day
the *rule* produces, not by where the occurrence ended up. Moving an occurrence
sets `rescheduled_to`; the row stays filed under its origin. This is what lets a
moved day keep its identity, and it is why the next rule exists.

**Occurrence rows are matched by day range, never by exact timestamp.** The
stored `occurrence_start` carries the time-of-day the series had *when the row
was written*, so a later time edit leaves it behind. An exact match silently
misses every row written before that edit. Match with `dayRange`, insert with
`occurrenceTs` — both in `src/client/mappers.ts`, and do not swap them.

Two rows can therefore land on the same day. `toCompletions` layers them rather
than letting the last win.

**"All events" edits a series in place.** It rewrites the row, cadence and end
included. A per-day row for a day the rule no longer produces is *inert* —
never matched, never rendered — but it is not deleted, so if the rule later
produces that day again the old row applies. Cancel Tuesday, switch
weekly→daily, and that Tuesday is still cancelled. This is the accepted price
of editing in place: an occurrence *is* "the one on this day".

**Per-day rows survive a series edit on purpose.** That is what every
mainstream calendar does (RFC 5545 exceptions are keyed by `RECURRENCE-ID`
and untouched by an edit to the master), and silently discarding a cancel
made weeks ago would be worse than the odd stale Tuesday. Two things make
the rows visible instead. A day that differs from its series is **marked**:
`occurrencesOnDate` sets `DayOccurrence.differs` (`timing` / `people` /
`both`, from `divergence`) and every box that draws an occurrence
(`EventBlock`, `AllDayChip`, `OccurrenceRow`) puts a `ChangedMark` in its
corner. And the occurrence sheet offers **"Reset all"** on a series with
changed days: `changedDays` counts the recorded days the rule still produces
(read by `useSeriesOccurrences`, a window cut by series rather than by month,
filed under `occurrencesPrefix` so the usual patches and invalidations keep it
right), and the `resetSeries` write *deletes* every `event_occurrence` row of
the series — inert ones included, which is how a zombie Tuesday finally goes.

**"This and following" is a cap, or a cap plus a copy.** The two halves of a
series cut at a day are worked out in the app, in
`services/recurrence/split.ts`: the old half is the same rule with `UNTIL` =
the day before (a `COUNT` is dropped, the cap says the same thing), the new
half is the same rule anchored on the cut day with whatever is left of the
count. *Deleting* from a day on is the cap alone — `endEvent` →
`setSeriesRecurrence`, an update of `rrule` and nothing else. *Editing* from a
day on is `splitEvent` → `splitSeries` → the `split_series` RPC (0024), one
transaction that inserts the new series from values the app worked out, copies
**every user's** reminders onto it (the only step the app cannot do itself —
RLS shows it only its own), hands the old series' `event_occurrence` rows from
the cut day on to the new one (matched by `>=` local midnight, so a row
written at an older time of day moves too), and caps the old rule. The app
then runs its usual reminder sync so the caller's copies match the form. The
new id is minted by the app and passed in, which is what makes the write
replayable: a repeat finds its series already there and only re-asserts the
cap. The function is deliberately small — the 0003 one copied eight tables —
and the recurrence maths never enters SQL. Neither sheet offers the choice on
the series' first day, where it would be "all events" with a dead row left
behind, and the editor route accepts a narrow scope only for a day the rule
actually produces (`startsOn`), since the URL can be typed.

**The database does no recurrence math.** The rrule string is the whole story,
including how the series ends: `UNTIL` for a date, `COUNT` for a number of
times, neither for infinite. Both are RFC-5545 and the `rrule` package
round-trips them. (An older rule "never store a `COUNT`" existed because copying
a rule on a split would restart the count. The split now computes the remaining
count for the new half — `recurrenceFrom` — so a counted series survives a cut.)

**Recurrence is hand-rolled, deliberately.** `src/services/recurrence/expand.ts`
computes `startsOn` arithmetically rather than asking `rrule` to expand. This was
tried the other way and reverted: `rrule` has no O(1) membership test — every
query walks from `dtstart` — and `startsOn` is called per event per rendered day.
Measured on a 42-cell month grid with 40 events, the library costs ~6300 ms per
20 renders against ~2 ms. Using it needs a window-shaped API and a cache; the
arithmetic is a cheaper interface to the same maths. See the revert message on
`445d8a9` before trying again.

**The sender is a second implementation of that maths**, in UTC, in
`supabase/functions/send-reminders/logic.ts`. `reminderSenderLogic.test.ts`
cross-validates the two across ~120 days and every rule shape. **If you change
one, change both** — that test is the only thing standing between a partner and
a push about an occurrence the calendar does not show.

**Attendees are `uuid[]` columns, not a junction table.** The series holds the
roster; an occurrence's column overrides it, `null` meaning "as the series".
Same shape both sides, so reading through is `occurrence.attendees ??
series.attendees`. No SQL joins them; the app filters in memory.

> ⚠️ **There is no foreign key.** `event_person` had `ON DELETE CASCADE`, so
> removing a person removed them from every event for free. An array does not.
> This is only safe because **there is no delete-person path** — `client/people.ts`
> has fetch, rename and recolour, and Settings has no delete UI. If you add one,
> you own cleaning both columns. The read side degrades to a visible `?` rather
> than throwing.

**`metadata jsonb` on `event_series`, `event_occurrence` and `note`** is a
pressure valve for structured extras. Nothing reads or writes it. That is safe
by construction: `saveSeries` upserts a named column list, `writeOccurrenceRow`
does a partial update and `saveNote` names its fields, so app writes leave the
bag alone (verified by hand). The split copies it along with the row.

**Templates are `event_series` rows with `is_template = true`** and no date. One
table, one module — `client/series.ts` treats events and templates as the same
thing. A template has nobody on it (`attendees` is empty — who is on an event is
chosen when it is made) and always has a `color_key`, which the event made from
it takes as its own.

**A note is one JSON column, and the app is blind to it.** `note.body` is the
`@mikrostack/notes` document. Nothing in the app names a key inside it: the
client reads and writes the column whole, `services/notes/session.ts` turns
each edit into a patch through the library and merges the patches back, and
the only view of the content is the library's parsed rows (`NoteView`,
`isBlankBody`). The library can change its format and the app carries it
through untouched (NOTE_MODEL Decision 13). `client/notes.ts` is the one place
`NoteBody` is tied to the library's type.

**A note is standalone or a series' — never both, never moved.**
`owner_series_id` is null for a Library note and set for an event's or
template's, and a partial unique index allows one note per series. The owner
and `author_id` are stamped at creation and never updated: `saveNote` upserts
the whole row only for a new note and otherwise updates `title`, `body` and
`updated_at`, so saving a partner's note does not make it yours (Decision 7).

**Deletes differ by ownership.** A standalone note drops a removed row
(`deletes: 'drop'`); a series note keeps it as a tombstone (`'tombstone'`),
because stage 2's per-day patches may still address it (Decision 6). Each
editor passes the mode for what it edits.

**A note is saved on Save, whole.** Edits accumulate as patches on the device;
Save writes the complete document and closes the page, and leaving with
unsaved edits asks first, like every other editor here (Decision 15). The last
save wins. A new
note's id is minted by the app before the first write, so the write replays
cleanly and an editor opened offline can keep naming it.

**Leaving an editor with changes asks first.** Each editor tells the router
whether it holds changes and how to save them (`useDirty`), and the router
shows `components/UnsavedDialog` whichever way the user leaves: the back arrow,
the browser's back button, a gesture. Reloading or closing the page gets the
browser's own warning instead. An editor's own Save calls `markSaved()` before
it closes, so saving never asks.

**A forgotten password is replaced through an emailed link.** The link signs
the person in wherever it opens and `components/NewPassword` asks for the new
password before the app does anything else. The auth client must stay on its
default (implicit) flow for this: the PKCE flow needs the browser that asked,
and on an iPhone a link never opens in the app on the Home Screen. Two settings
of the hosted project, neither of them in this repo, decide whether it works:

- *Authentication → URL Configuration → Redirect URLs* must list the app's
  address, `/Planner/` included. Otherwise the link leads to the Site URL.
- Supabase's built-in mailer only writes to members of the organisation that
  owns the project, and only a few times an hour. Everyone else is refused
  with "Email address not authorized" until a custom SMTP server is set up.

**A series' note follows the series.** `split_series` (0026) copies the note
onto the new half under an id the app minted and passed in, so the edits made
in the same form are written to the copy afterwards, second in the ordered
queue. Picking a template in the event editor seeds the note editor from the
template's note and Save writes a note of the event's own; "Save as template"
copies the other way (Decision 14). Nothing shares a note between two series.
On an event or template a note is optional: "Add a note" adds one, the bin
removes it, and a note added and left blank writes nothing.

**The occurrence sheet shows a series' note read-only.** Ticks are drawn as
stored and cannot be changed there. Ticking on one day is stage 2.

---

## 4. How data moves

Four layers, described properly in [`ARCHITECTURE.md`](./ARCHITECTURE.md):

```
client/    every Supabase call. No React.
domains/   queries, mutations, transformers, patches, selectors — per domain.
services/  engines and stores: recurrence, notifications, realtime, session, …
assets/    generic UI, hooks, date/colour utilities.
components/ screens.
```

**A read** is a TanStack Query hook in `domains/*/queries.ts` calling a
`client/` function, shaped by a transformer.

**A write** goes through a domain's mutation as a *change object* — `{ kind:
'cancel', series, date }` — never a raw call. Each write registers defaults at
start-up (`registerDomainDefaults`), which is what lets a write paused offline be
replayed after a restart. **A domain that does not register has its offline
writes dropped silently.**

**Optimistic updates** are pure functions in `patches.ts`, applied in `onMutate`
and rolled back in `onError`. Per-day state is windowed by month with overlapping
margins, so one day can sit in several cached months — patches apply to all of
them.

**Realtime** invalidation is one table → query keys, in `domains/index.ts`
(`queryKeysForTable`). A table nothing caches returns `[]`.

> ⚠️ **Bump `CACHE_BUSTER` in `src/queryClient.ts` whenever mutation keys
> change.** The query cache is persisted to localStorage; a write paused offline
> under a key that no longer exists is otherwise dropped without a word.

---

## 5. Gotchas

- **PostgREST embeds need FK hints** (`table!fk_col`) when more than one path
  exists, or you get `PGRST201`. Only `reminder` is embedded now, so the hint is
  merely explicit — keep it.
- **Reminder deletes are scoped to `user_id`.** Reminders are personal; one
  partner's edit must not remove the other's.
- **Sparse rows must stay sparse.** A row carrying nothing the app shows is left
  out of `toCompletions` entirely, so an empty row reads as "nothing happened
  here". Note that nothing garbage-collects empty rows any more — the code that
  did went with occurrence status, and `clearOccurrenceOverride` already left
  them behind, so the app never relied on it. The one write that removes rows
  is `resetSeriesOccurrences`, and it removes all of a series' at once.
- **`effectiveOccurrence`'s early return must test every override field.** It
  short-circuits when a day carries nothing. A day overriding only its *people*
  has no timing, so a guard that checks timing alone hands back the series and
  the override is written and then silently ignored. There is a test for exactly
  this; it is mutation-checked.
- **Switching backends leaves stale data on screen.** The query cache lives in
  localStorage and the offline snapshot is keyed by account id, so the same
  origin pointed at a different database renders the previous account's data
  until the first fetch lands. It looks like data loss and is not. Clear site
  data when you switch.
- **The `@mikrostack/*` packages are kept out of Vite's pre-bundle**
  (`optimizeDeps.exclude` in `vite.config.ts`). They change often, and the
  pre-bundle can go on serving an old copy after an upgrade, which looks
  exactly like the new version not working. The one exception is the router's
  `@mikrostack/chbus`, pre-bundled on the router's behalf because its `import`
  entry is CommonJS and only the pre-bundle's interop makes that loadable. If
  a package upgrade "does nothing" in dev, check this list first.
- **Never read inside `note.body`.** Parse it with the library (`parseDoc`)
  or leave it alone. A key named in app code is a coupling the library's next
  release can break silently.
- **`deletes` is `'drop'` for a standalone note and `'tombstone'` for a
  series note.** Swapped, a standalone note accumulates debris and a series
  note loses rows that per-day state may still address.

---

## 6. Tests

`npm test` — 244 tests, no backend needed. It covers the pure logic that is
easiest to get quietly wrong:

- recurrence expansion (`services/recurrence/`)
- the RRULE round-trip (`client/rrule.ts`)
- date maths (`assets/utils/dates.ts`)
- DB↔app conversions (`client/mappers.ts`)
- each domain's transformers, selectors and optimistic patches
- the session and realtime stores
- the notes domain's selectors and patches, and the editing session
  (`services/notes/session.test.ts`: unsaved patches replayed over a newer
  copy, drop vs tombstone, what counts as blank)
- **the sender-vs-client cross-validation** — the one to watch

**What it does not cover: any round trip to the database.** That needs a
click-test against the local stack. When you touch `client/`, assume nothing is
verified until you have run it.

Useful habit: when a test is meant to catch a specific bug, **break the code and
confirm the test fails.** Several tests in this repo were verified that way, and
one mutation turned out to be equivalent (an `UNTIL` at midnight vs end-of-day —
occurrences sit at UTC midnight, so both include the cap day). Watch for `sed`
that silently fails to apply; a mutation test that never mutated proves nothing.

---

## 7. Push notifications

Reminders fire two ways: in-app while the tab is open (`services/notifications`),
and Web Push while it is closed (`supabase/functions/send-reminders`, driven by
`pg_cron`).

**Setup, once per project:**

1. `npx web-push generate-vapid-keys` — the public key is client-safe, the
   private key belongs only in function secrets.
2. `VITE_VAPID_PUBLIC_KEY` into `.env.local` and into GitHub → Settings →
   Secrets and variables → Actions → **Variables**. Without it the Notifications
   section does not render.
3. Function secrets:
   ```bash
   supabase secrets set --project-ref <ref> \
     VAPID_PUBLIC_KEY='…' VAPID_PRIVATE_KEY='…' \
     VAPID_SUBJECT='mailto:you@example.com' \
     CRON_SECRET="$(openssl rand -base64 32)"
   ```
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.
4. Schedule it once, from the SQL editor, passing the same `CRON_SECRET`:
   ```sql
   select schedule_reminder_sender(
     'https://<ref>.supabase.co/functions/v1/send-reminders', '<CRON_SECRET>');
   ```

The function authenticates with its own `x-cron-secret` header, not Supabase API
keys — comparing bearers against the runtime-injected service key proved brittle
across the legacy-JWT and `sb_secret_…` systems and 403'd spuriously. Its
platform "Verify JWT" is disabled in `supabase/config.toml`.

**Two things localhost cannot reproduce:** the `pg_cron` beat, and iOS push
(which needs the app on the Home Screen). Run the sender by hand instead:

```bash
supabase functions serve send-reminders
```

That also boots the module graph, which is how you catch an import that Vite
resolves but Deno does not.

---

## 8. Designed, not built

- **Notes, stage 2** — [`NOTE_MODEL.md`](./NOTE_MODEL.md), "Build order".
  Stage 1 is built: the `note` table, standalone and series notes, and the
  copies a split and a template make. Stage 2 is `note_occurrence_override`,
  a sparse per-day patch over a series note, which is where ticking an item
  on one day and hiding a row for one day live. Until then the occurrence
  sheet shows a series' note read-only. Import (Decision 11) is application
  code over stage 1 and waits on the library's append operation.
- **Shares & pins** — one `occurrence_share` table at occurrence grain: share a
  concrete occurrence to another user (inbox + toast), or pin it for yourself (a
  pin is a self-share). Design in
  [`archive/DATA_MODEL.md`](./archive/DATA_MODEL.md) Decision 12; the wiring
  notes in `archive/PLANNED.md` describe a data layer that no longer exists.
- **Finer RLS.** Today membership grants everything in an account. Per-row
  visibility would need policies that consult a share/visibility table.

## 9. Restructure: what is left

The DRSp move is largely done — `client/`, `domains/`, `services/`, `assets/`
and real routes all landed. Outstanding:

- **`layouts/`** — a layout layer between routes and screens.
- **Screens as orchestrators over props-only views.** Today's components both
  fetch and render; the target splits them.

---

## 10. Local vs production — read before running anything

**The CLI is linked to the hosted project.** The dangerous commands look almost
identical to the safe ones.

| Command | Acts on |
|---|---|
| `supabase start` / `stop` / `status` | local only |
| `supabase db reset` | **local** — wipes and re-seeds it |
| `supabase db reset --linked` | **PRODUCTION — wipes it.** Never |
| `supabase db push` | depends on the CLI: 2.x **the linked project**, 3.x a local one. Say which: `--local` or `--linked` |
| `supabase db push --linked` | **PRODUCTION** — what `deploy.yml` runs |
| `supabase db push --include-seed` | **PRODUCTION, including seed.sql.** Never |

`grep VITE_SUPABASE_URL .env.local` is the whole check for which backend the app
is pointed at. There is no staging project and the app has no undo.

> Migrations `0022` through `0025` were confirmed applied to production with
> `supabase migration list --linked` on 2026-09-19. `0026` went out with the
> deploy that carried it — `deploy.yml` runs `supabase db push --linked` before every
> build — and has not been checked by hand since; run the list command before
> assuming. `0022` was the irreversible strip-down; the note below on how it
> was tested stays for the record.
>
> A migration that adds a function the app calls by name (`0024`, `0026`) has
> to exist before a build that calls it is served. `deploy.yml` runs
> `supabase db push --linked` before the build for exactly this reason, so a merge to
> `main` handles it; a manual deploy must keep that order.
>
> One statement in it needs care: the copy from `event_person` into
> `event_series.attendees`. `db reset` does **not** exercise it, because the seed
> runs after migrations, so the junction table is empty locally. It was tested
> separately against a reconstructed pre-migration state. It copies first and
> drops last, so a failure before the drop loses nothing.
