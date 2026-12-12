# GoldenHour

**Severity Ranking and Hospital Readiness Matching System for Emergency Ambulance Response**

BCA 5th Semester mini project - KLE Technological University, Hubballi.
Theme 3: Search and Ranking System.

> **Academic simulation.** GoldenHour is not connected to 108 or any live emergency
> service. The default database is empty: organisations and patients register themselves,
> and hospitals enter their own data.

---

## Latest build: fleet, routing, casework and accounts

The system no longer ships with demo hospitals, patients, stock or accounts. Every value
comes from the people who own it:

- A hospital registers its organisation and first staff login at `/register`.
- The hospital imports its complete dataset (CSV upload or JSON paste) covering licensed
  beds, free beds, blood units and medicines, then updates or adds individual values.
- A dispatcher registers an account, then registers the ambulance fleet.
- A patient registers with name, age and contact. The portal lets them call an ambulance,
  compare hospitals, pre-book a bed and read blood/organ donation campaign alerts.
- Hospitals confirm or decline pre-bookings and publish donation campaigns from their
  console. No sample patients, bookings or campaigns exist.
- Dispatchers manage the fleet after registration: edit a vehicle and its driver/paramedic
  details, push a live GPS position from the device, retire or reactivate it, and reassign
  an open case without losing its history.
- Dispatch tools add road-based distance and traffic-aware ETA (TomTom when keyed, else
  public OSRM, with an honest straight-line fallback) plus address search with manual
  coordinate entry.
- Case management records a clinical outcome at closure, keeps an append-only status
  timeline and an all-cases activity audit, supports reopening a closed case into the
  queue and reassigning an open one.
- Accounts gain profile editing, email verification, password change and one-hour reset
  links; hospital staff registrations wait for dispatcher approval before signing in.
- Realtime broadcasts use the PostgreSQL Socket.IO adapter, so several API processes
  behind a load balancer all receive the same change signal.

| Capability | Status |
| --- | --- |
| 8 Gate 2 tables, migrations, constraints, indexes | Complete |
| Hospital, dispatcher and patient self-registration | Complete |
| Patient dashboard, ambulance call and hospital comparison | Complete |
| Pre-booking slots, cancellation requests, admission and discharge | Complete |
| Blood/organ donation campaigns + patient read receipts | Complete |
| Targeted campaigns delivered by email, SMS and browser push | Complete |
| Hospital dataset import (CSV + JSON) | Complete |
| Individual bed, blood and medicine entry and removal | Complete |
| Live two-phase ambulance map (to patient / to hospital) | Complete |
| Hospital offer acceptance (accept / decline, release and requeue) | Complete |
| Typed beds (ICU, general, emergency, paediatric, maternity, isolation) + ledger | Complete |
| Fleet registration, editing, crew details, live GPS, deactivation | Complete |
| Road routing, traffic-aware ETA and address search | Complete |
| Clinical outcomes, case reopening, status history and activity audit | Complete |
| Password reset/change, profile editing, email verification, staff approval | Complete |
| PostgreSQL Socket.IO adapter for multi-process realtime | Complete |
| bcrypt login, 8-hour JWT cookie, role guards, logout | Complete |
| Emergency intake with server-side validation | Complete |
| Severity ranking + priority queue | Complete |
| Haversine ambulance search + ETA | Complete |
| Readiness matching (40/40/20) | Complete |
| Transactional assignment and case closure | Complete |
| Socket.IO live updates (PostgreSQL adapter) | Complete |
| Vitest + Supertest suite (98 tests) | Complete |

The original eight Gate 2 tables are unchanged in name and purpose. The patient portal
required new persistence, so this build adds the `PATIENT` role, a nullable
`users.patient_id` link, and five portal tables: `prebooking`, `campaign`,
`campaign_read`, `notification` and `push_subscription`. The role/link CHECK now has a
patient branch; no Gate 2 table was dropped or renamed. Onboarding and imports still write only `hospital`, `users`, `blood_stock`
and `medicine_stock`.

---

## Technology

- **Frontend:** React 18, Vite 6, TypeScript, Tailwind CSS 3, React Router, Axios,
  Recharts, Lucide icons.
- **Backend:** Node.js, Express 4, TypeScript, Prisma 6, `pg`, `bcryptjs`,
  `jsonwebtoken`, `cookie-parser`, `helmet`, `tsx`.
- **Database:** PostgreSQL (bundled 18.6 binaries for local demos; any 13+ server works).
- **Realtime:** Socket.IO 4.8 with `@socket.io/postgres-adapter`, authenticated by the
  same session cookie.
- **Testing:** Vitest 5, Supertest 7, an isolated `goldenhour_test` database.

## Getting started (empty system)

```bash
npm install
cp .env.example .env      # set JWT_SECRET
npm run db:setup          # init cluster, migrate - no demo data
npm run dev               # API :4000 + web :3000
```

Then:

