# Engine 2: Ranking & Matching

GoldenHour - Severity Ranking and Hospital Readiness Matching System for Emergency Ambulance Response

**Role:** Everything that decides who gets help first and where they go.

## What this engine contains

- Severity priority queue: priorityScore = severityWeight x 1000 + min(waitingMinutes, 999)
- Hospital readiness score (out of 100) and hospital matching
- Nearest-ambulance search, auto-dispatch and the assignment / hospital accept-decline workflow
- Routing, ETA and address search (geocoding)
- Pages: priority queue, hospital match, ambulance search, assignment desk, routing, fleet
- Ranking and readiness self-check scripts and unit tests

## Files (38 in this zip)

**client/src/components/dashboard/**
`AssignmentList.tsx`, `FleetPanel.tsx`, `HospitalMatchTable.tsx`, `NearbyAmbulanceTable.tsx`, `PriorityQueueTable.tsx`, `QueueTable.tsx`

**client/src/components/ui/**
`AddressSearch.tsx`

**client/src/lib/**
`severity.ts`

**client/src/pages/**
`AmbulanceSearchPage.tsx`, `AssignmentDeskPage.tsx`, `FleetPage.tsx`, `HospitalMatchPage.tsx`, `PriorityQueuePage.tsx`, `RoutingPage.tsx`

**client/tests/**
`severity.test.ts`

**server/scripts/**
`rank-check.ts`, `readiness-check.ts`

**server/src/routes/**
`ambulances.ts`, `assignments.ts`, `dispatchTools.ts`, `hospitals.ts`, `queue.ts`

**server/src/services/**
`ambulanceService.ts`, `assignmentService.ts`, `autoDispatchService.ts`, `geocodeService.ts`, `hospitalMatchService.ts`, `priorityQueue.ts`, `queueService.ts`, `readinessService.ts`, `routingService.ts`

**server/src/utils/**
`geo.ts`

**server/src/validation/**
`ambulanceSearch.ts`, `assignment.ts`, `hospitalMatch.ts`

**server/tests/**
`geo.test.ts`, `priorityQueue.test.ts`, `readiness.test.ts`

## What this engine needs from the other engines

Each engine is a slice of one working project, not a separate app. These are the files in other zips that this engine's code imports:

- **Engine 1 (Data & Integrity):** `server/src/config/env.ts`, `server/src/db/prisma.ts`, `server/src/services/bedService.ts`, `server/src/services/caseService.ts`, `server/src/types.ts`, `server/src/validation/case.ts`, `server/src/validation/fleet.ts`, `server/src/validation/requestId.ts`
- **Engine 3 (Interface & Access):** `client/src/components/layout/AppShell.tsx`, `client/src/components/layout/PageHeader.tsx`, `client/src/components/ui/Badges.tsx`, `client/src/components/ui/Card.tsx`, `client/src/components/ui/DeviceLocationButton.tsx`, `client/src/components/ui/StatCard.tsx`, `client/src/lib/api.ts`, `client/src/lib/types.ts`, `client/src/lib/useDeviceLocation.ts`, `client/src/lib/usePolledResource.ts`, `server/src/auth/middleware.ts`, `server/src/middleware/asyncHandler.ts`, `server/src/utils/areas.ts`
- **Engine 4 (Live Operations & Alerts):** `client/src/lib/realtime.ts`, `server/src/notifications/hospitalAlerts.ts`, `server/src/realtime/realtime.ts`, `server/src/services/dashboardService.ts`, `server/src/utils/concurrency.ts`

## How to put the project back together

All four zips use the same top folder (`goldenhour/`) and the same relative paths. Extract all four into one place and merge folders; no file is in more than one zip, so nothing is overwritten.
Then follow `README.md` (in Engine 3's zip): `npm install`, copy `.env.example` to `.env`, `npm run db:setup`, `npm run dev`.

Left out on purpose: `node_modules/`, `.pgdata/` (the 67 MB local database folder, rebuilt by `npm run db:setup`), `.tmp/`, and the real `.env` files (they hold secrets).
