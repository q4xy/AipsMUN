# Registration system setup

The site is a static Vercel deployment. Registration records and committee
decisions are stored in the Google spreadsheet linked to the existing
registration form; a spreadsheet-bound Apps Script serializes decisions with
`LockService`. The Vercel API keeps the admin password and backend token
server-side. No credentials, spreadsheet IDs, or registration records are
included in this repository.

## 1. Connect the linked response spreadsheet

1. Open the response spreadsheet linked to the existing AIPS MUN registration
   form. Do not create a replacement form or copy delegate responses elsewhere.
2. From that spreadsheet, open **Extensions → Apps Script** and replace/add the
   project code with [`apps-script/Code.gs`](./apps-script/Code.gs).
3. In **Project Settings → Script properties**, add
   `REGISTRATION_BACKEND_TOKEN` with a newly generated, high-entropy secret.
   Use the *same* secret for the Vercel environment variable of that name.
   Never put this value in a sheet cell or browser code.
4. Run `installRegistrationSync` once from the Apps Script editor and approve
   the spreadsheet/trigger permissions. This creates the `Registrations` and
   `Config` tabs and installs an on-form-submit trigger. New submissions are
   copied as `PENDING`; they are never automatically approved.
5. In `Config`, set `formResponsesSheetName` to the exact tab name containing
   the linked form responses. Run `syncExistingResponses` once to import prior
   responses as `PENDING`. Re-running it is safe: the source spreadsheet, tab,
   and row identify each response, so an imported response is not duplicated.
6. Confirm the form has a selected committee/track field whose header includes
   “committee”, “track”, or “press corps”, and whose answer identifies UNSC,
   ECOSOC, CCC, IPJ, or IPP. The script recognizes common full committee names.
   Unrecognized/ambiguous values are retained as `UNASSIGNED` and cannot be
   approved until the form answer or mapping is corrected.
7. The configured capacities start at 20, 20, 20, 10, and 6. **Restore Slots**
   reopens registration and resets those five capacities to those baselines;
   available slots are calculated from the approved registrations. **Clear
   Slots** sets the persistent `registrationClosed` setting without modifying
   registration decisions or delegate responses; its displayed committee
   counters are zero until slots are restored. **Clear Response** archives only
   the selected registration from active Secretariat views using deletion
   metadata in the `Registrations` sheet. The original form response tab,
   UUID, response data, and decision are retained, and the response key
   continues to prevent sync from re-importing the archived record. Restrict
   spreadsheet viewing and editing to the form owner and authorized Secretariat
   administrators; do not enable public or link sharing.

## 2. Deploy the Apps Script backend

In the bound Apps Script project, choose **Deploy → New deployment → Web app**:

- **Execute as:** the spreadsheet owner/account that manages the form.
- **Who has access:** Anyone. The endpoint requires the high-entropy token on
  every request; Vercel sends it server-to-server and never returns it to a
  browser. Do not share the token.

Deploy and copy the resulting HTTPS `/exec` URL. If the script is changed later,
create a new version of the deployment so the existing URL serves the updates.

## 3. Configure Vercel

Set these project environment variables in Vercel (Production, and Preview only
if Preview deployments should have access):

| Variable | Value |
| --- | --- |
| `REGISTRATION_BACKEND_URL` | The deployed Apps Script HTTPS `/exec` URL |
| `REGISTRATION_BACKEND_TOKEN` | The same secret stored in Apps Script Script properties |
| `SECRETARIAT_LOGIN_PASSWORDS` | A JSON array containing the two approved Secretariat login passwords |
| `SECRETARIAT_SESSION_KEY` | A separately generated random signing secret of at least 32 characters |

Use the project’s approved secret manager or a cryptographically secure random
generator; do not commit values to the repository. The username field remains
on the login form, but access is validated by the configured password list and
the audit actor is recorded as `Secretariat Administrator`. Do not reuse the
old `SECRETARIAT_USERNAME`, `SECRETARIAT_PASSWORD`, or
`SECRETARIAT_SESSION_SECRET` variables. Redeploy after setting or changing
environment variables. Admin sessions are signed, `HttpOnly`, `SameSite`
cookies with an eight-hour expiry; private API responses are not cacheable.

The `/aipsmun2026` route serves the login page. Its registration data is fetched
only from authenticated API routes. Committee detail tabs also fetch only from
an authenticated API route. The public `/api/committee-availability` route
returns committee aggregates only; it never includes form responses.

## 4. Initial state and verification

The backend creates no registration rows. With no individually approved
records, the public API reports 0 approved and all configured slots available
for every committee. Existing form responses remain pending after import.
Approval/rejection and status corrections are per-record operations; each
operation is serialized, capacity-checked, and appended to that record’s audit
trail before the update is returned.

Before announcing registration as connected, verify a real form submission
appears once as `PENDING`, the public endpoint contains only the five aggregate
records, and an approval/rejection updates the correct count. This repository
does not contain access to the private form response spreadsheet or an Apps
Script deployment, so those external steps must be completed by its owner.
