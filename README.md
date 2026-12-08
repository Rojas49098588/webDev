# Smart Children

A React website (Vite) with an Express + MySQL back end in `server/`.

## First-time setup

You need Node 20+ and MySQL 8 running on your machine.

```bash
npm install                 # website
cd server
npm install                 # API
cp .env.example .env        # then fill in DB_USER, DB_PASSWORD, DATA_KEY and RESEND_API_KEY
npm run make-key            # prints a DATA_KEY to paste into .env
npm run db:reset            # creates the smart_children database with admin only
```

`db:reset` erases everything in `DB_NAME` and creates only the admin account.
Add `--empty` to load the demo accounts and full fixture (children, account
requests, child requests, attendance, and payments) for testing:

```bash
npm run db:reset -- --empty
```

To load the class test data on top of the demo data, set
`IMPORT_TEMP_PASSWORD` in `server/.env` and run:

```bash
npm run db:import -- "../../TestData.xlsx"
# add --include-under-2 to also load the four children who are under 2
```
*Note- if you're gabby, do: npm run db:import -- "..\TestData.xlsx"

It writes `server/import-report.txt` with every fix it made and the
usernames it created. Imported accounts sign in with `IMPORT_TEMP_PASSWORD`
and must change it.

<!-- Resend:To send all of the app's email to one tester, set `TEST_EMAIL` in
`server/.env` before running `db:reset` and `db:import`: every account,
authorized caretaker and account request they create gets that one address.
Accounts may share an email address; everyone signs in with a username. -->

## Running it

Two terminals:

```bash
cd server && npm run dev    # API on http://localhost:3001
npm run dev                 # website on http://localhost:5173 (forwards /api to the API)
```

Until real email is set up, sign-in codes and temporary passwords are
printed in the API terminal instead of being emailed.

To run both as one site: `npm run build`, then `cd server && npm start`, and
open http://localhost:3001.

## Demo accounts (`--empty` only)

All of them must choose a new password at first sign-in.

| Role | Username | Password |
| --- | --- | --- |
| Admin | `admin` | `Admin123` |
| Staff | `treed08` | `Staff123!` |
| Caretaker (primary for Alex and Emma Doe) | `jdoe15` | `Caretaker123!` |
| Caretaker (only authorized for Alex, so sees no children) | `dmiller99` | `Secondary123!` |

Test card: `4242 4242 4242 4242`, any future MM/YY, any 3-digit CVV. A card
ending in `0002` (for example `4000 0000 0000 0002`) is always declined.
