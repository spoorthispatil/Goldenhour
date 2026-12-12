import { BloodRequestStatus, DonorResponseStatus } from '@prisma/client';
import { prisma } from '../db/prisma';
import { maskPhone, sendSms } from '../notifications/providers';
import { haversineKm } from '../utils/geo';
import type {
  BankSmsInput,
  BloodBankInput,
  BloodRequestInput,
  DonorResponse,
} from '../validation/blood';
import { dispatchBloodRequest } from './notificationService';
import { PortalError } from './prebookingService';

/**
 * Blood bank directory and shortage alerts.
 *
 * The directory is shared: every hospital sees all saved blood banks, ordered
 * by straight-line distance from its own coordinates, and always with the phone
 * number visible so staff can call even when SMS is unavailable. A shortage
 * alert is broadcast to every registered patient, regardless of blood group,
 * and each reply is stored so the hospital sees who is on the way.
 */

const hospitalLocation = { hospitalId: true, name: true, lat: true, lon: true } as const;

function bankSelect() {
  return {
    bloodBankId: true,
    name: true,
    phone: true,
    address: true,
    city: true,
    lat: true,
    lon: true,
    notes: true,
    createdByHospitalId: true,
    createdAt: true,
  } as const;
}

async function ownHospital(hospitalId: string) {
  const hospital = await prisma.hospital.findUnique({
    where: { hospitalId },
    select: hospitalLocation,
  });
  if (!hospital) {
    throw new PortalError('HOSPITAL_NOT_FOUND', 404, 'This hospital account has no hospital record.');
  }
  return hospital;
}

export async function listBloodBanks(hospitalId: string) {
  const hospital = await ownHospital(hospitalId);
  const banks = await prisma.bloodBank.findMany({
    orderBy: [{ name: 'asc' }],
    take: 200,
    select: bankSelect(),
  });

  const rows = banks.map((bank) => ({
    bloodBankId: bank.bloodBankId,
    name: bank.name,
    phone: bank.phone,
    address: bank.address,
    city: bank.city,
    lat: bank.lat,
    lon: bank.lon,
    notes: bank.notes,
    createdAt: bank.createdAt.toISOString(),
    ownedByMyHospital: bank.createdByHospitalId === hospitalId,
    distanceKm: haversineKm({ lat: hospital.lat, lon: hospital.lon }, bank),
  }));

  rows.sort((a, b) => a.distanceKm - b.distanceKm || a.name.localeCompare(b.name));

  return {
    hospital: { hospitalId: hospital.hospitalId, name: hospital.name, lat: hospital.lat, lon: hospital.lon },
    banks: rows,
    count: rows.length,
  };
}

export async function createBloodBank(hospitalId: string, input: BloodBankInput) {
  await ownHospital(hospitalId);
  const bank = await prisma.bloodBank.create({
    data: { ...input, createdByHospitalId: hospitalId },
    select: bankSelect(),
  });
  return {
    bloodBankId: bank.bloodBankId,
    name: bank.name,
    phone: bank.phone,
    address: bank.address,
    city: bank.city,
    lat: bank.lat,
    lon: bank.lon,
    notes: bank.notes,
    createdAt: bank.createdAt.toISOString(),
  };
}

export async function deleteBloodBank(hospitalId: string, bloodBankId: string) {
  const bank = await prisma.bloodBank.findUnique({
    where: { bloodBankId },
    select: { createdByHospitalId: true },
  });
  if (!bank) {
    throw new PortalError('BLOOD_BANK_NOT_FOUND', 404, 'That blood bank is not in the directory.');
  }
  if (bank.createdByHospitalId !== hospitalId) {
    throw new PortalError(
      'BLOOD_BANK_NOT_YOURS',
      403,
      'Only the hospital that added this blood bank can remove it.',
    );
  }
  await prisma.bloodBank.delete({ where: { bloodBankId } });
  return { removed: 1 };
}

