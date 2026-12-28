# Barangay SOS

Residents can report crime, accidents, fires, floods, medical incidents, and other emergencies. The form requests device location when the resident selects a category and supports optional remarks and requires both GPS coordinates and a camera photo or upload.

The home page also lets residents request a barangay certificate, barangay clearance, or another document or service. Residents receive a reference after submitting their name, contact details, and request purpose. Staff review these in the **Resident service requests** queue in the command center and can follow up using the submitted contact details.

## Project layout

| Folder | Contents |
| --- | --- |
| `backend/` | HTTP server, authentication, operations, and API smoke test |
| `frontend/` | Browser pages, scripts, styles, icons, and shared form definitions |
| `database/` | SQLite connection, base schema, and local data in `database/data/` |

## Run locally

With Node.js 24 or later:

```powershell
node server.mjs
```

Open http://127.0.0.1:3000 to sign in or register as a resident. On the first start with a new database, the server creates the `admin` account and prints its generated password. Set `SOS_ADMIN_PASSWORD` before that first start to provide your own password of at least 12 characters. Keep the password in a password manager. Accounts persist in SQLite and sessions end on server restart.

| Role | Access |
| --- | --- |
| Admin | Review both command-center queues and create accounts for any role from **Account**. |
| Staff | View and review incident reports and resident service requests. |
| User | Submit emergency reports and resident service requests. Choose **Create resident account** to register. |

Staff can view an incident's photo and location and mark it reviewed. Use a separate browser profile for staff and resident testing.

Reports are stored in `database/data/reports.sqlite`. Older checkouts can still start with a database at `data/reports.sqlite`. To move an older installation to the new path, stop the server and move the database and any SQLite sidecar files together. The browser displays the report reference after the server saves it. Keep the report form open to retry after a connection failure. Staff alerts appear in the open inbox and browser title, with a refresh every three seconds.

## Use from phones

The server binds to loopback by default. For a multi-device pilot, serve it behind an HTTPS reverse proxy and set `SOS_SECURE_COOKIES=1`. Keep the Node listener private to the proxy. Phones need the deployed HTTPS URL for browser geolocation. The camera button uses the device's native file capture where supported. Use test reports until the barangay has validated its staff access, report handling, and notification coverage.

## Check

```powershell
node --test smoke.test.mjs
```



The portal uses the web-app-design token and component stylesheets with locally bundled Lucide icons. Use the Appearance selector to choose System, Light, or Dark for the current browser.



## Barangay operations

Sign in with an administrator or staff account to open the operations workspace at `/#ops`. The sidebar shows the modules that the account's barangay and user type permit.

- Residents register or update their own profile from **My resident profile**. Staff can create onsite records, link an existing resident account, review verification, and issue a Digital ID after the profile is verified and has a photo. The printed QR contains the barangay code and record number. Verify an ID by looking up the record in the registry.
- Mobile service requests and onsite applications appear together in Documents & Permits. Open a record to process it. Approval and release require a linked verified resident. Print preview includes the barangay name, record fields and a signature line. Supply the barangay's approved forms, seal and signatory layout before using those previews as official documents.
- Browse blotters and linked settlements under Peace & Order. Future Community and Health Events appear on the public portal for the corresponding barangay.
- Public Safety shows filtered incidents and severity on the map. Staff can assign a responder and advance the dispatch timeline. Tanods can share GPS in an open browser tab. The tracker reports the last position and supported battery reading. **Alerts** enables the optional chime and desktop notification, subject to browser permissions. An open signed-in tab checks for new alerts. Closed-browser push has no service configured.
- Health Station contains resident-linked patient records, consultations, immunization, maternal care, family planning, nutrition, referrals, surveillance, senior and PWD health, medicine inventory and dispensing, and health events. Access requires a health station user type.
- **Users & User Types** sets server-enforced module actions for the listed user types. The first local administrator can create barangays and provision an admin for each barangay from **Account**. Each new barangay can share its resident portal link from the Barangays list. Accounts and records are scoped to their barangay. **Activity Logs** shows record-level audit activity and field changes, with credential values and image bytes excluded.

Search uses a SQLite trigram index for names, contact numbers and record references from three characters. In a one-million-row synthetic local test, an exact contact search took about 8 ms. A common term matching all records took about 1.2 s to count and return the first page. This was an in-memory benchmark. Leaflet shows map positions with OpenStreetMap tiles.

Run `node --test smoke.test.mjs` to check the legacy flows, tenant separation, a denied health role, resident verification and document release, medicine dispensing, and dispatch.

## Vercel personal demo

Deploy this repository with Vercel Hobby and a separate Neon Free project. Connect Neon to the Vercel project so the Production environment receives `DATABASE_URL` or `POSTGRES_URL`. Set a strong, sensitive `SOS_ADMIN_PASSWORD` for the first hosted account. The hosted admin uses its own credentials. The first API request initializes the PostgreSQL schema and enables persistent secure-cookie sessions.

The deployment serves `frontend/` as static files and routes API requests to one function. The local SQLite files and backups are excluded. The demo uses test data and manual refresh for the staff queues and maps to limit background database activity. Vercel and Neon Free quotas can pause availability when exhausted.

Set `SOS_TEST_DATABASE_URL` to a disposable PostgreSQL database and run `node --test smoke.test.mjs` to test the Postgres adapter. Set `SOS_TEST_HOSTED=1` as well to exercise the hosted request routing.
