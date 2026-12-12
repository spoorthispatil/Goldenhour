# GoldenHour - Four-Person Presentation Script

**Project:** GoldenHour - Severity Ranking and Hospital Readiness Matching System
**Course:** BCA 5th Semester mini project, KLE Technological University, Hubballi
**Theme:** 3 - Search and Ranking System
**Format:** live demo, four speakers, ~12 minutes + 3 minutes Q&A

Replace `[P1]`-`[P4]` with the four names before printing. Every `SAY` line is written to be
spoken as-is; every `DO` line is a click or a command.

---

## Cast and running order

| Time | Speaker | Segment | Screen |
| --- | --- | --- | --- |
| 0:00 - 2:45 | P1 | Problem, scope, architecture, database | Landing page, terminal |
| 2:45 - 5:45 | P2 | Login, roles, emergency intake | Login, dashboard, register form |
| 5:45 - 8:30 | P3 | Severity ranking and ambulance search | Queue board, ambulance search, terminal |
| 8:30 - 11:45 | P4 | Readiness, resources, assignment, live updates, closure, tests | Hospital matching, resources, assignment desk |
| 11:45 - 14:00 | All | Q&A - the owner of each area answers | - |

**Rule for the team:** only the current speaker touches the keyboard. The next speaker
stands to the side and takes over only after hearing the handover line.

---

## Before you present (15 minutes early)

1. Start everything with the **optional demo dataset** (the system itself starts empty
   and uses self-registration):

   ```bash
   npm run db:seed:demo   # sample data for this scripted demo only
   npm run dev
   ```

   Wait for `API listening` and the Vite URL. If the database was stopped:
   `npm run db:up`. The demo seed gives exactly 12 requests, 6 queued, 4 in progress,
   5 available ambulances and 91 free beds. Without it, register a hospital at
   `/register`, import a dataset and add a fleet - the product flow.
2. Open these tabs in order and leave them loaded:
   - `http://localhost:3000/` (landing)
   - `http://localhost:3000/login`
   - `http://localhost:3000/dispatcher` (after a test sign-in)
   - `http://localhost:3000/dispatcher/queue`
   - `http://localhost:3000/dispatcher/ambulances`
   - `http://localhost:3000/dispatcher/hospitals`
   - `http://localhost:3000/dispatcher/assignments`
3. For the live-update section, use two windows side by side: the dispatcher command
   center in one, a hospital account in the other (or a phone).
4. Open a terminal in the project root with `npm test` typed but **not** run. It is the
   final proof and takes about five seconds.
5. Rehearse one full pass. If you create test calls during rehearsal, re-seed before the
   real presentation, otherwise the numbers below will not match.
6. Keep this script on a phone or second screen. Do not read from the projector.

**Demo credentials** (also printed on the login page):

| Role | Username | Password | Hospital |
| --- | --- | --- | --- |
| Dispatcher | `dispatch.ops` / `dispatch.night` | `GoldenHour@123` | - |
| Hospital staff | `vgh.staff` | `Hospital@123` | Vivekananda General (HOSP-03) |
| Hospital staff | `kims.staff` | `Hospital@123` | KIMS (HOSP-01) |
| Hospital staff | `sdm.staff`, `lifecare.staff`, `city.staff` | `Hospital@123` | HOSP-02, 04, 05 |

---

## P1 - Problem, scope and architecture (0:00 - 2:45)

**DO:** Stand on the landing page (`/`). Do not scroll yet.

**SAY:**

> Good morning. We are presenting GoldenHour, a severity ranking and hospital readiness
> matching system for emergency ambulance response.
>
> The problem is simple to state. When several emergency calls arrive at once, a control
> room must answer three questions quickly: who should be served first, which ambulance is
> closest, and which hospital can actually treat that patient. In practice these decisions
> are made from memory and phone calls. GoldenHour makes them explicit, ranked and
> auditable.
>
> This is a BCA mini project for Theme 3, Search and Ranking. It is an academic
> simulation built with sample Hubballi data. It is not connected to 108, it is not
> deployed as a live service, and we will not claim either.

**DO:** Scroll to the ranking section (`#ranking`).

**SAY:**

> Four rules drive the system. Severity comes first: CRITICAL 4, HIGH 3, MEDIUM 2, LOW 1,
> and waiting time only settles ties. The nearest **available** ambulance is found with
> straight-line distance. A hospital is eligible only if it has a free bed, and is then
> scored out of 100 on blood, medicine and nearness.
>
> All four are implemented and running today. The queue, the ambulance search, the
> readiness ranking, bed and stock editing, transactional assignment, case closure and
> live updates are complete, and the automated suite covers them.

