import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { POSTER_DIR } from './notifications/posters';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { accountRouter } from './routes/account';
import { adminRouter } from './routes/admin';
import { ambulanceRouter } from './routes/ambulances';
import { assignmentRouter } from './routes/assignments';
import { authRouter } from './routes/auth';
import { caseRouter } from './routes/cases';
import { dispatchToolRouter } from './routes/dispatchTools';
import { dashboardRouter } from './routes/dashboard';
import { databaseRouter } from './routes/database';
import { emergencyRequestRouter } from './routes/emergencyRequests';
import { healthRouter } from './routes/health';
import { hospitalResourceRouter } from './routes/hospitalResources';
import { hospitalBloodRouter } from './routes/hospitalBlood';
import { hospitalIncomingRouter } from './routes/hospitalIncoming';
import { hospitalPortalRouter } from './routes/hospitalPortal';
import { patientBloodRouter } from './routes/patientBlood';
import { hospitalRouter } from './routes/hospitals';
import { patientRouter } from './routes/patient';
import { offerLinkRouter } from './routes/offerLinks';
import { publicRouter } from './routes/public';
import { queueRouter } from './routes/queue';
import { trackingRouter } from './routes/tracking';
import { registrationRouter } from './routes/registration';
import { reportRouter } from './routes/reports';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.clientOrigin,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Engine 3 (Interface & Access) reaches PostgreSQL only through these routes.
  app.get('/api', (_req, res) => {
    res.json({
      service: env.serviceName,
      version: env.version,
      sessionHours: env.sessionHours,
      endpoints: [
        'GET  /api/health',
        'GET  /api/public/summary',
        'POST /api/auth/login',
        'POST /api/auth/logout',
        'GET  /api/auth/me',
        'POST /api/auth/register/hospital',
        'POST /api/auth/register/dispatcher',
        'POST /api/auth/register/patient',
        'POST /api/auth/forgot-password',
        'POST /api/auth/reset-password',
        'GET/PATCH /api/account (signed in)',
        'POST /api/account/change-password (signed in)',
        'POST /api/account/email/verification, /api/account/email/verify (signed in)',
        'GET /api/admin/staff, PATCH /api/admin/staff/:userId (dispatcher)',
        'GET  /api/patient/overview (patient)',
        'GET  /api/patient/hospitals (patient)',
        'POST /api/patient/requests (patient)',
        'GET  /api/patient/requests (patient)',
        'GET/POST /api/patient/prebookings (patient)',
        'PATCH /api/patient/prebookings/:id/cancel (patient)',
        'GET  /api/patient/campaigns (patient)',
        'POST /api/patient/campaigns/:id/read (patient)',
        'GET/PATCH /api/patient/profile (patient)',
        'GET  /api/patient/push/public-key (patient)',
        'POST/DELETE /api/patient/push/subscriptions (patient)',
        'GET  /api/patient/blood/requests (patient)',
        'POST /api/patient/blood/requests/:id/respond (patient)',
        'GET  /api/hospital/prebookings (hospital)',
        'PATCH /api/hospital/prebookings/:id (hospital)',
        'PATCH /api/hospital/incoming/:assignmentId/decision (hospital)',
        'GET/PATCH /api/hospital/alerts (hospital)',
        'POST /api/hospital/alerts/:assignmentId/resend (hospital)',
        'GET/POST /api/offers/:token (alert link; signed, no session)',
        'GET/POST /api/hospital/campaigns (hospital)',
        'GET  /api/hospital/campaigns/:id/delivery (hospital)',
        'GET/POST /api/hospital/blood/banks (hospital)',
        'DELETE /api/hospital/blood/banks/:id (hospital)',
        'POST /api/hospital/blood/banks/:id/sms (hospital)',
        'GET/POST /api/hospital/blood/requests (hospital)',
        'PATCH /api/hospital/blood/requests/:id (hospital)',
        'GET  /api/database/overview (dispatcher)',
        'GET  /api/dashboard/dispatcher (dispatcher)',
        'GET  /api/dashboard/hospital (hospital staff)',
        'POST /api/emergency-requests (dispatcher)',
        'GET  /api/emergency-requests (dispatcher)',
        'GET  /api/queue (dispatcher)',
        'GET  /api/ambulances (dispatcher)',
        'POST /api/ambulances (dispatcher)',
        'PATCH /api/ambulances/:ambulanceId (dispatcher)',
        'PATCH /api/ambulances/:ambulanceId/location (dispatcher)',
        'GET  /api/ambulances/search (dispatcher)',
        'GET  /api/dispatch/route, /api/dispatch/geocode (dispatcher)',
        'GET  /api/reports/driver-cases?from&to (dispatcher)',
        'GET  /api/cases/activity, /api/emergency-requests/:id/history (dispatcher)',
        'POST /api/emergency-requests/:id/reopen (dispatcher)',
        'PATCH /api/assignments/:assignmentId/reassign (dispatcher)',
        'POST /api/assignments/:assignmentId/pickup (dispatcher)',
        'GET  /api/tracking/:requestId (patient, hospital or dispatcher)',
        'GET  /api/hospitals/match (dispatcher)',
        'GET  /api/hospital/resources (hospital)',
        'GET  /api/hospital/resources/history (hospital)',
        'PATCH /api/hospital/resources (hospital)',
        'POST /api/hospital/resources/import (hospital)',
        'GET  /api/hospital/beds (hospital)',
        'POST /api/hospital/beds (hospital)',
        'PATCH /api/hospital/beds/:bedType (hospital)',
        'POST /api/assignments (dispatcher)',
        'POST /api/assignments/:assignmentId/close (dispatcher)',
        'GET  /api/assignments (dispatcher)',
        'WS   /socket.io (authenticated session; change notifications)',
      ],
    });
  });

  app.use('/api/health', healthRouter);
  app.use('/api/public/posters', express.static(POSTER_DIR, { maxAge: '7d', index: false }));
  app.use('/api/public', publicRouter);
  app.use('/api/auth/register', registrationRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/database', databaseRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/account', accountRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/dispatch', dispatchToolRouter);
  app.use('/api/cases', caseRouter);
  app.use('/api/reports', reportRouter);
  app.use('/api/emergency-requests', emergencyRequestRouter);
  app.use('/api/queue', queueRouter);
  app.use('/api/ambulances', ambulanceRouter);
  app.use('/api/hospitals', hospitalRouter);
  app.use('/api/hospital', hospitalResourceRouter);
  app.use('/api/offers', offerLinkRouter);
  app.use('/api/hospital/incoming', hospitalIncomingRouter);
  app.use('/api/hospital', hospitalPortalRouter);
  app.use('/api/hospital', hospitalBloodRouter);
  app.use('/api/patient', patientRouter);
  app.use('/api/patient', patientBloodRouter);
  app.use('/api/assignments', assignmentRouter);
  app.use('/api/tracking', trackingRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
