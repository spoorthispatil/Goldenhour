/**
 * Adds sample data for the Driver report WITHOUT wiping anything.
 *
 *  - gives each ambulance a driver name and phone (the report reads these)
 *  - adds ~60 past cases over the last 28 days (accepted, completed,
 *    reassigned, plus a few declined/expired offers the report must ignore)
 *  - adds a few cases today and one still-active case
 *
 * Safe to re-run: it first removes its own rows (ids containing "-DR-") and
 * recreates them. Does not touch your other data.
 *
 *   cd server
 *   npx tsx prisma/seed-driver-report.ts
 */
import 'dotenv/config';
import { CaseOutcome, HospitalDecision, Prisma, PrismaClient, Severity } from '@prisma/client';

const prisma = new PrismaClient();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// Deterministic "random" so every run produces the same report.
let seed = 20261212;
const rand = (): number => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];

const DRIVERS: Record<string, { name: string; phone: string; paramedic: string }> = {
  'AMB-01': { name: 'Manjunath Hiremath', phone: '9845100101', paramedic: 'Kavya Patil' },
  'AMB-02': { name: 'Raju Kamble', phone: '9845100102', paramedic: 'Sunita Naik' },
  'AMB-03': { name: 'Shivanand Bhat', phone: '9845100103', paramedic: 'Deepak Rao' },
  'AMB-04': { name: 'Irfan Mulla', phone: '9845100104', paramedic: 'Pooja Desai' },
  'AMB-05': { name: 'Basavaraj Goudar', phone: '9845100105', paramedic: 'Anil Kulkarni' },
  'AMB-06': { name: 'Prakash Naik', phone: '9845100106', paramedic: 'Rekha Shetty' },
  'AMB-07': { name: 'Santosh Jadhav', phone: '9845100107', paramedic: 'Vijay Hegde' },
  'AMB-08': { name: 'Mahesh Kadam', phone: '9845100108', paramedic: 'Asha Joshi' },
  'AMB-09': { name: 'Ayub Sheikh', phone: '9845100109', paramedic: 'Nikhil Pawar' },
  'AMB-10': { name: 'Ramesh Hosamani', phone: '9845100110', paramedic: 'Lata Badiger' },
};

const NAMES = [
  'Anita Kulkarni', 'Mohammed Rafiq', 'Sanjay Patil', 'Geeta Hegde', 'Vishal Naik', 'Rukmini Desai',
  'Arjun Shetty', 'Nasreen Begum', 'Kiran Joshi', 'Sharada Hiremath', 'Dattatray More', 'Pallavi Rao',
  'Yusuf Pathan', 'Savita Kamble', 'Harish Gouda', 'Neelamma Badiger', 'Ravi Bhat', 'Zubeda Mulla',
];
const SEVERITIES: readonly Severity[] = ['CRITICAL', 'HIGH', 'HIGH', 'MEDIUM', 'MEDIUM', 'LOW'];
const OUTCOMES: readonly CaseOutcome[] = ['TREATED_DISCHARGED', 'ADMITTED', 'ADMITTED', 'TRANSFERRED'];

interface Plan {
  n: number;
  daysAgo: number;
  hourOfDay: number;
  ambulanceId: string;
  kind: 'completed' | 'reassigned' | 'declined' | 'expired' | 'active';
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed a production database.');

  const ambulances = await prisma.ambulance.findMany({ orderBy: { ambulanceId: 'asc' } });
  const hospitals = await prisma.hospital.findMany({ orderBy: { hospitalId: 'asc' } });
  const dispatcher = await prisma.user.findFirst({ where: { role: 'DISPATCHER' }, orderBy: { userId: 'asc' } });
  if (!ambulances.length || !hospitals.length || !dispatcher) {
    throw new Error('Run the base seed first: npm run db:seed:demo (from /server).');
  }

  // 1. Drivers on the ambulance records.
  for (const amb of ambulances) {
    const d = DRIVERS[amb.ambulanceId];
    if (!d) continue;
    await prisma.ambulance.update({
      where: { ambulanceId: amb.ambulanceId },
      data: { driverName: d.name, driverPhone: d.phone, paramedicName: d.paramedic, paramedicPhone: d.phone.replace(/..$/, '99') },
    });
  }
  const crew = ambulances.filter((a) => DRIVERS[a.ambulanceId]).map((a) => a.ambulanceId);
  if (crew.length < 2) throw new Error('Need at least 2 ambulances to build a report.');

