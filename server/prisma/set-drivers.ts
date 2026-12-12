/**
 * Sets driver + paramedic details on every ambulance and prints what the
 * database holds afterwards. Safe to re-run.
 *
 *   cd server
 *   npx tsx prisma/set-drivers.ts
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const CREW = [
  ['Manjunath Hiremath', 'Kavya Patil'],
  ['Raju Kamble', 'Sunita Naik'],
  ['Shivanand Bhat', 'Deepak Rao'],
  ['Irfan Mulla', 'Pooja Desai'],
  ['Basavaraj Goudar', 'Anil Kulkarni'],
  ['Prakash Naik', 'Rekha Shetty'],
  ['Santosh Jadhav', 'Vijay Hegde'],
  ['Mahesh Kadam', 'Asha Joshi'],
  ['Ayub Sheikh', 'Nikhil Pawar'],
  ['Ramesh Hosamani', 'Lata Badiger'],
];

async function main(): Promise<void> {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://missing');
  console.log(`[drivers] database: ${url.hostname}:${url.port}${url.pathname}`);

  const ambulances = await prisma.ambulance.findMany({ orderBy: { ambulanceId: 'asc' } });
  console.log(`[drivers] ambulances found: ${ambulances.length}`);

  for (const [i, amb] of ambulances.entries()) {
    const [driver, paramedic] = CREW[i % CREW.length];
    await prisma.ambulance.update({
      where: { ambulanceId: amb.ambulanceId },
      data: {
        driverName: driver,
        driverPhone: `98451001${String(i + 1).padStart(2, '0')}`,
        paramedicName: paramedic,
        paramedicPhone: `98451002${String(i + 1).padStart(2, '0')}`,
      },
    });
  }

  const after = await prisma.ambulance.findMany({
    orderBy: { ambulanceId: 'asc' },
    select: { ambulanceId: true, regNo: true, driverName: true, driverPhone: true },
  });
  console.table(after);
}

main()
  .catch((error) => {
    console.error('[drivers] failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });