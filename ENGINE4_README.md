# Engine 4: Live Operations & Alerts

GoldenHour - Severity Ranking and Hospital Readiness Matching System for Emergency Ambulance Response

**Role:** Everything that happens live, after a case is created.

## What this engine contains

- Socket.IO realtime layer with the PostgreSQL adapter
- Ambulance live tracking and the demo ambulance simulator
- Hospital alerts: email / SMS / push / voice, one-tap offer links, reminders and offer-expiry scheduler
- Campaign notifications and pre-booking lifecycle
- Dispatcher and hospital dashboards, reports, and the new driver case report
- Pages: dashboards, tracking panel, driver report, notifications, offer link, pre-bookings, campaigns, charts; service worker for web push

## Files (40 in this zip)

**client/public/**
`sw.js`

**client/src/components/charts/**
`SeverityDonut.tsx`, `VolumeChart.tsx`

**client/src/components/dashboard/**
`HospitalPanels.tsx`, `HospitalSnapshot.tsx`

**client/src/components/tracking/**
`AmbulanceTrackingPanel.tsx`, `CorridorMap.tsx`

**client/src/lib/**
`push.ts`, `realtime.ts`

**client/src/pages/**
`DispatcherDashboardPage.tsx`, `DriverReportPage.tsx`, `HospitalCampaignsPage.tsx`, `HospitalDashboardPage.tsx`, `HospitalPrebookingsPage.tsx`, `OfferLinkPage.tsx`, `PatientAmbulancePage.tsx`, `PatientNotificationsPage.tsx`

**server/assets/posters/**
`blood-donation.png`, `organ-donation.png`

**server/scripts/**
`realtime-check.cjs`

**server/src/notifications/**
`hospitalAlerts.ts`, `offerToken.ts`, `posters.ts`, `providers.ts`

**server/src/realtime/**
`realtime.ts`

**server/src/routes/**
`dashboard.ts`, `hospitalIncoming.ts`, `hospitalPortal.ts`, `offerLinks.ts`, `reports.ts`, `tracking.ts`

**server/src/services/**
`alertScheduler.ts`, `ambulanceSimulator.ts`, `campaignService.ts`, `dashboardService.ts`, `driverReportService.ts`, `notificationService.ts`, `prebookingService.ts`, `trackingService.ts`

**server/src/utils/**
`concurrency.ts`

## What this engine needs from the other engines

Each engine is a slice of one working project, not a separate app. These are the files in other zips that this engine's code imports:

- **Engine 1 (Data & Integrity):** `client/src/components/dashboard/DatabasePanel.tsx`, `server/src/config/env.ts`, `server/src/db/pool.ts`, `server/src/db/prisma.ts`, `server/src/services/bedService.ts`, `server/src/types.ts`, `server/src/validation/patient.ts`
- **Engine 2 (Ranking & Matching):** `client/src/components/dashboard/AssignmentList.tsx`, `client/src/components/dashboard/FleetPanel.tsx`, `client/src/components/dashboard/QueueTable.tsx`, `client/src/lib/severity.ts`, `server/src/services/assignmentService.ts`, `server/src/services/autoDispatchService.ts`, `server/src/services/priorityQueue.ts`, `server/src/services/routingService.ts`, `server/src/utils/geo.ts`
- **Engine 3 (Interface & Access):** `client/src/components/layout/AppShell.tsx`, `client/src/components/layout/PageHeader.tsx`, `client/src/components/ui/Badges.tsx`, `client/src/components/ui/Card.tsx`, `client/src/components/ui/DeviceLocationButton.tsx`, `client/src/components/ui/StatCard.tsx`, `client/src/lib/api.ts`, `client/src/lib/auth.tsx`, `client/src/lib/types.ts`, `client/src/lib/useDeviceLocation.ts`, `client/src/lib/usePolledResource.ts`, `server/src/auth/middleware.ts`, `server/src/auth/session.ts`, `server/src/middleware/asyncHandler.ts`, `server/src/utils/areas.ts`

## How to put the project back together

All four zips use the same top folder (`goldenhour/`) and the same relative paths. Extract all four into one place and merge folders; no file is in more than one zip, so nothing is overwritten.
Then follow `README.md` (in Engine 3's zip): `npm install`, copy `.env.example` to `.env`, `npm run db:setup`, `npm run dev`.

Left out on purpose: `node_modules/`, `.pgdata/` (the 67 MB local database folder, rebuilt by `npm run db:setup`), `.tmp/`, and the real `.env` files (they hold secrets).