**DO:** Switch to the terminal. Run `npm run db:report` and point at the table list,
constraint count and one rejection demo.

**SAY:**

> Under the interface there are eight tables: users, hospital, blood stock, medicine
> stock, ambulance, patient, emergency request and assignment. They follow the Gate 2
> schema exactly - 87 constraints and 24 indexes, including a ten-digit contact rule, age
> between 0 and 120, free beds never above total beds, valid blood groups, and a partial
> unique index that makes it impossible for one ambulance to hold two open assignments.
>
> The later checkpoints added no tables and no columns. Bed editing, closure and live
> updates all work through the original Gate 2 columns and constraints.
>
> The stack is React and TypeScript with Tailwind on the front, Express and Prisma in the
> middle, PostgreSQL underneath, and Socket.IO for live updates. Every number on every
> screen is read from PostgreSQL through Prisma - there is no mock JSON anywhere.

**HANDOVER:**

> To show how a call enters the system, I will hand over to [P2].

---

## P2 - Login, roles and emergency intake (2:45 - 5:45)

**DO:** Click "Open console". The login page opens with the Dispatcher tab selected.

**SAY:**

> The system has two very different users. A dispatcher sees every call and every
> hospital. Hospital staff see only their own hospital's stock and incoming patients. The
> role comes from the account, not from a dropdown the user can change.

**DO:** Click "Fill for me", then "Sign in as dispatcher".

**SAY:**

> Passwords are stored as bcrypt hashes, the session is an eight-hour JWT inside an
> HTTP-only cookie, and the server re-reads the user from the database on every request.
> Five failed attempts from one address lock login for fifteen minutes. A hospital account
> that calls a dispatcher endpoint gets 403; without a session, 401.

**DO:** On the command center, sweep the stat cards, the queue table, then the fleet and
hospital snapshot. Do not scroll for long.

**SAY:**

> This is the dispatcher's command center. Total emergencies, critical cases, pending
> requests, active assignments, fleet availability, hospitals and free beds are all live
> counts. The priority queue and the activity feed come from the same database.
>
> Now we register a new call. Watch the validation first.

**DO:** Click "Register emergency". Enter name `Meera Joshi`, age `58`, contact
`988001122` (nine digits), severity Critical, area "Old Hubballi", blood group `A+`.
Click "Queue emergency".

**SAY:**

> The server rejects it. Contact must be exactly ten digits - and this is not only a
> browser check. `POST /api/emergency-requests` repeats every rule on the server, and the
> database CHECK constraints are the final guard.

**DO:** Fix the contact to `9880011223` and submit again.

**SAY:**

> This submit runs one transaction. A sequential request ID is allocated behind a
> PostgreSQL advisory lock, so two dispatchers can never receive the same number. The
> patient row and the emergency request row are written together - if either fails,
> neither exists.
>
> The receipt shows the rank the new call took in the priority queue. It is not typed by
> the browser; the server ranked the committed row before replying.

**DO:** Point at the rank chip, then click "Open priority queue".

**SAY:**

> Notice that the queue updated without a reload - a Socket.IO signal told every open
> console that an emergency was created. [P3] will explain how that queue is ordered.

---

## P3 - Severity ranking and ambulance search (5:45 - 8:30)

**DO:** On the queue board, point at the formula, the weight cards and the score column.

**SAY:**

> This page is the ranking engine made visible. Every queued call is scored with one
> formula:
>
> `priorityScore = severityWeight × 1000 + min(waitingMinutes, 999)`
>
> CRITICAL is 4, HIGH 3, MEDIUM 2, LOW 1. The multiplier is one thousand, larger than the
> waiting cap of 999 minutes. That is deliberate: it proves a LOW can never overtake a
> CRITICAL, however long it waits. Inside one severity the waiting component orders the
> calls, so the longest wait goes first. Exact ties fall back to the older created time,
> then the request ID, so the order is deterministic.

**DO:** Point at the current numbers: 6 queued, 1 critical, longest wait 3 h, and the top
row `REQ-2026-0001 - Ramesh Naik, CRITICAL, 90 min`.

**SAY:**