  // 2. Remove rows from an earlier run of this script.
  console.log('[driver-seed] clearing earlier sample rows');
  await prisma.assignment.deleteMany({ where: { requestId: { contains: '-DR-' } } });
  await prisma.emergencyRequest.deleteMany({ where: { requestId: { contains: '-DR-' } } }); // case events cascade
  await prisma.patient.deleteMany({ where: { patientId: { contains: '-DR-' } } });

  // 3. Plan the cases: busier drivers first, weekdays heavier.
  const weights = crew.map((_, i) => Math.max(1, 6 - i)); // AMB-01 busiest ... tapering off
  const pickAmbulance = (): string => {
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    for (let i = 0; i < crew.length; i += 1) {
      r -= weights[i];
      if (r <= 0) return crew[i];
    }
    return crew[0];
  };

  const plans: Plan[] = [];
  let n = 1;
  for (let daysAgo = 28; daysAgo >= 0; daysAgo -= 1) {
    const perDay = daysAgo === 0 ? 3 : 1 + Math.floor(rand() * 3); // 1-3 a day, 3 today
    for (let k = 0; k < perDay; k += 1) {
      const roll = rand();
      const kind: Plan['kind'] = roll < 0.68 ? 'completed' : roll < 0.82 ? 'reassigned' : roll < 0.92 ? 'declined' : 'expired';
      plans.push({ n: n++, daysAgo, hourOfDay: 6 + Math.floor(rand() * 16), ambulanceId: pickAmbulance(), kind });
    }
  }

  // One case still in progress, on an ambulance with no open assignment.
  const busy = new Set(
    (await prisma.assignment.findMany({ where: { closedAt: null }, select: { ambulanceId: true } })).map((a) => a.ambulanceId),
  );
  const freeAmb = crew.find((id) => !busy.has(id));
  if (freeAmb) plans.push({ n: n++, daysAgo: 0, hourOfDay: 0, ambulanceId: freeAmb, kind: 'active' });

  // 4. Write everything.
  let accepted = 0;
  let ignored = 0;
  const now = Date.now();

