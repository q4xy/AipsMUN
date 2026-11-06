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
4. Confirm the linked response tab is named `Form Responses 1` (or set
   `formResponsesSheetName` in `Config` to its exact name). In Apps Script,
   select and run `installRegistrationSync`; approve spreadsheet and trigger
   permissions. This initializes the schema and installs or repairs the
   spreadsheet form-submit trigger. Run `verifyRegistrationSync` and confirm
   it reports one matching trigger, one five-minute monitor trigger, and the
   expected number of pending imports. The form trigger writes new records as
   `PENDING`; it never makes decisions.
5. Run `syncExistingResponses` to backfill missing historical form responses.
   It reports examined, imported, and already-present counts. It is safe to
   rerun: a stable fingerprint of the response content prevents duplicate
   imports even if rows move, while existing decisions and allocations remain
   intact.
6. To deploy backend changes, in Apps Script choose **Deploy → Manage
   deployments**, edit the existing web app deployment, select **New version**,
   and deploy. Keep its existing access and execution settings. The installed
   spreadsheet trigger uses the saved project code and does not require a web
   app URL change.
7. For System Health alerts, add `REGISTRATION_HEALTH_ALERT_EMAIL` in Apps
   Script **Project Settings → Script properties** using an authorized
   Secretariat administrator address. Run `authorizeRegistrationHealthAlerts`
   once to grant mail permission. `installRegistrationSync` installs the
   five-minute health monitor; `verifyRegistrationSync` reports its status.
   The monitor checks source/destination connectivity, both triggers, and
   missing response fingerprints without exposing delegate data. Deploy the
   website/API changes through the existing Vercel deployment workflow; no new
   endpoint is public, and the System Health API requires the existing admin
   session.
8. Confirm the form has a selected committee/track field whose header includes
   “committee”, “track”, or “press corps”, and whose answer identifies UNSC,
   ECOSOC, CCC, IPJ, or IPP. The script recognizes common full committee names.
   Unrecognized/ambiguous values are retained as `UNASSIGNED` and cannot be
   approved until the form answer or mapping is corrected.
   The existing response must also retain distinguishable first and second
   committee-preference fields. The approval dashboard lists every configured
   committee, marks the submitted preferences, and allows any configured
   committee to be assigned. Apps Script validates the selected committee,
   capacity, and (where applicable) country allocation, then stores the
   normalized committee code in the existing `committee` registration field.
   The selected committee is included in automated notifications and manual
   Gmail drafts.
   The approval dialog and **View Response** retain the other submitted
   portfolio answers; the queue shows a compact first-preference preview.
   The delegate identity uses the response column headed `School Name`
   (optionally prefixed `Q7.`); an empty or absent answer is shown as
   `School: Not provided`. If the actual form question is renamed, verify its
   exact response-sheet header and update the dashboard mapping; do not infer
   a school from an email address. **View Response** still displays every
   original field. Timestamps with an explicit timezone are displayed in
   India Standard Time; timezone-less values remain as recorded rather than
   being converted with a guessed timezone.
   This final assignment drives capacity counts, committee lists,
   and approval email content; the original Form Responses data remains
   unchanged.
   The dashboard also provides **MANUALLY SEND TO UNREGISTERED DELEGATES**.
   This authenticated action requires a delegate name, email, and committee.
   Country-allocation committees also require a country from that committee's
   list; the next available slot is assigned automatically. The email is sent
   with that allocation, and a sent confirmation is recorded as an approved
   registration. IPJ and IPP confirmations do not use country slots.
   **IMPORT PAST MANUAL CONFIRMATIONS** imports earlier successful sends from
   the audit log using the first available country slot. Existing registrations
   are not overwritten; entries whose delegate already has a registration or
   whose committee/country has no available capacity are skipped and counted.
   **SYNC GREEN EMAIL ROWS FROM WORKBOOK** syncs the green `EMAIL SENT` rows
   from `AIPSMUN'26 REGISTRATION AND ALLOTMENT - our ref.xlsx` as approved
   delegates, updates matching registrations without replacing their IDs or
   other form responses, and does not resend emails. Country aliases are mapped
   to the configured committee matrix; the green row with no email is reported
   as skipped. Sync archives exact same-day approved duplicates with the same
   delegate name, email, and committee from active views while retaining their
   spreadsheet rows, responses, and audit history.
   **CLEAR COUNTRY SLOTS** clears allocation fields only. It retains all
   registrations, form responses, approval statuses, and audit history. Use the
   workbook sync afterward to restore its final country assignments. Exact
   same-day approved duplicates with the same delegate name, email, and
   committee are hidden from the Approved list; their stored records are kept.
9. The configured capacities start at 20, 20, 20, 6, and 6; available slots
   are calculated as capacity minus approved registrations. The Secretariat
   dashboard has no slot reset controls. **Remove Registration** archives only
   the selected registration from active Secretariat views using deletion
   metadata in the `Registrations` sheet. The original form response tab,
   UUID, response data, and decision are retained, and the response key
   continues to prevent sync from re-importing the archived record. Committee
   cards filter the current authenticated dashboard page; committee details
   come from the authenticated `/api/committee-details` route. Restrict
   spreadsheet viewing and editing to the form owner and authorized Secretariat
   administrators; do not enable public or link sharing.
   On deployment, schema initialization migrates the former default capacities
   `capacity.UNSC = 30` and `capacity.IPJ = 10` to `20` and `6`, respectively;
   other configured capacity values are preserved.
   The `Config` tab also stores `countryMatrix.ECOSOC`, `countryMatrix.UNSC`,
   and `countryMatrix.CCC` as JSON country/slot lists. `installRegistrationSync`
   initializes these values from the supplied workbook structure only when the
   keys are absent; it preserves later status or country edits. Schema
   initialization also restores any missing workbook countries in all three
   matrices, without changing existing configured countries or slot statuses.
   ECOSOC and CCC use `Delegate` and `Delegate 2` slots per country. UNSC uses
   separate `Delegate A` and `Delegate B` slots. Schema initialization adds
   the second slot to existing single-slot ECOSOC and CCC country entries while
   preserving existing slot assignments and statuses. Use `AVAILABLE`, `ALLOTTED`, or
   `RESERVED` for each slot status. Successful approvals are reflected as
   `ALLOTTED` from the saved registration record; Apps Script serializes
   allocation requests with the existing script lock and validates the current
   Config matrix before saving. The approval dialog lists countries from all
   three matrices regardless of final committee selection, labels each country
   with its source matrix, and uses Apple-style green/orange status colors. The
   selected country is reserved in its source matrix while the final committee
   and exact country are included in automated and manual decision emails.
   The approval dialog requires a valid recipient email, prefilled from the
   Google Form response. Automated approval notifications are sent to the
   address entered there.
10. For decision emails, sign in to Apps Script as the account that is already
   authorized to send Secretariat mail and run `authorizeEmailNotifications`
   once to grant Gmail sending permission. Apps Script uses that execution
   account as the actual sender: the code does not set a custom `From` address,
   use SMTP, or authenticate as the official school contact
   (`saravanan.1968@zionschool.ac.in`). That school address is included only as
   the official contact in the email signature. Gmail sending errors are
   surfaced and recorded as `FAILED`; the saved decision is preserved and can
   be retried from the dashboard.