> The seeded board shows the rule working. Six calls are waiting and four cases already
> have an ambulance, so they are kept out of the waiting ranks. The single critical call
> is first even though two high-severity calls have waited longer. Among the highs, the
> older call is ahead.

**DO:** Switch to the terminal and run the ranking check:

```bash
cd server && npx tsx scripts/rank-check.ts
```

**SAY:**

> This is a real check, not a screenshot. Nine assertions: severity beats a long wait,
> equal severity orders by wait, same-minute ties use the older call, the cap keeps a LOW
> below a HIGH after 2000 minutes, closed cases are excluded, the formula holds, and ranks
> are 1 to n.

**DO:** Open `/dispatcher/ambulances`, select `REQ-2026-0001` if it is not already chosen.

**SAY:**

> The queue said who is next; this page answers where the vehicle comes from. The search
> takes the call's stored coordinates and computes Haversine distance to every ambulance.
> Eligibility is a database filter: only AVAILABLE rows are fetched, so BUSY and OFFLINE
> vehicles are not hidden in the browser - they never reach it.

**DO:** Point at the result rows and the eligibility card.

**SAY:**

> For this call, five of the ten vehicles are available - four are busy and one is
> offline. The nearest is 1.50 km away with a 3-minute ETA, then 1.91, 2.20, 2.26 and
> 4.20 km. Ties fall back to registration number, so the order never flickers.
>
> ETA uses a documented assumption: 35 km/h average urban speed with a three-minute floor.
> It is straight-line distance, not road distance, so we present it as a planning
> estimate. We are not pretending to have live traffic.

**DO:** Run two quick validation calls from the terminal (skip if the cookie jar is
missing - do not debug cookies on stage):

```bash
curl -s -b /tmp/f12.txt "http://localhost:4000/api/ambulances/search?requestId=REQ-2026-9999"
curl -s -b /tmp/f12.txt "http://localhost:4000/api/ambulances/search?lat=200&lon=75.1"
```

**SAY:**

> Unknown request, 404. Latitude out of range, 400. A limit above twenty is also 400, and
> hospital staff calling this endpoint get 403. [P4] will take the last three steps:
> choosing the hospital, reserving both resources, and releasing them when the case ends.

---

## P4 - Readiness, resources, assignment, live updates and closure (8:30 - 11:45)

**DO:** Open `/dispatcher/hospitals` and keep `REQ-2026-0001` selected.

**SAY:**

> Eligibility is a free bed. Among the four eligible hospitals, the score is 40 points for
> the required blood group, 40 for the required medicine, and 20 for nearness, which decays
> linearly to zero at 25 km.
>
> For this O+ call, Vivekananda General is 0 km away with O+ in stock: 100 out of 100.
> KIMS scores 98.17 at 2.29 km, City Central 96.49, SDM 96.30. Lifecare is not scored at
> all because it reports zero free beds - that is an eligibility rule, not a low score.

**DO:** In the second window, sign in as `vgh.staff` / `Hospital@123`, open **Beds &
resources**, and change O+ from 6 to 0. Save.

**SAY:**

> Hospital staff maintain their own beds, eight blood groups and six medicines. The
> hospital is taken from the session - there is no hospital ID in the URL - so one
> hospital can never edit another. Every value is validated on the server and written in
> one transaction that locks the hospital row.

**DO:** Return to the dispatcher window and refresh the match (or point at the live update).

**SAY:**

> Vivekananda's score falls from 100 to 60, the blood component drops from 40 to 0, a
> partial-readiness flag appears, and it falls behind the other hospitals. That is the
> dispatcher's decision changing because a hospital changed its stock - no restart, no
> cache to clear.

**DO:** Restore O+ to 6 and save. Confirm the match returns to 100.

**SAY:**

> The write is all-or-nothing: an over-capacity bed count or an untracked medicine is
> rejected with 400 or 404 and nothing changes. Blood units, medicine units and free beds
> all keep their database constraints.

**DO:** Open `/dispatcher/assignments`, choose `REQ-2026-0001`, the nearest ambulance and
Vivekananda, then press "Confirm assignment".

**SAY:**

> Assignment reserves the ambulance and one bed in a single transaction. The request,
> ambulance and hospital rows are locked with `SELECT ... FOR UPDATE` in a fixed order,
> readiness is recomputed from the locked rows, and the client's numbers are never trusted.
>
> The ambulance becomes BUSY, the request becomes ASSIGNED, and Vivekananda drops from 8
> free beds to 7. Two dispatchers racing for the same vehicle produce one success and one
> 409 - the partial unique index is the database backstop.