1. Open `http://localhost:3000/register`, choose **Hospital**, and enter the hospital name,
   map coordinates, licensed beds and the first staff username/password. The staff account
   is created as **PENDING**; a dispatcher approves it under **Staff approvals** before the
   first sign-in.
2. Open **Import dataset** in the hospital sidebar. Upload a CSV or paste JSON with beds,
   blood groups and medicines (template buttons are on the page). The import replaces the
   current dataset in one transaction.
3. After the first import, **Beds & resources** lets you change free beds, update any
   blood group or medicine, and add a new medicine or blood group individually.
4. Register a **Dispatcher** account from the same page, then open **Ambulance fleet** and
   add each vehicle (registration number, coordinates, status). Only ACTIVE, AVAILABLE
   vehicles are searched.
5. Dispatchers open **Staff approvals** to approve the hospital's first staff account, then
   register emergencies; queue, matching, assignment and closure work as before. Closing a
   case records its clinical outcome; **Case management** reopens, reassigns and shows the
   timeline.
6. Open **Patient portal** on the landing page, register a patient, then use **Call an
   ambulance**, **Hospitals** and **Notifications**. Your patient ID is generated by the
   server and is the only identity attached to calls and pre-bookings.
7. In the hospital console, use **Pre-bookings** to confirm or decline patient requests
   and **Donation campaigns** to publish blood or organ donation camps to all patients or
   only those in a city or with a blood group, by email, SMS and browser push. Confirming
   a pre-booking reserves one free bed; cancelling returns it.

**Optional presentation data:** `npm run db:seed:demo` loads the old sample hospitals,
accounts, fleet and requests (documented below) for rehearsing the scripted demo. It is
never loaded by `db:setup`.

## Registration and onboarding

```
POST /api/auth/register/hospital     (public)
POST /api/auth/register/dispatcher   (public)
POST /api/auth/register/patient      (public)
```

- Passwords are hashed with bcrypt; usernames are unique and validated (3-60 chars).
- A hospital registration creates the hospital and its first HOSPITAL user in one
  transaction and starts with **0 free beds and no stock**. The staff login is created as
  `PENDING` and no session cookie is issued: a dispatcher must approve it first. The
  hospital ID is generated by the server (`HOSP-XXXXXX`), never chosen by the client.
- A dispatcher registration creates a DISPATCHER user with no hospital link.
- A patient registration creates a `patient` row (name, age, 10-digit contact) and its
  PATIENT login in one transaction. The patient ID (`PAT-XXXXXXXX`) is generated by the
  server; identity on every portal call comes from the session, never the request body.
- The database CHECK constraint enforces the role/link relationship: PATIENT users need a
  `patient_id` and no `hospital_id`, and staff roles need the reverse.

## Hospital dataset import

```
POST /api/hospital/resources/import   (hospital staff, own hospital)
```

JSON body (the CSV template maps to the same structure):

```json
{
  "totalBeds": 120,
  "freeBeds": 8,
  "bloodStock": [{ "group": "O+", "units": 6 }],
  "medicineStock": [{ "medicine": "Adrenaline", "units": 25 }]
}
```

- The dataset is **authoritative**: blood groups and medicines not present are removed.
  One locked transaction updates beds and replaces both stock lists, so a failed row
  changes nothing.
- Validation: 1-20,000 total beds, free beds within the total, units 0-9999, the eight
  standard blood groups, unique groups/medicines, medicine names 3-80 characters, at most
  8 blood groups and 50 medicines.
- CSV format is `type,name,value`:
  `beds,total`, `beds,free`, `blood,O+`, `medicine,Adrenaline`. The page parses the file
  locally and sends the same JSON; the template is downloadable from the import page.

### Individual updates

```
PATCH /api/hospital/resources        (hospital staff, own hospital)
```

Accepts any combination of `totalBeds`, `freeBeds`, `bloodStock`, `medicineStock`. A
medicine name that is not tracked yet is **created**; an existing name is updated
case-insensitively. A blood group is upserted. `totalBeds` is the licensed capacity
(1-20000) and can be raised or lowered, but never below the free beds the hospital
currently has; free beds are checked against the resulting licensed total.

Each stock row carries a `minimum` safety threshold (0-9999; omitted rows keep their
current value) and may send `units`, `minimum`, or both. A **unit** change writes an
append-only stock movement with the previous and new count. Send `reason`
(`RESTOCK`, `USAGE` or `CORRECTION`, default `CORRECTION`) and an optional `note`
(up to 300 characters) to explain it. A threshold-only edit is audited without
inventing a stock movement.

### Individual removal

```
DELETE /api/hospital/resources/blood/:group         (hospital staff, own hospital)
DELETE /api/hospital/resources/medicine/:medicine   (hospital staff, own hospital)
```

Stops tracking one blood group or medicine without re-importing the dataset. The delete
runs in a transaction that locks the hospital row, is scoped to the session's hospital,
and returns 404 when the row is not tracked; medicine names match case-insensitively.
Readiness matching treats a removed row as not in stock on the next match. The
removal is kept in the stock ledger (delta to 0) and the audit log.