  for (const plan of plans) {
    const id = String(plan.n).padStart(4, '0');
    const requestId = `REQ-DR-${id}`;
    const patientId = `PAT-DR-${id}`;
    const hospital = pick(hospitals);
    const severity = pick(SEVERITIES);
    const amb = ambulances.find((a) => a.ambulanceId === plan.ambulanceId)!;

    // Time of the dispatch, never in the future.
    const assignedAt =
      plan.kind === 'active'
        ? new Date(now - 25 * 60_000)
        : plan.daysAgo === 0
          ? new Date(now - (2 + (plan.n % 5)) * HOUR - Math.floor(rand() * 40) * 60_000)
          : new Date(now - plan.daysAgo * DAY - (plan.hourOfDay % 12) * HOUR - Math.floor(rand() * 30) * 60_000);
    const createdAt = new Date(assignedAt.getTime() - (3 + Math.floor(rand() * 6)) * 60_000);
    const closedAt = new Date(assignedAt.getTime() + (35 + Math.floor(rand() * 70)) * 60_000);

    await prisma.patient.create({
      data: { patientId, name: NAMES[plan.n % NAMES.length], age: 18 + Math.floor(rand() * 65), contact: `98${String(45000000 + plan.n * 137).slice(0, 8)}` },
    });

    const distanceKm = new Prisma.Decimal((1.5 + rand() * 8).toFixed(2));
    const base = {
      hospital: { connect: { hospitalId: hospital.hospitalId } },
      distanceKm,
      readinessScore: 70 + Math.floor(rand() * 31),
      partialFlag: rand() < 0.2,
      reason: `${severity} - sample case for the driver report. ${hospital.name} had a free bed.`,
    };

    const outcome = pick(OUTCOMES);
    const requestData = {
      requestId,
      patient: { connect: { patientId } },
      dispatcher: { connect: { userId: dispatcher.userId } },
      lat: amb.lat + (rand() - 0.5) * 0.01,
      lon: amb.lon + (rand() - 0.5) * 0.01,
      severity,
      createdAt,
    };

    if (plan.kind === 'declined' || plan.kind === 'expired') {
      // Never reached the road: must NOT appear in the report.
      await prisma.emergencyRequest.create({
        data: {
          ...requestData,
          status: 'QUEUED',
          assignments: {
            create: {
              ...base,
              ambulance: { connect: { ambulanceId: plan.ambulanceId } },
              assignedAt,
              hospitalDecision: plan.kind === 'declined' ? HospitalDecision.DECLINED : HospitalDecision.PENDING,
              hospitalDecidedAt: plan.kind === 'declined' ? new Date(assignedAt.getTime() + 3 * 60_000) : null,
              hospitalDecisionNote: plan.kind === 'declined' ? 'No bed available (sample)' : null,
              closedAt: new Date(assignedAt.getTime() + 6 * 60_000),
              closedReason: plan.kind === 'declined' ? 'DECLINED' : 'EXPIRED',
            },
          },
        },
      });
      ignored += 1;
      continue;
    }

    if (plan.kind === 'active') {
      await prisma.emergencyRequest.create({
        data: {
          ...requestData,
          status: 'ASSIGNED',
          assignments: {
            create: {
              ...base,
              ambulance: { connect: { ambulanceId: plan.ambulanceId } },
              assignedAt,
              hospitalDecision: HospitalDecision.ACCEPTED,
              hospitalDecidedAt: new Date(assignedAt.getTime() + 2 * 60_000),
              closedAt: null,
            },
          },
        },
      });
      await prisma.ambulance.update({ where: { ambulanceId: plan.ambulanceId }, data: { status: 'BUSY' } });
      accepted += 1;
      continue;
    }

    if (plan.kind === 'reassigned') {
      // First ambulance was sent, then the case moved to a different one.
      const otherId = crew.find((c) => c !== plan.ambulanceId && c !== undefined) ?? plan.ambulanceId;
      const firstId = `ASG-DR-${id}A`;
      const handoverAt = new Date(assignedAt.getTime() + (8 + Math.floor(rand() * 10)) * 60_000);
      const finalClose = new Date(handoverAt.getTime() + (30 + Math.floor(rand() * 50)) * 60_000);
      await prisma.emergencyRequest.create({
        data: {
          ...requestData,
          status: 'CLOSED',
          outcome,
          assignments: {
            create: [
              {
                ...base,
                assignmentId: firstId,
                ambulance: { connect: { ambulanceId: plan.ambulanceId } },
                assignedAt,
                hospitalDecision: HospitalDecision.ACCEPTED,
                hospitalDecidedAt: new Date(assignedAt.getTime() + 2 * 60_000),
                closedAt: handoverAt,
                closedReason: 'REASSIGNED',
              },
              {
                ...base,
                assignmentId: `ASG-DR-${id}B`,
                ambulance: { connect: { ambulanceId: otherId } },
                assignedAt: handoverAt,
                hospitalDecision: HospitalDecision.ACCEPTED,
                hospitalDecidedAt: new Date(handoverAt.getTime() + 60_000),
                closedAt: finalClose,
                closedReason: 'CLOSED',
                outcome,
                reassignedFromId: firstId,
              },
            ],
          },
        },
      });
      accepted += 2;
      continue;
    }

    // completed
    await prisma.emergencyRequest.create({
      data: {
        ...requestData,
        status: 'CLOSED',
        outcome,
        assignments: {
          create: {
            ...base,
            ambulance: { connect: { ambulanceId: plan.ambulanceId } },
            assignedAt,
            hospitalDecision: HospitalDecision.ACCEPTED,
            hospitalDecidedAt: new Date(assignedAt.getTime() + 2 * 60_000),
            closedAt,
            closedReason: 'CLOSED',
            outcome,
          },
        },
      },
    });
    accepted += 1;
  }

  const total = await prisma.assignment.count({ where: { hospitalDecision: 'ACCEPTED', requestId: { contains: '-DR-' } } });
  console.log('[driver-seed] done');
  console.table({ 'counted cases (accepted)': accepted, 'ignored offers (declined/expired)': ignored, 'accepted rows in DB': total });
  console.log('[driver-seed] open Driver report, pick "30 days" and refresh.');
}

main()
  .catch((error) => {
    console.error('[driver-seed] failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });