# AIPS MUN 2026

This README explains how the registration and Secretariat system works, how to
operate its main workflows, and how to deploy updates. For detailed setup,
permissions, and configuration, see [REGISTRATION_SETUP.md](./REGISTRATION_SETUP.md).

## System at a glance

The public website is hosted on Vercel. Registration data and Secretariat
decisions are stored in the Google spreadsheet linked to the registration
Google Form. A spreadsheet-bound Google Apps Script is the registration
backend; Vercel serverless API routes relay authenticated requests to it.

```text
Delegate
  -> Google registration form
  -> linked Google response spreadsheet
  -> Apps Script imports response as PENDING
  -> authenticated Secretariat dashboard
  -> approve / reject / correct
  -> saved status, committee, allocation, and notification result
  -> dashboard totals, approved lists, and available slots
```

The browser does not connect directly to the private spreadsheet. Admin
passwords, session signing keys, backend URL, and backend token are server-side
environment settings and must not be committed to the repository.

## Registration roadmap: what happens

1. **A delegate submits the existing Google Form.** Google writes the response
   to its linked response spreadsheet. The form itself does not approve or
   allocate a delegate.
2. **Apps Script imports the response.** The installed form-submit trigger
   writes a `PENDING` registration into the `Registrations` sheet. The
   `syncExistingResponses` operation can reconcile past form rows if needed.
   Response fingerprints and normalized email checks prevent repeat imports.
3. **Secretariat reviews the queue.** An authorized administrator signs in to
   the dashboard. The dashboard loads pending, approved, rejected, or all
   registrations from authenticated API routes.
4. **Secretariat makes a decision.** Approving a record requires a committee.
   UNSC, ECOSOC, and CCC approvals also require an available country slot from
   that committee's configured country matrix. IPJ and IPP do not use country
   allocations. Committee totals have no approval limit; public availability
   and dashboard cards show a 20-slot reference for each committee.
5. **The backend saves before reporting success.** Apps Script serializes
   changes with a script lock and stores the status, committee, allocation,
   decision audit trail, and notification result in the existing registration
   row. Approval or rejection notifications are sent according to the
   selected notification method.
6. **The dashboard reflects saved data.** Approved totals and country slots
   are calculated from registration records, so decisions and status
   corrections are reflected in the same source of truth. The 20-slot
   reference is display-only and does not cap approvals.

## Manual confirmation roadmap

Use this flow for a delegate who needs a confirmation but is not in the normal
registration list:

1. Choose **MANUALLY SEND TO UNREGISTERED DELEGATES**.
2. Enter the delegate's name, email, committee, and (for UNSC, ECOSOC, or CCC)
   country as free text. IPJ and IPP do not take a country.
3. On a successful email send, Apps Script records the delegate directly as
   `APPROVED`, assigns the next available country slot when one exists, or uses
   a `Manual override` slot for an unlisted or full country. Regular approvals
   still require an available configured country slot. The send is recorded in
   `AuditLog`, and the dashboard refreshes after the send.
4. **SYNC MANUAL CONFIRMATIONS** is a reconciliation/recovery action. It checks
   successful manual-send audit entries against registrations, repairs a
   matching pending record or creates a missing approved record, including
   manual country overrides. Repeating sync does not create another copy of a
   matching approved registration. If there are no successful manual sends to
   reconcile, it should complete with zero changes.

The sync button does not send emails. A sent message is recorded as accepted by
Gmail; this does not prove that the recipient received or read it.

## Deployment and operation

For a complete initial setup, follow [REGISTRATION_SETUP.md](./REGISTRATION_SETUP.md).
The main deployment sequence is:

1. Add [`apps-script/Code.gs`](./apps-script/Code.gs) to the Apps Script project
   bound to the existing form response spreadsheet.
2. Configure `REGISTRATION_BACKEND_TOKEN` in Apps Script Script Properties,
   run `installRegistrationSync`, and approve the requested spreadsheet,
   trigger, and email permissions.
3. Deploy the Apps Script as a web app. Configure the Vercel environment
   variables `REGISTRATION_BACKEND_URL` and `REGISTRATION_BACKEND_TOKEN` with
   the deployment URL and matching token.
4. Configure the Secretariat authentication environment variables described in
   the setup guide, then deploy the website/API through the existing Vercel
   workflow.
5. After changing Apps Script code, edit the existing web-app deployment and
   publish a **New version**. If the dashboard reports **Unsupported backend
   action**, the deployed web app is older than the website; publishing the
   current Apps Script version enables the manual-sync action. A sync with no
   successful manual confirmations returns zero changes after that deployment.

Never put credentials, spreadsheet IDs, or delegate records in this README,
browser code, or a public endpoint. The public committee availability endpoint
returns aggregate counts only; individual registration data requires an
authorized Secretariat session.

## Project map

| Path | Responsibility |
| --- | --- |
| `index.html`, `timeline.html`, `style.css`, `atelier.css`, `effects.js` | Public conference website and its presentation. |
| `secretariat.html`, `secretariat.css` | Authenticated operations dashboard, registration decisions, manual confirmations, and sync control. |
| `api/` | Vercel serverless routes for login, registrations, manual confirmations, committee data, and system health. |
| `lib/registration-backend.js` | Authenticated server-to-Apps-Script request helper. |
| `lib/secretariat-security.js` | Admin session, same-origin, and private response helpers. |
| `apps-script/Code.gs` | Spreadsheet schema, form synchronization, decisions, slot allocations, email, audit log, and health monitoring. |
| `tests/` | Registration, API security, website behavior, and related automated tests. |
| `REGISTRATION_SETUP.md` | Detailed spreadsheet, Apps Script, and deployment instructions. |

## Development checks

Run the test suite from the repository root:

```powershell
node --test
```

Check patch formatting before committing:

```powershell
git diff --check
```