**DO:** Point at the receipt, then at the assignment list. Press "Close case" on the new
row and confirm.

**SAY:**

> Closure is the reverse transaction: the assignment gets a closed timestamp, the request
> becomes CLOSED, the ambulance returns to AVAILABLE, and the bed is released - clamped at
> the licensed total so it can never exceed capacity. Closing twice returns 409, and a
> closed call cannot be re-assigned.

**DO:** Point at the live badge and the command center updating in the other window.

**SAY:**

> Everything you just saw propagated through Socket.IO. The server verifies the session
> cookie on the handshake and emits only a small "something changed" signal; each screen
> refetches through its own role-guarded endpoint. That keeps authorisation in one place
> and means no patient data is pushed over the socket. A slow poll remains as a fallback.

**DO:** Switch to the terminal and run the suite:

```bash
npm test
```

**SAY:**

> The project ships 52 automated tests: ranking, readiness, distance, validation, and
> fifteen API integration tests against a separate `goldenhour_test` database that is
> created, migrated and seeded automatically. Closure, bed release, hospital isolation and
> the 409 paths are covered there, not just claimed.

**DO:** Return to the landing page. Face the audience.

**SAY:**

> Where does this stand? All twelve checkpoints are complete: the Gate 2 database, secure
> login and role separation, validated intake with transactional IDs, severity ranking,
> ambulance search, hospital readiness, resource editing, assignment, live updates,
> closure and the automated suite.
>
> The honest limitations: distance is straight-line and ETA uses a fixed speed; blood and
> medicine are checked as "at least one unit"; free beds are declared by staff rather than
> derived from admissions; closing a case records no clinical outcome and cannot be
> reopened; live updates use a single-process Socket.IO adapter; and all data is sample
> data. Routing, an audit trail and a multi-instance socket adapter are the natural next
> steps.
>
> Thank you. We are happy to take questions.

---

## Q&A bank

Answer only the question asked; one or two sentences each. The owner speaks.

**1. Why multiply severity by 1000 instead of adding a small waiting bonus?**
> Because Gate 1 says severity first and waiting only as a tie-break. The multiplier is
> larger than the waiting cap, so the severity bands can never overlap. A blended score
> would eventually let a LOW overtake a CRITICAL, which is clinically wrong.

**2. What happens after 999 minutes?**
> The waiting component caps. A call that waited 2000 minutes scores the same waiting
> component as one that waited 999, and the older created-at breaks the tie. The cap
> protects the severity guarantee; within a severity it still orders longest-first.

**3. Is Haversine accurate enough?**
> It is accurate as a straight-line distance, which is what Gate 1 specifies. It ignores
> roads, one-ways and traffic, so a real ETA would be longer. A routing service is the
> natural production upgrade.

**4. Why 35 km/h?**
> A documented assumption for dense urban traffic, kept in one constant so it can be
> replaced with measured speeds without touching the search logic.

**5. What stops two dispatchers taking the same ambulance?**
> Three layers: the assignment transaction locks the request, ambulance and hospital rows;
> the unique `assignment.request_id` stops a duplicate case; and a partial unique index on
> open assignments per ambulance stops one vehicle holding two jobs. A race returns one
> 201 and one 409.

**6. What exactly happens when a case is closed?**
> One locked transaction sets `closed_at`, marks the request CLOSED, returns a BUSY
> ambulance to AVAILABLE, and adds the bed back, clamped at total capacity. Closing twice
> is refused with 409, and a closed request cannot be assigned again.

**7. How do live updates work without leaking data?**
> The handshake requires the session cookie and re-reads the user. The server broadcasts
> only an entity/action signal - never patient details - and each browser refetches its own
> role-guarded endpoint. Hospital scoping is therefore still enforced by the REST layer.

**8. Did you change the Gate 2 schema?**
> No. The eight tables and their columns are unchanged; `closed_at` and the CLOSED status
> were already part of Gate 2. Resource editing and closure use the existing columns, and
> the 87 constraints and 24 indexes still apply.

**9. How do you test this?**
> `npm test` runs 52 Vitest tests. Pure logic - ranking, readiness, distance, validation -
> needs no database. Fifteen API tests use Supertest against a disposable
> `goldenhour_test` database, migrated and seeded automatically, so demo data is never
> touched. Socket behaviour has a separate check script.

