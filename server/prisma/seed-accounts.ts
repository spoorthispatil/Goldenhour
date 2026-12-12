/**
 * Adds 15 extra accounts (5 dispatchers, 5 hospital staff, 5 patients) with
 * deliberately varied values: complete and bare profiles, verified and
 * unverified emails, every approval status, and different notification
 * preferences, ages and blood groups.
 *
 * Safe to re-run (upserts). Run it AFTER `db:seed:demo`, because that script
 * clears all users and patients, and the staff accounts attach to HOSP-01..05.
 *
 *   cd server && npx tsx prisma/seed-accounts.ts
 */
import 'dotenv/config';
import { ApprovalStatus, PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const PASSWORDS = {
  DISPATCHER: 'GoldenHour@123',
  HOSPITAL: 'Hospital@123',
  PATIENT: 'Patient@123',
} as const;

const VERIFIED = new Date();

interface Profile {
  userId: string;
  username: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  verified: boolean;
}

/* ---------------------------------------------------------------- dispatchers */
const DISPATCHERS: Profile[] = [
  { userId: 'USR-DSPTCH01', username: 'dispatch.priya', fullName: 'Priya Nair', email: 'priya.nair@goldenhour.test', phone: '9845012301', verified: true },
  { userId: 'USR-DSPTCH02', username: 'dispatch.rahul', fullName: 'Rahul Deshpande', email: 'rahul.deshpande@goldenhour.test', phone: '+919845012302', verified: false },
  { userId: 'USR-DSPTCH03', username: 'dispatch.farah', fullName: 'Farah Khan', email: 'farah.khan@goldenhour.test', phone: null, verified: true },
  { userId: 'USR-DSPTCH04', username: 'dispatch.vikram', fullName: 'Vikram Rao', email: null, phone: '9845012304', verified: false },
  { userId: 'USR-DSPTCH05', username: 'dispatch.bare', fullName: null, email: null, phone: null, verified: false },
];

/* ------------------------------------------------------------- hospital staff */
interface StaffSeed extends Profile {
  hospitalId: string;
  status: ApprovalStatus;
  rejectedReason?: string;
}

const STAFF: StaffSeed[] = [
  { userId: 'USR-HOSPST01', username: 'kims.nurse', fullName: 'Sunita Pawar', email: 'sunita.pawar@goldenhour.test', phone: '9449123401', verified: true, hospitalId: 'HOSP-01', status: 'APPROVED' },
  { userId: 'USR-HOSPST02', username: 'sdm.admin', fullName: 'Dr. Ramesh Joshi', email: 'ramesh.joshi@goldenhour.test', phone: null, verified: false, hospitalId: 'HOSP-02', status: 'APPROVED' },
  { userId: 'USR-HOSPST03', username: 'vgh.registrar', fullName: null, email: null, phone: '9449123403', verified: false, hospitalId: 'HOSP-03', status: 'APPROVED' },
  { userId: 'USR-HOSPST04', username: 'lifecare.pending', fullName: 'Meera Kamat', email: 'meera.kamat@goldenhour.test', phone: '9449123404', verified: true, hospitalId: 'HOSP-04', status: 'PENDING' },
  {
    userId: 'USR-HOSPST05', username: 'city.rejected', fullName: 'Ganesh Hiremath', email: 'ganesh.hiremath@goldenhour.test', phone: null, verified: false,
    hospitalId: 'HOSP-05', status: 'REJECTED',
    rejectedReason: 'Staff identity could not be verified with the hospital administration.',
  },
];

/* ------------------------------------------------------------------- patients */
interface PatientSeed extends Profile {
  patientId: string;
  age: number;
  contact: string;
  city: string | null;
  bloodGroup: string | null;
  notifyEmail: boolean;
  notifySms: boolean;
  notifyPush: boolean;
}

const PATIENTS: PatientSeed[] = [
  { userId: 'USR-PATNT001', username: 'patient.diya', fullName: 'Baby Diya Shetty', email: null, phone: '9740234501', verified: false, patientId: 'PAT-0101', age: 0, contact: '9740234501', city: 'Dharwad', bloodGroup: 'O+', notifyEmail: false, notifySms: true, notifyPush: false },
  { userId: 'USR-PATNT002', username: 'patient.arjun', fullName: 'Arjun Kulkarni', email: 'arjun.kulkarni@goldenhour.test', phone: '9740234502', verified: true, patientId: 'PAT-0102', age: 17, contact: '9740234502', city: 'Hubballi', bloodGroup: 'B+', notifyEmail: true, notifySms: true, notifyPush: true },
  { userId: 'USR-PATNT003', username: 'patient.anjali', fullName: 'Anjali Hegde', email: 'anjali.hegde@goldenhour.test', phone: '9740234503', verified: true, patientId: 'PAT-0103', age: 34, contact: '9740234503', city: 'Belagavi', bloodGroup: 'A-', notifyEmail: true, notifySms: false, notifyPush: true },
  { userId: 'USR-PATNT004', username: 'patient.irfan', fullName: 'Mohammed Irfan Sheikh', email: 'irfan.sheikh@goldenhour.test', phone: '9740234504', verified: false, patientId: 'PAT-0104', age: 58, contact: '9740234504', city: 'Gadag', bloodGroup: 'AB-', notifyEmail: false, notifySms: true, notifyPush: false },
  { userId: 'USR-PATNT005', username: 'patient.savitri', fullName: 'Savitri Bai Patil', email: null, phone: '9740234505', verified: false, patientId: 'PAT-0105', age: 91, contact: '9740234505', city: null, bloodGroup: null, notifyEmail: false, notifySms: false, notifyPush: false },
];

async function main(): Promise<void> {
  const hospitals = await prisma.hospital.count({ where: { hospitalId: { in: ['HOSP-01', 'HOSP-02', 'HOSP-03', 'HOSP-04', 'HOSP-05'] } } });
  if (hospitals < 5) {
    throw new Error('Hospitals HOSP-01..05 not found. Run the demo seed first: npm run db:seed:demo --workspace server');
  }

  const [dHash, hHash, pHash] = await Promise.all([
    bcrypt.hash(PASSWORDS.DISPATCHER, 10),
    bcrypt.hash(PASSWORDS.HOSPITAL, 10),
    bcrypt.hash(PASSWORDS.PATIENT, 10),
  ]);

  const profile = (p: Profile) => ({
    username: p.username,
    fullName: p.fullName,
    email: p.email,
    phone: p.phone,
    emailVerifiedAt: p.verified ? VERIFIED : null,
  });

  console.log('[accounts] dispatchers');
  for (const d of DISPATCHERS) {
    const data = { ...profile(d), passwordHash: dHash, role: UserRole.DISPATCHER, approvalStatus: ApprovalStatus.APPROVED };
    await prisma.user.upsert({ where: { userId: d.userId }, create: { userId: d.userId, ...data }, update: data });
  }

  console.log('[accounts] hospital staff');
  for (const s of STAFF) {
    const approved = s.status === 'APPROVED';
    const data = {
      ...profile(s),
      passwordHash: hHash,
      role: UserRole.HOSPITAL,
      hospitalId: s.hospitalId,
      approvalStatus: s.status,
      approvedAt: approved ? new Date() : null,
      approvedBy: approved ? 'USR-001' : null,
      rejectedReason: s.rejectedReason ?? null,
    };
    await prisma.user.upsert({ where: { userId: s.userId }, create: { userId: s.userId, ...data }, update: data });
  }

  console.log('[accounts] patients');
  for (const p of PATIENTS) {
    const patientData = {
      name: p.fullName ?? p.username,
      age: p.age,
      contact: p.contact,
      email: p.email,
      city: p.city,
      bloodGroup: p.bloodGroup,
      notifyEmail: p.notifyEmail,
      notifySms: p.notifySms,
      notifyPush: p.notifyPush,
    };
    await prisma.patient.upsert({ where: { patientId: p.patientId }, create: { patientId: p.patientId, ...patientData }, update: patientData });
    const data = { ...profile(p), passwordHash: pHash, role: UserRole.PATIENT, patientId: p.patientId, approvalStatus: ApprovalStatus.APPROVED };
    await prisma.user.upsert({ where: { userId: p.userId }, create: { userId: p.userId, ...data }, update: data });
  }

  console.log('\n[accounts] done. Passwords:');
  console.table([
    { role: 'Dispatcher', password: PASSWORDS.DISPATCHER, usernames: DISPATCHERS.map((d) => d.username).join(', ') },
    { role: 'Hospital staff', password: PASSWORDS.HOSPITAL, usernames: STAFF.map((s) => `${s.username} (${s.status})`).join(', ') },
    { role: 'Patient', password: PASSWORDS.PATIENT, usernames: PATIENTS.map((p) => p.username).join(', ') },
  ]);
}

main()
  .catch((error) => {
    console.error('[accounts] failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