Approval and rejection messages are sent only after a registration changes to
that decision. Repeating an unchanged decision sends no second email. A later
change to a different decision sends the notification for that new transition.
The `Registrations` sheet records the latest notification status, attempt
timestamp, and error; the `AuditLog` records each send/skip/failure outcome.
Missing or invalid addresses are marked `SKIPPED`. A Gmail failure is marked
`FAILED` and does not undo the decision. An administrator can retry a
`FAILED` notification from the dashboard without changing the saved decision;
each retry and its outcome are audited. Repeating an unchanged decision does
not send another email.
The approval message includes the final saved committee, country, and UNSC
delegate slot when applicable, plus a plain-text alternative. A successful
Gmail send call means Gmail accepted the message for sending, not that recipient
delivery was confirmed. Simple valid HTML and relevant text improve message
quality but cannot guarantee inbox placement. For a custom sending domain, its
owner must configure and maintain SPF, DKIM, and DMARC; this Gmail sender
configuration does not let the project configure those records on the owner's
behalf.

## Emergency Secretariat read-only backup

If the Secretariat dashboard is unavailable, authorized Secretariat members
may use the existing private spreadsheet linked to the registration Google
Form as a read-only reference:

1. Open the already-linked response spreadsheet using an authorized school
   account. Do not change sharing settings or download/share delegate data.
2. Open the existing `Registrations` tab and filter its `status` column to
   `PENDING` to review records awaiting a decision. Confirm response details
   against the matching row in the existing form-response tab when needed.
   The `responseJson` column contains imported response fields; `id` is the
   registration identifier and `responseKey` links the record to its source
   spreadsheet row.
3. Use the sheet only to identify and review pending registrations. Do not edit
   statuses, committee assignments, allocation columns, IDs, response data, or
   audit fields in the spreadsheet.
4. Record approvals and rejections only through the authenticated Secretariat
   dashboard after it is restored. This preserves existing validation,
   capacity checks, allocation locking, and audit history. If the dashboard
   remains unavailable, contact the system administrator; do not approve or
   reject directly in the sheet or create a separate decision tracker.

The spreadsheet and original form-response tab must remain private to
authorized school/Secretariat accounts. Do not email, export, copy, or publicly
share delegate records as part of this contingency procedure.

## 2. Deploy the Apps Script backend

In the bound Apps Script project, choose **Deploy → Manage deployments**, edit
the existing web app deployment to use the updated version, or create a new
version of that deployment:

- **Execute as:** The existing Google account authorized for Secretariat Gmail
  sending and access to the linked spreadsheet. This account's email address
  is the actual sender; it is not configured in the code and cannot be inferred
  from this repository. Run `authorizeEmailNotifications` while signed in as
  that account and approve the Gmail permission prompt.
- **Who has access:** Anyone. The endpoint requires the high-entropy token on
  every request; Vercel sends it server-to-server and never returns it to a
  browser. Do not share the token.

Deploy and copy the resulting HTTPS `/exec` URL. If the script is changed later,
create a new version of the deployment so the existing URL serves the updates.
Failed decision notifications can be retried from the dashboard with **Retry
Email** after Gmail sending permission is granted to the executing account. This
resends only the saved APPROVED/REJECTED notification after Gmail sending
permission is granted to the executing account; it does not change the
registration decision or its audit trail. The retry attempt and send outcome
are recorded in `AuditLog`.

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
only from authenticated API routes. Committee details are fetched on the same
page and only from an authenticated API route. The public `/api/committee-availability` route
returns committee aggregates only; it never includes form responses.

## 4. Initial state and verification

The backend creates no registration rows. With no individually approved
records, the public API reports 0 approved and all configured slots available
for every committee. Existing form responses remain pending after import.
Approval/rejection and status corrections are per-record operations; each
operation is serialized, capacity-checked, and appended to that record’s audit
trail before the update is returned. After an APPROVED or REJECTED change, the
Apps Script sends a branded HTML notification (or creates a manual Gmail draft)
and stores its result in the registration row. Approval is accepted only when
the selected committee is configured and has capacity; committees using
country allocation also require an available country and allocation slot from
the Config matrix.

Before announcing registration as connected, verify a real form submission
appears once as `PENDING`, the public endpoint contains only the five aggregate
records, and an approval/rejection updates the correct count. This repository
does not contain access to the private form response spreadsheet or an Apps
Script deployment, so those external steps must be completed by its owner.
