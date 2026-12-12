# Engine 3: Interface & Access

GoldenHour - Severity Ranking and Hospital Readiness Matching System for Emergency Ambulance Response

**Role:** Everything that lets people in and puts the app on screen.

## What this engine contains

- Express app wiring (app.ts, index.ts) and error / async middleware
- Login, 8-hour JWT session cookie, role guards, rate limiting, password reset
- Accounts, registration and admin approvals
- The React shell: App.tsx, routing, sidebar, topbar, shared UI components, API client, shared TypeScript types
- Landing, login, register, account, approvals and patient portal pages
- All build configuration: root + client + server package.json, tsconfig, Vite, Tailwind, Vitest, README, presentation script, .env.example

## Files (67 in this zip)

**(project root)**
`.gitignore`, `PRESENTATION_SCRIPT.md`, `README.md`, `package-lock.json`, `package.json`, `.env.example (new: copy of .env with secrets blanked)`

**client/**
`index.html`, `package.json`, `postcss.config.js`, `tailwind.config.js`, `tsconfig.json`, `tsconfig.test.json`, `vite.config.ts`, `vitest.config.ts`

**client/src/**
`App.tsx`, `index.css`, `main.tsx`, `vite-env.d.ts`

**client/src/components/layout/**
`AppShell.tsx`, `Brand.tsx`, `PageHeader.tsx`, `ProtectedRoute.tsx`, `Sidebar.tsx`, `Topbar.tsx`

**client/src/components/ui/**
`Badges.tsx`, `Card.tsx`, `DeviceLocationButton.tsx`, `StatCard.tsx`

**client/src/lib/**
`api.ts`, `auth.tsx`, `navigation.ts`, `types.ts`, `useDeviceLocation.ts`, `usePolledResource.ts`

**client/src/pages/**
`AccountPage.tsx`, `ApprovalsPage.tsx`, `LandingPage.tsx`, `LoginPage.tsx`, `PasswordPages.tsx`, `PatientDashboardPage.tsx`, `PatientHospitalsPage.tsx`, `RegisterPage.tsx`

**server/**
`package.json`, `tsconfig.json`, `tsconfig.test.json`, `vitest.config.ts`

**server/src/**
`app.ts`, `index.ts`

**server/src/auth/**
`middleware.ts`, `rateLimit.ts`, `session.ts`, `types.ts`

**server/src/middleware/**
`asyncHandler.ts`, `errorHandler.ts`

**server/src/routes/**
`account.ts`, `admin.ts`, `auth.ts`, `health.ts`, `patient.ts`, `public.ts`, `registration.ts`

**server/src/services/**
`accountService.ts`, `registrationService.ts`

**server/src/utils/**
`areas.ts`

**server/src/validation/**
`account.ts`, `registration.ts`

**server/tests/**
`api.test.ts`

## What this engine needs from the other engines

Each engine is a slice of one working project, not a separate app. These are the files in other zips that this engine's code imports:

- **Engine 1 (Data & Integrity):** `client/src/pages/CasesPage.tsx`, `client/src/pages/HospitalBloodBankPage.tsx`, `client/src/pages/HospitalImportPage.tsx`, `client/src/pages/HospitalResourcesPage.tsx`, `client/src/pages/RegisterEmergencyPage.tsx`, `server/src/config/env.ts`, `server/src/db/pool.ts`, `server/src/db/prisma.ts`, `server/src/routes/cases.ts`, `server/src/routes/database.ts`, `server/src/routes/emergencyRequests.ts`, `server/src/routes/hospitalBlood.ts`, `server/src/routes/hospitalResources.ts`, `server/src/routes/patientBlood.ts`, `server/src/services/patientService.ts`, `server/src/types.ts`, `server/src/validation/patient.ts`
- **Engine 2 (Ranking & Matching):** `client/src/lib/severity.ts`, `client/src/pages/AmbulanceSearchPage.tsx`, `client/src/pages/AssignmentDeskPage.tsx`, `client/src/pages/FleetPage.tsx`, `client/src/pages/HospitalMatchPage.tsx`, `client/src/pages/PriorityQueuePage.tsx`, `client/src/pages/RoutingPage.tsx`, `server/src/routes/ambulances.ts`, `server/src/routes/assignments.ts`, `server/src/routes/dispatchTools.ts`, `server/src/routes/hospitals.ts`, `server/src/routes/queue.ts`, `server/src/services/autoDispatchService.ts`, `server/src/services/priorityQueue.ts`, `server/src/utils/geo.ts`, `server/src/validation/ambulanceSearch.ts`
- **Engine 4 (Live Operations & Alerts):** `client/src/components/tracking/AmbulanceTrackingPanel.tsx`, `client/src/lib/realtime.ts`, `client/src/pages/DispatcherDashboardPage.tsx`, `client/src/pages/DriverReportPage.tsx`, `client/src/pages/HospitalCampaignsPage.tsx`, `client/src/pages/HospitalDashboardPage.tsx`, `client/src/pages/HospitalPrebookingsPage.tsx`, `client/src/pages/OfferLinkPage.tsx`, `client/src/pages/PatientAmbulancePage.tsx`, `client/src/pages/PatientNotificationsPage.tsx`, `server/src/notifications/hospitalAlerts.ts`, `server/src/notifications/posters.ts`, `server/src/notifications/providers.ts`, `server/src/realtime/realtime.ts`, `server/src/routes/dashboard.ts`, `server/src/routes/hospitalIncoming.ts`, `server/src/routes/hospitalPortal.ts`, `server/src/routes/offerLinks.ts`, `server/src/routes/reports.ts`, `server/src/routes/tracking.ts`, `server/src/services/alertScheduler.ts`, `server/src/services/ambulanceSimulator.ts`, `server/src/services/campaignService.ts`, `server/src/services/dashboardService.ts`, `server/src/services/notificationService.ts`, `server/src/services/prebookingService.ts`

## How to put the project back together

All four zips use the same top folder (`goldenhour/`) and the same relative paths. Extract all four into one place and merge folders; no file is in more than one zip, so nothing is overwritten.
Then follow `README.md` (in Engine 3's zip): `npm install`, copy `.env.example` to `.env`, `npm run db:setup`, `npm run dev`.

Left out on purpose: `node_modules/`, `.pgdata/` (the 67 MB local database folder, rebuilt by `npm run db:setup`), `.tmp/`, and the real `.env` files (they hold secrets).