**10. How is security handled?**
> bcrypt hashes, an eight-hour HS256 JWT in an HttpOnly SameSite cookie, role guards that
> re-read the user from PostgreSQL, login throttling after five failures, server-side
> validation on every write, and hospital scoping from the session rather than a query
> parameter.

**11. Why PostgreSQL and Prisma?**
> We need real constraints, a partial unique index, transactions and an advisory lock for
> sequential IDs. Prisma gives typed queries and migrations; PostgreSQL enforces the rules
> even if application code has a bug.

**12. Why no machine learning?**
> Emergency dispatch has to be explainable and reproducible. Every rank, distance and
> readiness score here can be justified with a formula and a stored value, which matters
> more than a marginal accuracy gain.

**13. Can hospital staff see other hospitals?**
> No. Their hospital ID comes from the session, never from the URL or body, and the API
> test suite includes a cross-hospital isolation check.

**14. Is any of this data real, and is it deployed?**
> No. It is seeded demonstration data around Hubballi - five hospitals, ten ambulances,
> twelve sample patients. The system runs locally; it is not deployed and not connected to
> 108.

**15. What is left for the future?**
> Road routing and traffic-aware ETAs, an audit trail for stock and closures, deriving
> beds from admissions and discharges, a Redis adapter for multi-instance sockets, and a
> clinical outcome on closure.

---

## If the live demo breaks

Stay calm, narrate what you are doing, and use one of these:

1. **Page fails to load / API offline**
   > "The API process has stopped; let me show the same data directly from the endpoint."
   Then `curl -s http://localhost:4000/api/health` and `/api/queue`, or restart with
   `npm run dev` if you have 30 seconds.
2. **Database stopped**
   > `npm run db:up`, then reload. Data persists in `.pgdata`.
3. **You need proof without the UI**

   ```bash
   cd server && npx tsx scripts/rank-check.ts        # ranking
   cd server && npx tsx scripts/readiness-check.ts   # readiness (25 checks)
   node server/scripts/realtime-check.cjs            # sockets + closure (API running)
   npm test                                          # full suite
   npm run db:report                                 # schema, constraints, rejections
   ```
4. **You accidentally created extra calls or consumed the demo assignment**
   > Do not panic and do not improvise numbers. Say: "The queue is live, so the numbers
   > move as we demo - that is the system working." If you must restore the exact demo
   > state, stop the demo and run `npm run db:seed`; it takes about two seconds.

---

## Fact sheet (do not read aloud, keep for questions)

| Item | Value |
| --- | --- |
| Tables | 8 (users, hospital, blood_stock, medicine_stock, ambulance, patient, emergency_request, assignment) |
| Constraints / indexes | 87 constraints, 24 indexes (`npm run db:report`) |
| Severity weights | CRITICAL 4, HIGH 3, MEDIUM 2, LOW 1 |
| Priority formula | `weight × 1000 + min(waitingMinutes, 999)` |
| Readiness | blood 40 + medicine 40 + nearness 20 |
| Nearness | `20 × max(0, 1 − d / 25)`, Haversine km, 2 decimals |
| Earth radius | 6,371 km |
| ETA | `max(3, round(km / 35 × 60))` minutes |
| Session | JWT HS256, 8 hours, cookie `gh_session`, HttpOnly, SameSite=Lax |
| Login throttling | 5 failures per 15 minutes per address |
| Fleet at seed | 10 ambulances: 5 AVAILABLE, 4 BUSY, 1 OFFLINE |
| Default data | none - hospitals register and import their own dataset |
| Demo seed (optional) | 5 hospitals, 12 requests (6 queued, 4 in progress), 91 free beds |
| Demo users (optional seed) | 2 dispatchers, 5 hospital staff |
| Tests | 52 (50 server + 2 client), Vitest 5 + Supertest |
| API base | `http://localhost:4000/api` |
| Realtime | Socket.IO 4.8 at `/socket.io`, session-cookie handshake |
| Key endpoints | `/api/queue`, `/api/ambulances/search?requestId=...`, `/api/hospitals/match?requestId=...`, `/api/assignments`, `/api/assignments/:id/close`, `/api/hospital/resources` |

## Never claim

- That GoldenHour is connected to 108 or any real emergency service.
- That the data is real.
- That the ETA accounts for traffic or road distance.
- That the project is deployed; it runs locally.
- That a closed case records a clinical outcome, or that closure can be undone.
- That the demo has more than one server process; live updates use the in-memory adapter.
