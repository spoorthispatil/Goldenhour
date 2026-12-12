# Engine 1: Data & Integrity

GoldenHour - Severity Ranking and Hospital Readiness Matching System for Emergency Ambulance Response

**Role:** Everything that stores data and keeps it correct.

## What this engine contains

- PostgreSQL schema (Prisma), every migration and all seed scripts
- Database connection (Prisma client + pg pool) and environment config
- Input validation (the rules that reject bad data before it is saved)
- Transactional writes: emergency request + patient in one transaction, bed ledger, stock ledger, blood stock, case audit trail
- Hospital resources, bed types, blood bank data and bulk hospital import
- Pages that manage this data: resources, import, blood bank, bed tracker, cases/audit, emergency registration form, database panel

## Files (63 in this zip)

**client/src/components/dashboard/**
`DatabasePanel.tsx`

**client/src/components/hospital/**
`BedTypeTracker.tsx`

**client/src/pages/**
`CasesPage.tsx`, `HospitalBloodBankPage.tsx`, `HospitalImportPage.tsx`, `HospitalResourcesPage.tsx`, `RegisterEmergencyPage.tsx`

**server/prisma/migrations/**
`migration_lock.toml`

**server/prisma/**
`schema.prisma`, `seed-accounts.ts`, `seed-demo.ts`, `seed-driver-report.ts`, `seed.ts`, `set-drivers.ts`, `migrations/ (17 files: 18 migration folders + migration_lock.toml)`

**server/scripts/**
`db-report.ts`, `db.cjs`

**server/src/config/**
`env.ts`

**server/src/db/**
`pool.ts`, `prisma.ts`

**server/src/routes/**
`cases.ts`, `database.ts`, `emergencyRequests.ts`, `hospitalBlood.ts`, `hospitalResources.ts`, `patientBlood.ts`

**server/src/services/**
`bedService.ts`, `bloodService.ts`, `caseService.ts`, `databaseService.ts`, `emergencyService.ts`, `hospitalResourcesService.ts`, `patientService.ts`, `stockLevels.ts`

**server/src/**
`types.ts`

**server/src/validation/**
`beds.ts`, `blood.ts`, `case.ts`, `emergency.ts`, `fleet.ts`, `hospitalDataset.ts`, `hospitalResources.ts`, `patient.ts`, `requestId.ts`

**server/tests/**
`global-setup.ts`, `setup-env.ts`, `test-database.ts`, `validation.test.ts`

## What this engine needs from the other engines

Each engine is a slice of one working project, not a separate app. These are the files in other zips that this engine's code imports:

- **Engine 2 (Ranking & Matching):** `client/src/components/ui/AddressSearch.tsx`, `client/src/lib/severity.ts`, `server/src/services/autoDispatchService.ts`, `server/src/services/priorityQueue.ts`, `server/src/utils/geo.ts`, `server/src/validation/ambulanceSearch.ts`, `server/src/validation/assignment.ts`, `server/src/validation/hospitalMatch.ts`
- **Engine 3 (Interface & Access):** `client/src/components/layout/AppShell.tsx`, `client/src/components/layout/PageHeader.tsx`, `client/src/components/ui/Badges.tsx`, `client/src/components/ui/Card.tsx`, `client/src/components/ui/DeviceLocationButton.tsx`, `client/src/components/ui/StatCard.tsx`, `client/src/lib/api.ts`, `client/src/lib/types.ts`, `client/src/lib/useDeviceLocation.ts`, `client/src/lib/usePolledResource.ts`, `server/src/auth/middleware.ts`, `server/src/middleware/asyncHandler.ts`
- **Engine 4 (Live Operations & Alerts):** `client/src/lib/realtime.ts`, `server/src/notifications/providers.ts`, `server/src/realtime/realtime.ts`, `server/src/services/campaignService.ts`, `server/src/services/dashboardService.ts`, `server/src/services/notificationService.ts`, `server/src/services/prebookingService.ts`

## How to put the project back together

All four zips use the same top folder (`goldenhour/`) and the same relative paths. Extract all four into one place and merge folders; no file is in more than one zip, so nothing is overwritten.
Then follow `README.md` (in Engine 3's zip): `npm install`, copy `.env.example` to `.env`, `npm run db:setup`, `npm run dev`.

Left out on purpose: `node_modules/`, `.pgdata/` (the 67 MB local database folder, rebuilt by `npm run db:setup`), `.tmp/`, and the real `.env` files (they hold secrets).