### Low-stock alerts and stock history

`GET /api/hospital/resources` returns every tracked row with its `minimum` and an
`alerts` list of the rows at or below that threshold, including the shortfall. A
threshold of 0 disables the warning for that row. New rows start with the blood-group
or medicine default (for example O+ 10 units, other medicines 10 units).

```
GET /api/hospital/resources/history?limit=30   (hospital staff, own hospital)
```

Returns the newest stock movements (before/after counts, delta, reason, note and the
staff username) and audit entries (action, detail and staff username) for the
session's hospital. `limit` is 1-100 and defaults to 30. Unit edits, threshold edits,
dataset imports and removals are all recorded; the history is append-only and scoped
to the hospital in the session.

## Typed beds and bed tracking

```
GET   /api/hospital/beds                  (hospital staff)
POST  /api/hospital/beds                  (hospital staff; { bedType, count, note? })
PATCH /api/hospital/beds/:bedType         (hospital staff; { totalBeds?, freeBeds?, note? })
```

Every hospital tracks capacity by category: **GENERAL**, **ICU**, **EMERGENCY**,
**PEDIATRIC**, **MATERNITY** and **ISOLATION**. Registration and a full dataset import
create the GENERAL pool; staff add the other categories from **Beds & resources** with a
count and optional note. Adding 4 ICU beds raises both the typed row and the hospital's
aggregate capacity in the same transaction, so readiness matching sees the new beds
immediately.

`hospital_bed` stores the current total/free count per category. `bed_movement` is an
append-only ledger of every change: staff additions, capacity/occupancy corrections,
dataset imports, and dispatch or pre-booking reservations/releases (with the request or
pre-booking reference). The **Bed types & tracking** card shows total/free/occupied,
occupancy percentage and the newest ledger rows, with +/- controls to mark a bed occupied
or free.

Emergency intake and the patient ambulance call can request a bed category. Assignment
reserves the requested category when it has capacity, otherwise GENERAL or the emptiest
category, records the category actually reserved on the assignment, and returns it to
that same pool on closure or reassignment. The legacy aggregate bed form still works: it
adjusts the GENERAL pool so the typed rows always sum to the hospital totals.

## Fleet

```
GET   /api/ambulances                     (dispatcher)
POST  /api/ambulances                     (dispatcher)
PATCH /api/ambulances/:ambulanceId        (dispatcher)
PATCH /api/ambulances/:ambulanceId/location (dispatcher)
```

The fleet starts empty. Registration numbers must match the Gate 2 format
(`KA-25-AB-4821`), coordinates must be valid, and the status may be AVAILABLE, BUSY or
OFFLINE (default AVAILABLE). The search endpoint only fetches **active** AVAILABLE
vehicles and reports retired ones under `excluded.INACTIVE`.