/** Texts one blood bank about the shortage and records the attempt. */
export async function sendBloodBankSms(
  hospitalId: string,
  bloodBankId: string,
  input: BankSmsInput,
) {
  const hospital = await ownHospital(hospitalId);
  const bank = await prisma.bloodBank.findUnique({
    where: { bloodBankId },
    select: { bloodBankId: true, name: true, phone: true },
  });
  if (!bank) {
    throw new PortalError('BLOOD_BANK_NOT_FOUND', 404, 'That blood bank is not in the directory.');
  }

  const units = `${input.unitsNeeded} unit${input.unitsNeeded === 1 ? '' : 's'}`;
  const message = [
    `${hospital.name} needs ${units} of ${input.bloodGroup} blood urgently.`,
    input.note ? `Note: ${input.note}` : '',
    'Please reply with availability. - GoldenHour',
  ]
    .filter(Boolean)
    .join(' ');

  const result = await sendSms({ to: bank.phone, text: message });

  await prisma.bloodBankOutreach.create({
    data: {
      hospitalId,
      bloodBankId,
      bloodGroup: input.bloodGroup,
      unitsNeeded: input.unitsNeeded,
      message,
      status: result.status,
      provider: result.provider,
      detail: result.detail,
    },
  });

  const messageForStaff =
    result.status === 'SENT'
      ? `SMS sent to ${bank.name} on ${maskPhone(bank.phone)}.`
      : result.status === 'SKIPPED'
        ? `SMS is not configured on this server (${result.detail ?? 'no provider'}), so nothing was sent. Call ${bank.name} on ${bank.phone}.`
        : `The SMS provider rejected the message (${result.detail ?? 'unknown error'}). Call ${bank.name} on ${bank.phone}.`;

  return {
    status: result.status,
    provider: result.provider,
    detail: result.detail,
    message: messageForStaff,
    bank: { bloodBankId: bank.bloodBankId, name: bank.name, phone: bank.phone },
  };
}

const responseSelect = {
  status: true,
  note: true,
  respondedAt: true,
  patient: { select: { patientId: true, name: true, age: true, contact: true, bloodGroup: true, city: true } },
} as const;

function mapHospitalRequest(row: {
  bloodRequestId: string;
  bloodGroup: string;
  unitsNeeded: number;
  note: string | null;
  status: BloodRequestStatus;
  channels: string[];
  createdAt: Date;
  closedAt: Date | null;
  hospital: { hospitalId: string; name: string; lat: number; lon: number };
  responses: {
    status: DonorResponseStatus;
    note: string | null;
    respondedAt: Date;
    patient: {
      patientId: string;
      name: string;
      age: number;
      contact: string;
      bloodGroup: string | null;
      city: string | null;
    };
  }[];
}) {
  const onMyWay = row.responses.filter((response) => response.status === DonorResponseStatus.ON_MY_WAY);
  return {
    bloodRequestId: row.bloodRequestId,
    bloodGroup: row.bloodGroup,
    unitsNeeded: row.unitsNeeded,
    note: row.note,
    status: row.status,
    channels: row.channels,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    hospital: row.hospital,
    donorsOnWay: onMyWay.length,
    responses: onMyWay.map((response) => ({
      patientId: response.patient.patientId,
      name: response.patient.name,
      age: response.patient.age,
      contact: response.patient.contact,
      bloodGroup: response.patient.bloodGroup,
      city: response.patient.city,
      note: response.note,
      respondedAt: response.respondedAt.toISOString(),
    })),
  };
}

export async function listHospitalBloodRequests(hospitalId: string) {
  const rows = await prisma.bloodRequest.findMany({
    where: { hospitalId },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: 50,
    include: {
      hospital: { select: hospitalLocation },
      responses: {
        where: { status: DonorResponseStatus.ON_MY_WAY },
        orderBy: { respondedAt: 'asc' },
        select: responseSelect,
      },
    },
  });
  return rows.map(mapHospitalRequest);
}

