# Institution adapters: audit

What is specific to Warwick today, and what another Moodle/Echo360 university would need. Only Warwick is supported; nothing
here claims anything else works. Line numbers are as of the audit (December 2026).

## Hosts and URLs

| What | Where |
| --- | --- |
| Moodle origin (app sync, downloads) | `web/src/state/library.ts:50` `MOODLE_ORIGIN` |
| Moodle parser base URL fallback | `web/src/integrations/moodle/parse.ts:66`; `extension/src/moodle/parse.ts:41`, `:66` |
| Moodle host allow-list, LTI URL builder | `extension/src/background/validate.ts:9`, `:102`, `:191` |
| Moodle dashboard URL, tab match pattern | `extension/src/background/moodle-session.ts:17`; `extension/src/background/sites.ts:24` |
| Website bridge "sync Moodle" URL | `extension/src/bridge/handler.ts:19` |
| Sign-in links in the UI | `web/src/components/status/SyncStatusPill.tsx:16-19` |
| Setup copy and "Sync Moodle now" button | `web/src/views/settings/SettingsView.tsx:209`, `:266` |
| Moodle's file storage bucket (trusted redirect) | `web/src/integrations/moodle/download.ts:20`; `extension/manifest.json:22` |
| Extension host permissions and content script matches | `extension/manifest.json:21`, `:82` (Moodle), `:13-20` and repeats (Echo360) |
| Echo360 regions | `extension/src/background/validate.ts:8`; `sites.ts:26-27` |
| Echo360 default region (`.org.uk`) | `sites.ts:22`; `sections.ts:21`; `extension/src/echo/section-parser.ts:30` |

## Authentication assumptions

- `extension/src/background/validate.ts:114` `LOGIN_HOSTS`: `websignon.warwick.ac.uk`, `sso.warwick...` and Microsoft sign-in hosts.
- Moodle sign-in is detected from the standard login form and `/login/` paths (`web/src/integrations/moodle/parse.ts:170-180`).
- The session is read from the standard `sesskey`; no passwords, cookies or tokens are stored.
- A sign-on redirect renews an expired session on a real tab navigation (`extension/src/background/moodle-session.ts`).

## Module codes, years, dates, language

| What | Where |
| --- | --- |
| Module code shape (`MA258`, `MA2K4`, `ST202`, suffix `-15`) | `core/src/titles.ts:10`, `:96`, `:111-112`; used by discovery (`core/src/sync.ts`) |
| Academic year rolls over on 1 August; `2026/27` tags | `core/src/academic-year.ts:11-58` |
| Echo360 dates read with English month names | `extension/src/echo/section-parser.ts:4-50` |
| Week and sheet numbering ("Week 3", "Wk 3", "PS3") | `core/src/library.ts:72-100`, `:516` |
| `en-GB` time and date formatting | `web/src/state/discovery.ts:183-184`; `web/src/views/inbox/present.ts:87` |
| Calendar time zone alias and formatting | `core/src/ics.ts:88`, `:120` |
| Student ID shapes to redact (`u1234567`, 7 digits) | `core/src/redact.ts:22-42` |
| Default study level in the AI help prompt | `core/src/tutor.ts:17` |

## Page selectors

- Moodle course and folder pages: `web/src/integrations/moodle/parse.ts` (written for standard Moodle 3.11-4.5 markup,
  `:4`), Echo link discovery at `:393-445` (assumes a block or activity titled "Echo...").
- A second, smaller Moodle parser in the content script: `extension/src/moodle/parse.ts`.
- Echo360 section page: `extension/src/echo/section-parser.ts` (`[data-test-lessonid]`, `.courseMediaIndicator`, `.date`).
- Echo360 lesson page: `extension/src/echo/lesson-content.ts:136-182`.

## Plan

1. Add `core/src/institution.ts`: one typed object (Moodle origin, extra file hosts, login hosts, Echo360 region, module
   code pattern, year start month, locale) with Warwick as the only entry.
2. Point the runtime constants above at it, one group at a time, with the existing tests unchanged.
3. Generate the manifest's Moodle host entries from the same object in `extension/build.mjs`. Host permissions are static, so a
   new university means a new build or optional permissions requested at onboarding.
4. Before supporting a second university, capture redacted fixtures of its Moodle and Echo360 pages and pass the parser tests
   against them.

No constants were moved in this pass. The URL checks are security boundaries, the extension modules deliberately avoid some
runtime `@core` imports, and the manifest has to change in step, so it is not a zero-risk edit.