`PATCH` edits the registration number, status, position and the crew (driver name/phone,
paramedic name/phone). `active: false` retires a vehicle without deleting its history; a
vehicle holding an open case must be reassigned or closed first. `PATCH .../location`
accepts the device's GPS fix and stamps `lastLocationAt`, which the fleet page shows next
to the vehicle. The fleet page has **Edit**, **GPS** (send this device's position) and
**Deactivate/Reactivate** actions, and every write is server-validated.

## Patient portal

```
GET  /api/patient/overview              (patient)
GET  /api/patient/hospitals             (patient)
GET  /api/patient/requests              (patient)
POST /api/patient/requests              (patient)
GET  /api/patient/prebookings           (patient)
POST /api/patient/prebookings           (patient)
PATCH /api/patient/prebookings/:id/cancel (patient)
GET  /api/patient/campaigns             (patient)
POST /api/patient/campaigns/:id/read    (patient)
POST /api/patient/campaigns/read-all    (patient)
GET/PATCH /api/patient/profile          (patient; email, city, blood group, channels)
GET  /api/patient/push/public-key       (patient; VAPID application server key)
POST/DELETE /api/patient/push/subscriptions (patient; browser push endpoint)
```

- **Call an ambulance** creates a normal QUEUED `emergency_request` with the patient's
  own `patient_id` and user as `raised_by`. Dispatchers see it in the same priority queue
  as any other call; severity ranking, ambulance search and hospital matching are
  unchanged.
- **Check hospitals** lists every hospital with its live free beds, blood groups and
  medicine count. A patient can only pre-book an accepting hospital (free beds > 0).
- **Pre-booking** reserves a one-hour, on-the-hour slot. It starts PENDING and does not
  consume a bed. Hospital staff confirm or decline. Confirming locks the hospital row,
  requires a free bed and decrements it; declining changes nothing.
- **Cancellation requests:** cancelling a PENDING booking is immediate (no bed was
  reserved). Cancelling a CONFIRMED booking becomes a request - the bed stays reserved
  until hospital staff approve it (bed returned, clamped at capacity) or reject it (the
  booking returns to CONFIRMED). The patient's reason is stored and shown to the hospital.
- **Admission and discharge:** staff admit a confirmed patient (the reserved bed becomes
  occupied) and discharge them later, which releases the bed back to the hospital.
- Every transition is validated against the current status, runs in one transaction that
  locks the pre-booking row, and patients only ever see and act on their own bookings.
- **Notifications** are hospital-published campaigns of type `BLOOD_DONATION` or
  `ORGAN_DONATION`. Patient read receipts live in `campaign_read`, so unread counts and
  the `Mark all read` action are per patient.
- **Targeting:** a campaign is for `ALL`, `CITY` or `BLOOD_GROUP` patients. Targeted
  campaigns appear only in the feed of matching patients and are only delivered to them.
  Patients set their city, blood group, email and per-channel preferences under
  **Notifications → Delivery settings**; both fields are optional.
- **Delivery:** the hospital picks any of `EMAIL`, `SMS` and `PUSH`. Every (patient,
  channel) attempt is stored in `notification` with status `SENT`, `SKIPPED` (no
  provider, missing address, no push subscription, patient opted out) or `FAILED`, and
  the hospital sees the breakdown in the campaign delivery report. SMS goes to the
  patient's registered contact number; email needs an address; push needs a browser
  subscription enabled by the patient. A patient who unticks a channel is never sent to
  on that channel.

Hospital staff endpoints:

```
GET   /api/hospital/prebookings          (hospital, own hospital)
PATCH /api/hospital/prebookings/:id      (hospital action, see below)
GET   /api/hospital/campaigns            (hospital, own hospital)
POST  /api/hospital/campaigns            (hospital; audience, channels)
GET   /api/hospital/campaigns/:id/delivery (hospital, own hospital)
```

`POST /api/hospital/campaigns` accepts `audience` (`ALL` | `CITY` | `BLOOD_GROUP`, default
`ALL`), `audienceValue` (city name or blood group, required for the targeted audiences)
and `channels` (subset of `EMAIL`, `SMS`, `PUSH`; default all three, never empty). The
response includes a `delivery` summary. `GET /api/hospital/campaigns/:id/delivery`
returns the per-channel counts and the latest delivery rows (patient, masked destination,
provider, status and skip/failure detail).

`PATCH /api/hospital/prebookings/:id` takes `{ "action": "..." }` with one of
`CONFIRM`, `DECLINE`, `ADMIT`, `DISCHARGE`, `APPROVE_CANCELLATION` or
`REJECT_CANCELLATION` (`{ "status": "CONFIRMED" | "DECLINED" }` is still accepted).
Allowed transitions:

| From | Action | To | Bed effect |
| --- | --- | --- | --- |
| PENDING | CONFIRM | CONFIRMED | reserves one free bed |
| PENDING | DECLINE | DECLINED | none |
| PENDING | patient cancel | CANCELLED | none |
| CONFIRMED | ADMIT | ADMITTED | none (bed already reserved) |
| CONFIRMED | patient cancel | CANCEL_REQUESTED | none until approved |
| CANCEL_REQUESTED | APPROVE_CANCELLATION | CANCELLED | releases the bed |
| CANCEL_REQUESTED | REJECT_CANCELLATION | CONFIRMED | keeps the bed |
| ADMITTED | DISCHARGE | DISCHARGED | releases the bed |

Any other transition returns 409 `INVALID_TRANSITION`.

## Severity ranking

```
priorityScore = severityWeight × 1000 + min(waitingMinutes, 999)
CRITICAL 4   HIGH 3   MEDIUM 2   LOW 1
```

Severity can never be overtaken by waiting; inside a severity the longest wait is first;
ties use the older `created_at`, then the request ID. Only QUEUED calls are ranked;
assigned calls are listed separately.

## Ambulance search

`GET /api/ambulances/search?requestId=` (or `?lat=&lon=`) computes Haversine distance to
every AVAILABLE ambulance, nearest first, with
`ETA = max(3, round(km / 35 × 60))` minutes at a documented 35 km/h average.

## Hospital readiness

Eligibility is at least one free bed. Score = blood 40 + medicine 40 + nearness 20.
Blood/medicine award full points when in stock or not required; nearness is
`20 × max(0, 1 − d/25)` on Haversine kilometres. Missing requirements set `partialFlag`.

## Assignment and closure

`POST /api/assignments` locks the request, ambulance and hospital rows in one transaction,
recomputes readiness, writes the assignment, sets the ambulance BUSY, marks the request
ASSIGNED and decrements free beds. `POST /api/assignments/:id/close` reverses it: closes
the assignment, marks the request CLOSED, returns a BUSY ambulance to AVAILABLE and
restores the bed (clamped at total capacity). The close body may carry
`outcome` (`TREATED_DISCHARGED`, `ADMITTED`, `TRANSFERRED`, `DECEASED`, `CANCELLED`) and
`outcomeNotes`; both are copied to the request and the assignment and appended to the case
timeline.

## Case management and audit

```
GET  /api/emergency-requests/:requestId/history   (dispatcher)
POST /api/emergency-requests/:requestId/reopen    (dispatcher)
PATCH /api/assignments/:assignmentId/reassign     (dispatcher)
GET  /api/cases/activity?limit=                  (dispatcher)
```

- `history` returns the request, every assignment episode (including replaced and closed
  ones) and the append-only `case_event` timeline: CREATED, ASSIGNED, REASSIGNED, CLOSED,
  REOPENED and OUTCOME_RECORDED, each with actor and timestamp.
- `reopen` returns a CLOSED case to QUEUED, clears the live outcome, increments
  `reopenedCount` and keeps the previous outcome in the timeline.
- `reassign` releases the current ambulance/bed and reserves replacements in one
  transaction, closes the old episode as `REASSIGNED`, and links the new episode with
  `reassignedFromId`. At most one open episode exists per request, enforced by a partial
  unique index.
- `activity` is the newest-events feed across every case, used by the Case management page.

## Routing and address search

```
GET /api/dispatch/route?fromLat=&fromLon=&toLat=&toLon=   (dispatcher)
GET /api/dispatch/geocode?q=                              (dispatcher)
```

Routes prefer **TomTom** with live traffic when `TOMTOM_API_KEY` is set, then the keyless
public **OSRM** router, then a straight-line fallback at 35 km/h. The response names its
`source` and whether traffic was available, so the console never presents a fallback as a
road route. Address search uses public Nominatim with a 24-hour in-process cache, a
User-Agent and a clear 503 when the geocoder is unreachable; typing coordinates by hand is
always available.

## Accounts and approvals

```
POST  /api/auth/forgot-password          (public)
POST  /api/auth/reset-password           (public)
GET/PATCH /api/account                   (signed in)
POST  /api/account/change-password       (signed in)
POST  /api/account/email/verification    (signed in)
POST  /api/account/email/verify          (signed in)
GET   /api/admin/staff                   (dispatcher)
PATCH /api/admin/staff/:userId           (dispatcher; APPROVE or REJECT + reason)
```

Reset and verification tokens are random 32-byte values stored only as SHA-256 hashes,
expire after one hour and are single-use; issuing a new token invalidates the older ones
and changing the password revokes outstanding reset links. Without an email provider the
API reports the delivery as `SKIPPED`; outside production it also returns a `devToken` so
the flow can be completed locally. A hospital staff login stays `PENDING` (403
`ACCOUNT_PENDING`) until a dispatcher approves it, and `REJECTED` accounts cannot sign in.

## Live ambulance tracking

```
GET   /api/tracking/:requestId                          (patient, hospital or dispatcher)
POST  /api/assignments/:assignmentId/pickup              (dispatcher; patient on board)
PATCH /api/hospital/incoming/:assignmentId/decision      (hospital; ACCEPT or DECLINE)
```

A patient sees a full dark mission map for their active assigned call: the ambulance's
latest GPS position, the red road route, remaining distance, ETA, traffic delay, crew and
bed category. Hospital staff see a live ETA and "to patient / to hospital" on each
responsive incoming-patient card; **View live map** expands the same panel. The ETA is
computed on the server from the ambulance's current position to the current destination
(road router when available, straight-line fallback labelled honestly).

### Call → notification → acceptance

1. A patient submits a call. `POST /api/patient/requests` writes the QUEUED request and
   emits `emergency:created` over Socket.IO, so the dispatcher queue and hospital
   dashboards refresh immediately instead of waiting for the next poll.
2. Hospital dashboards also list **Calls waiting for dispatch** with severity, area,
   distance and requirements, so the receiving side knows a call exists before it is
   offered.
3. The dispatcher assigns an ambulance and hospital. The assignment is created as a
   **PENDING offer**, reserves the ambulance and bed, and appears on the hospital's
   incoming cards with **Accept patient** and **Decline** buttons.
4. Accepting records `hospital_decision = ACCEPTED` and a `HOSPITAL_ACCEPTED` case event;
   the patient, dispatcher and hospital screens refresh over realtime. Pickup is blocked
   until the hospital has accepted.
5. Declining records `HOSPITAL_DECLINED`, releases the ambulance and reserved bed, closes
   the episode as `DECLINED` and returns the request to `QUEUED`, where the dispatcher can
   offer it to another hospital. Declining is refused once the patient is on board.

Every decision is scoped to the hospital in the session; staff cannot answer another
hospital's offer. The decision is written once, and repeated accepts are idempotent.

The mission has two legs. It starts as **TO_PATIENT** after dispatch. When the crew reports
the patient on board, the dispatcher presses **Patient picked up** on the assignment desk;
this writes `assignment.pickup_at`, appends a `PICKED_UP` case event, and every open
tracker switches to **TO_HOSPITAL**, routing to the receiving hospital. Closing the case
marks the mission complete. Access is scoped: a patient can track only their own calls and
hospital staff only patients assigned to their hospital (session identity, never a URL
parameter).

## Live updates

Socket.IO at `/socket.io` verifies the session cookie during the handshake and broadcasts
only an entity/action signal after a write. Clients refetch through their role-guarded
REST endpoints; a 20-second poll remains as fallback. Events cover emergency creation,
assignment, closure, fleet, case and account changes.

Broadcasts use the **PostgreSQL adapter** (`socket_io_attachments` table) by default, so
multiple API processes behind a load balancer receive the same signal through
LISTEN/NOTIFY. Set `REALTIME_ADAPTER=memory` only for a single-process deployment; the
startup log and `realtime:ready` event name the active adapter.

## Security

bcrypt hashes, 8-hour HS256 JWT in an HttpOnly SameSite cookie, role guards that re-read
the user from PostgreSQL, login throttling after five failures, server-side validation on
every write, hospital scoping from the session (never a URL parameter), and Gate 2 CHECK
constraints as the final backstop.

## Notification providers

All three outbound channels are optional; the in-app feed always works and every attempt
is recorded either way.

| Channel | Provider | What the recipient needs |
| --- | --- | --- |
| `EMAIL` | Resend REST API | An email address in Delivery settings |
| `SMS` | Twilio REST API | The registered 10-digit contact number (prefixed with `NOTIFY_SMS_COUNTRY_CODE`) |
| `PUSH` | Web Push (VAPID + service worker) | To press **Enable push** in Delivery settings |

Generate persistent VAPID keys with:

```bash
node -e "console.log(require('web-push').generateVAPIDKeys())"
```

and put the printed `publicKey` / `privateKey` in `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`.
Without them the API generates a development pair at boot. The service worker
(`client/public/sw.js`) shows the notification and focuses `/patient/notifications` when
clicked. Provider errors and skip reasons appear in the hospital's delivery report.

## Blood banks and shortage alerts

When blood runs short, hospital staff can call a nearby blood bank, text it from the
portal, and ask every registered patient for help — without waiting for a donor to walk in.

**Directory.** `GET /api/hospital/blood/banks` returns every saved blood bank sorted by
straight-line (Haversine) distance from the hospital's own coordinates. Each row includes
the phone number, address, city, notes and distance in km, so staff can always dial
directly. `POST /api/hospital/blood/banks` saves a bank (name, phone, address, city, lat,
lon, optional notes); only the hospital that added it can `DELETE` it. The directory is
shared, so a bank added by one hospital is visible — and callable — by every hospital.

**SMS outreach.** `POST /api/hospital/blood/banks/:id/sms` with
`{ "bloodGroup": "O-", "unitsNeeded": 2, "note": "..." }` texts the bank through the
configured Twilio account and records the attempt in `blood_bank_outreach`. When SMS is
not configured the attempt is stored as `SKIPPED` and the response names the phone number
to call, so the feature never fails silently.

**Shortage alert.** `POST /api/hospital/blood/requests` with
`{ "bloodGroup", "unitsNeeded", "note", "channels" }` creates an OPEN request and
notifies **every registered patient, whatever their blood group** — in-app plus the
selected channels. Patients see it under Notifications → *Blood needed now* and answer
with `POST /api/patient/blood/requests/:id/respond`
(`{ "status": "ON_MY_WAY" | "CANCELLED", "note" }`). The hospital's donor list shows the
name, blood group, city, contact number and note for everyone on the way. Staff close a
fulfilled alert with `PATCH /api/hospital/blood/requests/:id` `{ "action": "CLOSE" }`;
an alert is scoped to the session's hospital, and a closed alert stops accepting replies.

Delivery fan-out is bounded: at most 8 recipients are contacted concurrently, and each
patient's browser push subscriptions are sent 4 at a time, so an alert to hundreds of
patients cannot open an unbounded number of provider requests.

## Tests

```bash
npm test
```

- 36 ranking/readiness/geo/validation unit cases, 60 API integration tests and 2 client
  tests: **98 total**.
- The test database (`goldenhour_test`) is dropped, recreated and migrated empty on every
  run; the API suite registers its own hospitals, dispatcher, patients, dataset and fleet,
  then exercises patient calls, pre-booking bed accounting, campaign read receipts,
  audience targeting, channel opt-out, delivery records and push subscriptions. It also
  covers fleet editing/deactivation, pending staff approval, outcomes, case history,
  reopening, reassignment, account profile/password/reset/verification, routing
  validation, typed beds, occupancy corrections, dispatch bed reservation/release and
two-phase live tracking with patient/hospital scoping. No provider credentials are needed: unconfigured channels are asserted as
  `SKIPPED`, and routing never calls an external provider under test. The development
  database is never touched.
- `node server/scripts/realtime-check.cjs` verifies the socket handshake and closure
  paths; it expects the optional demo data.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start database if needed, API and web |
| `npm run db:setup` | Initialise cluster, migrate, write no demo data |
| `npm run db:seed:demo` | Optional old demo dataset for rehearsals |
| `npm run db:up` / `db:down` / `db:reset` | Start / stop / remove the local cluster |
| `npm run db:migrate` | Apply migrations |
| `npm run db:report` | Schema, constraints and rejection demos |
| `npm test` | Unit, API and client tests (PostgreSQL required) |
| `npm run typecheck` | App and test TypeScript projects |
| `npm run build` | Production build |

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | API port |
| `CLIENT_ORIGIN` | `http://localhost:3000` | CORS origin |
| `DATABASE_URL` | local PostgreSQL URL | Prisma connection string |
| `JWT_SECRET` | development fallback | Session signing secret |
| `SESSION_HOURS` | `8` | Session lifetime |
| `SESSION_COOKIE_NAME` | `gh_session` | Cookie name |
| `NODE_ENV` | `development` | Secure cookies / stricter errors |
| `RESEND_API_KEY`, `NOTIFY_EMAIL_FROM` | unset | Email channel; unset means `EMAIL_NOT_CONFIGURED` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | unset | SMS channel; unset means `SMS_NOT_CONFIGURED` |
| `NOTIFY_SMS_COUNTRY_CODE` | `+91` | Prefix added to a 10-digit patient contact |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | generated per process | Browser push identity and contact |
| `TOMTOM_API_KEY` | unset | Traffic-aware road routing; unset falls back to OSRM |
| `ROUTING_ENABLED` | `true` | Set `false` to force straight-line estimates |
| `ROUTING_BASE_URL` | `https://router.project-osrm.org` | OSRM-compatible routing base URL |
| `GEOCODER_BASE_URL` | `https://nominatim.openstreetmap.org` | Nominatim-compatible address search base URL |
| `REALTIME_ADAPTER` | `postgres` | `memory` forces the single-process Socket.IO adapter |

## API endpoints

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api` , `/api/health` , `/api/public/summary` | public |
| POST | `/api/auth/register/hospital` | public |
| POST | `/api/auth/register/dispatcher` | public |
| POST | `/api/auth/register/patient` | public |
| POST | `/api/auth/login` , `/api/auth/logout` | public |
| POST | `/api/auth/forgot-password` , `/api/auth/reset-password` | public |
| GET | `/api/auth/me` | signed in |
| GET/PATCH | `/api/account` | signed in |
| POST | `/api/account/change-password`, `/api/account/email/verification`, `/api/account/email/verify` | signed in |
| GET | `/api/admin/staff` | dispatcher |
| PATCH | `/api/admin/staff/:userId` | dispatcher |
| GET | `/api/dashboard/dispatcher` | dispatcher |
| GET | `/api/dashboard/hospital` | hospital staff |
| GET | `/api/database/overview` | dispatcher |
| POST/GET | `/api/emergency-requests` | dispatcher |
| GET | `/api/queue` | dispatcher |
| GET | `/api/ambulances` , `/api/ambulances/search` | dispatcher |
| POST | `/api/ambulances` | dispatcher |
| PATCH | `/api/ambulances/:ambulanceId` , `/api/ambulances/:ambulanceId/location` | dispatcher |
| GET | `/api/dispatch/route` , `/api/dispatch/geocode` | dispatcher |
| GET | `/api/emergency-requests/:requestId/history` , `/api/cases/activity` | dispatcher |
| POST | `/api/emergency-requests/:requestId/reopen` | dispatcher |
| PATCH | `/api/assignments/:assignmentId/reassign` | dispatcher |
| POST | `/api/assignments/:assignmentId/pickup` | dispatcher |
| GET | `/api/tracking/:requestId` | patient / hospital / dispatcher |
| PATCH | `/api/hospital/incoming/:assignmentId/decision` | hospital staff |
| GET | `/api/hospitals/match?requestId=` | dispatcher |
| POST/GET | `/api/assignments` | dispatcher |
| POST | `/api/assignments/:assignmentId/close` | dispatcher |
| GET/PATCH | `/api/hospital/resources` | hospital staff |
| GET | `/api/hospital/resources/history` | hospital staff |
| GET/POST | `/api/hospital/beds` | hospital staff |
| PATCH | `/api/hospital/beds/:bedType` | hospital staff |
| POST | `/api/hospital/resources/import` | hospital staff |
| DELETE | `/api/hospital/resources/blood/:group`, `/api/hospital/resources/medicine/:medicine` | hospital staff |
| GET/POST | `/api/patient/prebookings` | patient |
| PATCH | `/api/patient/prebookings/:id/cancel` | patient |
| GET/POST | `/api/patient/requests` | patient |
| GET | `/api/patient/hospitals` , `/api/patient/overview` | patient |
| GET | `/api/patient/campaigns` | patient |
| POST | `/api/patient/campaigns/:id/read` , `/api/patient/campaigns/read-all` | patient |
| GET/PATCH | `/api/patient/profile` | patient |
| GET | `/api/patient/push/public-key` | patient |
| POST/DELETE | `/api/patient/push/subscriptions` | patient |
| GET | `/api/hospital/prebookings` | hospital staff |
| PATCH | `/api/hospital/prebookings/:id` | hospital staff |
| GET/POST | `/api/hospital/campaigns` | hospital staff |
| GET | `/api/hospital/campaigns/:id/delivery` | hospital staff |
| GET/POST | `/api/hospital/blood/banks` | hospital staff |
| DELETE | `/api/hospital/blood/banks/:id` | hospital staff |
| POST | `/api/hospital/blood/banks/:id/sms` | hospital staff |
| GET/POST | `/api/hospital/blood/requests` | hospital staff |
| PATCH | `/api/hospital/blood/requests/:id` (CLOSE) | hospital staff |
| GET | `/api/patient/blood/requests` | patient |
| POST | `/api/patient/blood/requests/:id/respond` | patient |
| WS | `/socket.io` | authenticated session |

## Pages

| Page | Route | Access |
| --- | --- | --- |
| Landing | `/` | public |
| Login / Register | `/login`, `/register` | public |
| Dispatcher command center | `/dispatcher` | DISPATCHER |
| Register emergency | `/dispatcher/emergency/new` | DISPATCHER |
| Priority queue | `/dispatcher/queue` | DISPATCHER |
| Ambulance search | `/dispatcher/ambulances` | DISPATCHER |
| Ambulance fleet | `/dispatcher/fleet` | DISPATCHER |
| Hospital matching | `/dispatcher/hospitals` | DISPATCHER |
| Assignment desk | `/dispatcher/assignments` | DISPATCHER |
| Case management | `/dispatcher/cases` | DISPATCHER |
| Routing & ETA | `/dispatcher/routing` | DISPATCHER |
| Staff approvals | `/dispatcher/approvals` | DISPATCHER |
| My account | `/account` | any signed-in role |
| Forgot / reset password | `/forgot-password`, `/reset-password` | public |
| Hospital dashboard | `/hospital` | HOSPITAL |
| Beds & resources | `/hospital/resources` | HOSPITAL |
| Import dataset | `/hospital/import` | HOSPITAL |
| Pre-bookings | `/hospital/prebookings` | HOSPITAL |
| Donation campaigns | `/hospital/campaigns` | HOSPITAL |
| Blood bank & shortage | `/hospital/blood` | HOSPITAL |
| Patient dashboard | `/patient` | PATIENT |
| Call an ambulance | `/patient/ambulance` | PATIENT |
| Hospitals & pre-booking | `/patient/hospitals` | PATIENT |
| Notifications | `/patient/notifications` | PATIENT |

## Optional demo dataset

`npm run db:seed:demo` loads five hospitals, ten ambulances, twelve requests and the demo
accounts used by `PRESENTATION_SCRIPT.md`:

| Role | Username | Password |
| --- | --- | --- |
| Dispatcher | `dispatch.ops`, `dispatch.night` | `GoldenHour@123` |
| Hospital staff | `kims.staff`, `sdm.staff`, `vgh.staff`, `lifecare.staff`, `city.staff` | `Hospital@123` |

This is sample data for presentations only; it is not loaded by default and is removed by
`npm run db:reset` / `db:setup`.

## Known limitations

1. The import replaces the dataset; there is no merge mode or editable snapshot, but
   every import and unit change is kept in the stock ledger and audit log.
2. Free beds are declared by staff, not derived from admissions or discharges.
3. Blood and medicine readiness is binary "at least one unit"; quantities drive the
   low-stock alerts, movement ledger and audit log, not the readiness score.
4. Routing calls public OSRM/Nominatim services unless a TomTom key is set; when they are
   unreachable the console labels the straight-line fallback and still allows manual
   coordinates. There is no offline routing engine.
5. Bed occupancy is manual/operational: dispatch and pre-bookings reserve and release
   beds automatically, but admissions and discharges are not integrated with an ADT
   system. A full dataset import resets the typed breakdown to one GENERAL pool, so add
   ICU/specialty counts again after re-importing totals.
5. Live GPS is a point-in-time device position pushed by the fleet page, not a continuous
   tracker; the vehicle page shows the last recorded time.
6. Account emails need Resend credentials; without them the reset/verification token is
   returned as a development `devToken` outside production instead of being emailed.
7. Ambulance movement is the latest GPS point pushed by the fleet screen, not continuous
   telemetry; the map shows how old that fix is. The switch to the hospital leg is a
   dispatcher action ("Patient picked up"), and the map is a schematic road drawing rather
   than a tile basemap.
7. Dispatcher approval covers hospital staff; patient and dispatcher registrations are
   auto-approved for this academic project.
9. A pre-booking reserves one bed for a one-hour slot but is not tied to a specific
   physical bed; there is no automatic expiry or no-show handling if the patient never
   arrives.
10. Email and SMS need Resend/Twilio credentials and a verified sender/number; without
    them those channels are recorded as `SKIPPED`, not sent. Browser push needs the patient
    to enable it and VAPID keys in `.env` (otherwise a development pair is generated per
    process and existing subscriptions expire on restart). Delivery runs inline while the
    publish request is open, to at most 500 matching patients, and campaigns are still not
    editable after publishing.
10. Patient-raised calls cannot be cancelled by the patient; a dispatcher closes the case.
11. The bundled PostgreSQL is a development convenience.