export async function createBloodRequest(
  hospitalId: string,
  userId: string,
  input: BloodRequestInput,
) {
  await ownHospital(hospitalId);
  const request = await prisma.bloodRequest.create({
    data: {
      hospitalId,
      createdBy: userId,
      bloodGroup: input.bloodGroup,
      unitsNeeded: input.unitsNeeded,
      note: input.note,
      channels: input.channels,
    },
    include: { hospital: { select: hospitalLocation }, responses: { select: responseSelect } },
  });

  const delivery = await dispatchBloodRequest(request.bloodRequestId);
  const units = `${request.unitsNeeded} unit${request.unitsNeeded === 1 ? '' : 's'}`;

  return {
    request: mapHospitalRequest(request),
    delivery,
    message:
      delivery.recipients === 0
        ? 'No patients are registered yet, so there was nobody to alert.'
        : `Alert sent to ${delivery.recipients} registered patient(s) about ${units} of ${request.bloodGroup} blood. ${delivery.sent} message(s) accepted, ${delivery.skipped} skipped, ${delivery.failed} failed.`,
  };
}

export async function closeBloodRequest(hospitalId: string, bloodRequestId: string) {
  const request = await prisma.bloodRequest.findUnique({
    where: { bloodRequestId },
    select: { hospitalId: true, status: true },
  });
  if (!request || request.hospitalId !== hospitalId) {
    throw new PortalError('BLOOD_REQUEST_NOT_FOUND', 404, 'That blood request does not exist.');
  }
  if (request.status === BloodRequestStatus.CLOSED) {
    return { bloodRequestId, status: BloodRequestStatus.CLOSED, alreadyClosed: true };
  }
  await prisma.bloodRequest.update({
    where: { bloodRequestId },
    data: { status: BloodRequestStatus.CLOSED, closedAt: new Date() },
  });
  return { bloodRequestId, status: BloodRequestStatus.CLOSED, alreadyClosed: false };
}

/**
 * Open alerts plus anything this patient answered in the last week, so a donor
 * can still see the hospital after the shortage closes.
 */
export async function listPatientBloodRequests(patientId: string) {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const rows = await prisma.bloodRequest.findMany({
    where: {
      OR: [
        { status: BloodRequestStatus.OPEN },
        { createdAt: { gte: weekAgo } },
        { responses: { some: { patientId } } },
      ],
    },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: 30,
    include: {
      hospital: { select: hospitalLocation },
      responses: {
        select: { patientId: true, status: true, note: true, respondedAt: true },
      },
    },
  });

  return rows.map((row) => {
    const mine = row.responses.find((response) => response.patientId === patientId) ?? null;
    return {
      bloodRequestId: row.bloodRequestId,
      bloodGroup: row.bloodGroup,
      unitsNeeded: row.unitsNeeded,
      note: row.note,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      closedAt: row.closedAt?.toISOString() ?? null,
      hospital: row.hospital,
      donorsOnWay: row.responses.filter(
        (response) => response.status === DonorResponseStatus.ON_MY_WAY,
      ).length,
      myResponse: mine
        ? {
            status: mine.status,
            note: mine.note,
            respondedAt: mine.respondedAt.toISOString(),
          }
        : null,
    };
  });
}

export async function respondToBloodRequest(
  patientId: string,
  bloodRequestId: string,
  status: DonorResponse,
  note: string | null,
) {
  const request = await prisma.bloodRequest.findUnique({
    where: { bloodRequestId },
    select: { status: true },
  });
  if (!request) {
    throw new PortalError('BLOOD_REQUEST_NOT_FOUND', 404, 'That blood request does not exist.');
  }
  if (request.status === BloodRequestStatus.CLOSED) {
    throw new PortalError('BLOOD_REQUEST_CLOSED', 409, 'That request is already closed.');
  }

  const response = await prisma.bloodRequestResponse.upsert({
    where: { bloodRequestId_patientId: { bloodRequestId, patientId } },
    create: { bloodRequestId, patientId, status, note },
    update: { status, note },
    select: { status: true, note: true, respondedAt: true },
  });

  const donorsOnWay = await prisma.bloodRequestResponse.count({
    where: { bloodRequestId, status: DonorResponseStatus.ON_MY_WAY },
  });

  return {
    bloodRequestId,
    myResponse: {
      status: response.status,
      note: response.note,
      respondedAt: response.respondedAt.toISOString(),
    },
    donorsOnWay,
    message:
      status === DonorResponseStatus.ON_MY_WAY
        ? 'The hospital has been told you are on your way.'
        : 'Your response was withdrawn. The hospital will not expect you.',
  };
}
