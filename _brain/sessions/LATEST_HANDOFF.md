# Session Handoff

The operations workspace expands the portal across registry, digital ID, documents, peace and order, community, safety, health, and administration. Sign into Account and open the operations workspace. The initial local admin provisions new barangays and tenant admins. Keep data in this project's own SQLite database under database/data/. Backend code lives in backend/ and browser assets in frontend/. The root server and test commands still work.

Node smoke tests pass for registry, verification and approval, cross-tenant denial, module and health role enforcement, medicine dispensing, dispatch history, and public events. Browser verification covered the registry layout and editor on desktop and phone widths without changing the user's draft in the original tab. The design checker has zero failures and its existing file-wide warning for multiple primary buttons across separate views.

Official print forms and assets are pending. Current print previews are built from record fields. GPS and chime/desktop alerts require real device validation. Background alerts depend on an open web tab. Million-record fixture exact lookup was 8.3 ms and a common-term first page plus count was 1.2 s. The initial app was pushed to origin/main before the folder reorganization.
Account reset completed with a dated SQLite backup in database/data/. There is one local admin. Verified its loopback login, HTTP host restriction, and the unchanged resident password policy. The server was restarted and old sessions ended.

Deployment completed at https://911stacruz.vercel.app from GitHub f6788ee. Neon Free database 911stacruz-demo is connected only to Production. The hosted admin credential was set as a sensitive variable and saved separately in ignored database/data/. The local SQLite database was not uploaded.

## Git Baseline

- Deployed commit: f6788ee3300f9c57285470d3e21ef9ee746cc253
- Branch: main
- Verification: SQLite and hosted-mode PostgreSQL tests passed locally. The hosted homepage, API, and admin session were verified.
If the Codex annotation square returns after a desktop upgrade, inspect whether the overlay stylesheet is blocked and recompute its exact hash. Keep the allowlist scoped to style-src-elem.
The entry point now opens to sign-in or resident registration for guests. Signed-in staff and admins use the operations sidebar. Resident service forms remain available from the signed-in services view. The old Command center link redirects staff to operations.
Five sidebar groups use native disclosure controls. Overview, Residents & Digital ID, and Health Station retain their previous presentation. The active module opens its group when visited directly.
