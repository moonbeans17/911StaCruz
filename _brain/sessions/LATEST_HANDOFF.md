# Session Handoff

The operations workspace expands the portal across registry, digital ID, documents, peace and order, community, safety, health, and administration. Sign into Account and open the operations workspace. The initial local admin provisions new barangays and tenant admins. Keep data in this project's own SQLite database.

Node smoke tests pass for registry, verification and approval, cross-tenant denial, module and health role enforcement, medicine dispensing, dispatch history, and public events. Browser verification covered the registry layout and editor on desktop and phone widths without changing the user's draft in the original tab. The design checker has zero failures and its existing file-wide warning for multiple primary buttons across separate views.

Official print forms and assets are pending. Current print previews are built from record fields. GPS and chime/desktop alerts require real device validation. Background alerts depend on an open web tab. Million-record fixture exact lookup was 8.3 ms and a common-term first page plus count was 1.2 s. Git baseline pending an initial commit.
Account reset completed with a dated SQLite backup in data/. There is one local admin. Verified its loopback login, HTTP host restriction, and the unchanged resident password policy. The server was restarted and old sessions ended.
