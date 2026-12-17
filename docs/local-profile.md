# Local profile

The extension popup includes an **Execution console** for the current page's
main frame. It refreshes every second and shows profile loading, lookup outcomes,
fill requests/completions/errors, and blocked legacy writes. Pause freezes the
display; Clear empties the buffer. The last 300 events remain in memory while the
page is open and reset on reload. Events also appear in Chrome's developer console
with the `[Job App Filler]` prefix. Profile values and raw error details are omitted.
A completed fill routine does not necessarily mean a field was filled.
Lookup messages include the website's field label, section, and field type so
that a skipped match can be compared with profile aliases and section scopes.

Copy `profile.example.json` to `profile.local.json` and enter your answers. Keep
IDs unique and stable when editing or reordering entries. Personal profiles are
git-ignored; the example must remain blank.

Each entry has `id`, `labels` (aliases), and `value`. Optional `sections` and
`fieldTypes` restrict use; `enabled: false` disables an entry. Empty strings,
nulls, and empty lists are skipped. Invalid schema or duplicate IDs disable the
whole profile and are reported in the extension popup on a supported page.
An empty string in `sections` explicitly matches fields without a section.
Unknown field type names may be retained in the profile but are never filled.
Malformed JSON and missing files also disable profile lookup without falling
back to Chrome-saved answers. Diagnostics never include personal values.

Supported values:

| Field type | Value |
| --- | --- |
| `TextInput`, `BooleanRadio` | String (including phone/ZIP codes and Yes/No radio labels) |
| `SimpleDropdown`, `MultiCheckbox` | String or list of option labels |
| `SingleCheckbox` | Boolean |
| `Year` | Four-digit year string |
| `MonthYear` | Month/year strings, e.g. `["08", "2024"]`; requires explicit `fieldTypes: ["MonthYear"]` |

Lookup uses normalized whole labels first, then a small conservative synonym
dictionary (e.g. Employer / Company Name). Multiple compatible matches produce
no answer. Unmatched wording can use the AI fallback described below. Sections accept
Employment History / Work History as aliases of Work Experience. Record numbers
must match exactly: Work Experience 1 cannot answer Work Experience 2. Work and
education fields require explicit section scopes; an unnumbered section never
borrows from a numbered one. Unknown/custom sections match literally.

Passwords, files, full dates, and consent/signature
questions are excluded. Existing site adapters still control filling and option
selection; this change does not add generic-form support or new filling behavior.
On-page icons, toolbars, answer editors, and release dialogs are not mounted.
Autofill runs independently; diagnostics remain in the extension popup. Old Chrome-saved data remains untouched and is not searched.

Run `npm start` to start AI matching and watch the extension for changes.
After a rebuild, reload the unpacked extension and refresh the application
page. The file is read at build time; watch mode tracks edits and
creation/removal. The popup reports the profile loaded by the current page.
If the developer console reports that the extension bridge did not respond,
reload the unpacked extension and refresh the application page. An already-open
page keeps its loaded scripts and profile until refreshed. Failed fill tasks now
settle as errors so subsequent fields can continue; unavailable bridges leave
those fields unchanged.
Built bundles contain personal values: do not share a personal build or release
ZIP. Use a checkout without `profile.local.json` for public builds.

Checks: `npm test`, `npx tsc --noEmit`, and a one-time production build.

## OpenAI fallback

When neither an exact alias nor a local synonym matches, GPT-4.1 mini first
tries to select an eligible profile question. The extension retrieves its saved
answer locally. If no question fits, AI predicts an answer in the same request.
This also works when no profile entries are compatible with the available choices.

For a dropdown or radio group, AI selects one enabled option. For a checkbox
group or multiselect it can select several. The extension validates each choice
against the field before applying it. For text fields, AI can draft a response
of up to 1,200 characters. The popup lists recent guesses under **Review AI guesses**.
Guesses are applied automatically and never saved to your profile. Check them
on the form before submitting, especially for questions about your abilities.

Ambiguous local matches, invalid profiles, service errors, refusals, and invalid
predictions leave the field unchanged. The extension skips guesses for signatures,
consent, passwords, uploads, personal identifiers and employment or education
records. For recognized demographic questions without a profile match, only an
explicit non-disclosure option is eligible. Dates and single checkboxes still
require a profile match.

1. Set `OPENAI_API_KEY=...` in the git-ignored root `.env` file (or the server
   process environment). Never put it in the profile or extension source.
2. Run `npm start` from the project root with Node 22 or newer. This starts the
   local service on `127.0.0.1:43127` and builds the extension in watch mode.
   Keep the terminal open. Ctrl+C stops both.
3. Once compilation succeeds, load or reload the unpacked `dist` folder at
   `chrome://extensions` and refresh the application page.
4. The popup's **AI fallback for unmatched questions** switch is on by default.
   Its status shows service readiness. Switching it off preserves local matching.

If the API key is missing, startup warns you and local matching still works.
Restart `npm start` after changing `.env` or the server code. To run a production
build separately, use `npx webpack --config webpack.prod.js` and then
`npm run ai:server` for the service alone. Stop any existing `npm start` first.

Only field wording, section/record, type, available option labels, and eligible
profile entry IDs/question labels/sections go to OpenAI. Saved answer values and
the full profile stay in extension contexts. The API key stays in the local
service. OpenAI API usage is billed separately. Requests use `store: false`.
The service requires a generated `.openai-bridge-token`, shared only with the
background bundle. If you remove/rotate that file, rebuild and reload the
extension and restart the service. Do not distribute personal builds or tokens.

The execution console distinguishes `ai` profile matches, **AI best guess** warnings, `ai-uncertain`, `ai-disabled`,
`ai-invalid-response`, and `ai-unavailable`. It also reports when fallback starts.
Workday button dropdowns open before lookup to collect choices. Search-only
controls without visible choices and menus with more than 200 choices still
require a profile match. User edits during lookup
discard the pending answer. No application is submitted automatically.

The background worker deduplicates concurrent lookups and caches successful
selections, guesses, and nulls for 10 minutes (up to 200 entries), keyed by profile revision,
field/candidates, model and prompt/service revision. Errors trigger a 10-second
cooldown with no automatic retries. Restarting the service invalidates cached
matches. Provider calls time out after 12 seconds; the page bridge allows 25 seconds.
After fixing an outage or changing settings, refresh the page to retry skipped fields.

Tests mock OpenAI by default. Optional paid live check using the sponsorship
question and your profile's eligible question labels: `node tests/live-ai.cjs`.
The default model and matching instructions are in `server/matcher.cjs`.
