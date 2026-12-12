import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { sweepOffers } from '../src/services/alertScheduler';
import { autoDispatchRequest } from '../src/services/autoDispatchService';
import { notifyHospitalOfIncoming } from '../src/notifications/hospitalAlerts';

const app = createApp();

const dispatcher = request.agent(app);
const hospitalA = request.agent(app);
const hospitalB = request.agent(app);
const patientA = request.agent(app);
const patientB = request.agent(app);

const PASSWORD = 'HospitalPass123';
let hospitalAId = '';
let hospitalBId = '';
let ambulanceId = '';
let patientAId = '';
let patientBId = '';

async function createEmergency(
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const response = await dispatcher
    .post('/api/emergency-requests')
    .send({
      patientName: 'Test Patient',
      patientAge: 45,
      contact: '9845000123',
      lat: 15.3647,
      lon: 75.124,
      severity: 'HIGH',
      bloodGroupNeeded: 'O+',
      medicineNeeded: 'Adrenaline',
      ...overrides,
    })
    .expect(201);
  return response.body.request.requestId as string;
}

beforeAll(async () => {
  // The database starts empty; create everything through the public API.
  const alpha = await request(app).post('/api/auth/register/hospital').send({
    hospitalName: 'Alpha General Hospital',
    lat: 15.3647,
    lon: 75.124,
    totalBeds: 100,
    username: 'alpha.staff',
    password: PASSWORD,
  });
  expect(alpha.status).toBe(201);
  hospitalAId = alpha.body.user.hospitalId;

  const beta = await request(app).post('/api/auth/register/hospital').send({
    hospitalName: 'Beta Care Hospital',
    lat: 15.45,
    lon: 75.2,
    totalBeds: 50,
    username: 'beta.staff',
    password: PASSWORD,
  });
  expect(beta.status).toBe(201);
  hospitalBId = beta.body.user.hospitalId;

  await request(app).post('/api/auth/register/dispatcher').send({
    username: 'dispatch.test',
    password: PASSWORD,
  }).expect(201);

  await dispatcher.post('/api/auth/login').send({
    username: 'dispatch.test',
    password: PASSWORD,
  }).expect(200);

  // Hospital staff registrations start PENDING; a dispatcher approves them.
  await dispatcher
    .patch(`/api/admin/staff/${alpha.body.user.userId}`)
    .send({ action: 'APPROVE' })
    .expect(200);
  await dispatcher
    .patch(`/api/admin/staff/${beta.body.user.userId}`)
    .send({ action: 'APPROVE' })
    .expect(200);

  await hospitalA.post('/api/auth/login').send({
    username: 'alpha.staff',
    password: PASSWORD,
  }).expect(200);
  await hospitalB.post('/api/auth/login').send({
    username: 'beta.staff',
    password: PASSWORD,
  }).expect(200);

  await hospitalA.post('/api/hospital/resources/import').send({
    totalBeds: 100,
    freeBeds: 10,
    bloodStock: [
      { group: 'O+', units: 5 },
      { group: 'B-', units: 0 },
    ],
    medicineStock: [
      { medicine: 'Adrenaline', units: 10 },
      { medicine: 'Tetanus Toxoid', units: 0 },
    ],
  }).expect(201);

  // Beta has no free beds, so matching must exclude it.
  await hospitalB.post('/api/hospital/resources/import').send({
    totalBeds: 50,
    freeBeds: 0,
    bloodStock: [{ group: 'O+', units: 1 }],
    medicineStock: [{ medicine: 'Adrenaline', units: 5 }],
  }).expect(201);

  const ambulance = await dispatcher.post('/api/ambulances').send({
    regNo: 'KA-25-AB-1234',
    lat: 15.3647,
    lon: 75.124,
  }).expect(201);
  ambulanceId = ambulance.body.ambulance.ambulanceId;

  const firstPatient = await request(app).post('/api/auth/register/patient').send({
    name: 'Asha Patil',
    age: 34,
    contact: '9845000111',
    username: 'asha.patient',
    password: PASSWORD,
  });
  expect(firstPatient.status).toBe(201);
  patientAId = firstPatient.body.user.patientId;

  const secondPatient = await request(app).post('/api/auth/register/patient').send({
    name: 'Ravi Kumar',
    age: 51,
    contact: '9845000222',
    username: 'ravi.patient',
    password: PASSWORD,
  });
  expect(secondPatient.status).toBe(201);
  patientBId = secondPatient.body.user.patientId;

  await patientA.post('/api/auth/login').send({
    username: 'asha.patient',
    password: PASSWORD,
  }).expect(200);
  await patientB.post('/api/auth/login').send({
    username: 'ravi.patient',
    password: PASSWORD,
  }).expect(200);
});

describe('self-registration', () => {
  it('creates a hospital with no free beds and a working login', async () => {
    const me = await hospitalA.get('/api/auth/me').expect(200);
    expect(me.body.user.role).toBe('HOSPITAL');
    expect(me.body.user.hospitalId).toBe(hospitalAId);
  });

  it('rejects a duplicate username, a short password and missing beds', async () => {
    const duplicate = await request(app).post('/api/auth/register/hospital').send({
      hospitalName: 'Duplicate Hospital',
      lat: 15.36,
      lon: 75.12,
      totalBeds: 10,
      username: 'alpha.staff',
      password: PASSWORD,
    });
    expect(duplicate.status).toBe(409);

    await request(app).post('/api/auth/register/dispatcher').send({
      username: 'new.dispatcher',
      password: 'short',
    }).expect(400);

    await request(app).post('/api/auth/register/hospital').send({
      hospitalName: 'No Beds Hospital',
      lat: 15.36,
      lon: 75.12,
      totalBeds: 0,
      username: 'nobeds.staff',
      password: PASSWORD,
    }).expect(400);
  });

  it('keeps role guards in both directions', async () => {
    await request(app).get('/api/queue').expect(401);
    await hospitalA.get('/api/queue').expect(403);
    await dispatcher.get('/api/hospital/resources').expect(403);
  });

  it('serves the public summary with the registered hospitals', async () => {
    const response = await request(app).get('/api/public/summary').expect(200);
    expect(response.body.stats.hospitals).toBe(2);
  });
});

describe('dataset import and individual stock', () => {
  it('imports the hospital dataset and returns it', async () => {
    const response = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(response.body.hospital.hospitalId).toBe(hospitalAId);
    expect(response.body.hospital.totalBeds).toBe(100);
    expect(response.body.hospital.freeBeds).toBe(10);
    expect(
      response.body.hospital.bloodStock.find(
        (row: { group: string }) => row.group === 'O+',
      ).units,
    ).toBe(5);
    expect(response.body.hospital.medicineStock).toHaveLength(2);
  });

  it('isolates hospitals from each other', async () => {
    const beta = await hospitalB.get('/api/hospital/resources').expect(200);
    expect(beta.body.hospital.hospitalId).toBe(hospitalBId);
    expect(beta.body.hospital.freeBeds).toBe(0);
    expect(beta.body.hospital.medicineStock).toHaveLength(1);
  });

  it('rejects an invalid dataset atomically', async () => {
    const invalid = await hospitalA.post('/api/hospital/resources/import').send({
      totalBeds: 100,
      freeBeds: 200,
      bloodStock: [{ group: 'Z+', units: 1 }],
      medicineStock: [],
    });
    expect(invalid.status).toBe(400);

    const stillIntact = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(stillIntact.body.hospital.freeBeds).toBe(10);
  });

  it('adds a new medicine and a new blood group individually', async () => {
    await hospitalA.patch('/api/hospital/resources').send({
      medicineStock: [{ medicine: 'Morphine', units: 20 }],
    }).expect(200);
    await hospitalA.patch('/api/hospital/resources').send({
      bloodStock: [{ group: 'A-', units: 3 }],
    }).expect(200);

    const response = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(
      response.body.hospital.medicineStock.find(
        (row: { medicine: string }) => row.medicine === 'Morphine',
      ).units,
    ).toBe(20);
    expect(
      response.body.hospital.bloodStock.find(
        (row: { group: string }) => row.group === 'A-',
      ).units,
    ).toBe(3);
  });

  it('rejects out-of-range individual values and over-capacity beds', async () => {
    await hospitalA.patch('/api/hospital/resources').send({ freeBeds: 999 }).expect(400);
    await hospitalA.patch('/api/hospital/resources').send({ freeBeds: -1 }).expect(400);
    await hospitalA.patch('/api/hospital/resources').send({}).expect(400);
  });

  it('edits the licensed bed count and keeps free beds within it', async () => {
    const raised = await hospitalA
      .patch('/api/hospital/resources')
      .send({ totalBeds: 120 })
      .expect(200);
    expect(raised.body.hospital.totalBeds).toBe(120);
    expect(raised.body.changes.totalBeds).toBe(120);

    // 5 licensed beds cannot hold the 10 beds that are currently free.
    const belowFree = await hospitalA
      .patch('/api/hospital/resources')
      .send({ totalBeds: 5 })
      .expect(400);
    expect(belowFree.body.code).toBe('TOTAL_BEDS_BELOW_FREE_BEDS');

    await hospitalA.patch('/api/hospital/resources').send({ totalBeds: 0 }).expect(400);
    await hospitalA.patch('/api/hospital/resources').send({ totalBeds: 12.5 }).expect(400);

    // Restore the imported capacity for the tests that follow.
    const restored = await hospitalA
      .patch('/api/hospital/resources')
      .send({ totalBeds: 100, freeBeds: 10 })
      .expect(200);
    expect(restored.body.hospital.totalBeds).toBe(100);
  });

  it('removes one blood group or medicine without touching the rest', async () => {
    await hospitalA.patch('/api/hospital/resources').send({
      bloodStock: [{ group: 'AB-', units: 2 }],
      medicineStock: [{ medicine: 'Doxycycline', units: 4 }],
    }).expect(200);

    const before = await hospitalA.get('/api/hospital/resources').expect(200);
    const bloodBefore = before.body.hospital.bloodStock.length as number;
    const medicineBefore = before.body.hospital.medicineStock.length as number;

    await hospitalA.delete('/api/hospital/resources/blood/AB-').expect(200);
    // Medicine names are matched case-insensitively.
    await hospitalA.delete('/api/hospital/resources/medicine/doxycycline').expect(200);

    // The same row cannot be removed twice, and an invalid group is refused.
    await hospitalA.delete('/api/hospital/resources/blood/AB-').expect(404);
    await hospitalA.delete('/api/hospital/resources/medicine/Doxycycline').expect(404);
    await hospitalA.delete('/api/hospital/resources/blood/ZZ').expect(400);

    // Scoped to the session's hospital, and hospital staff only.
    await hospitalB.delete('/api/hospital/resources/blood/O-').expect(404);
    await dispatcher.delete('/api/hospital/resources/blood/O+').expect(403);
    await patientA.delete('/api/hospital/resources/medicine/Adrenaline').expect(403);

    const after = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(after.body.hospital.bloodStock).toHaveLength(bloodBefore - 1);
    expect(after.body.hospital.medicineStock).toHaveLength(medicineBefore - 1);
    expect(
      after.body.hospital.bloodStock.some((row: { group: string }) => row.group === 'AB-'),
    ).toBe(false);
    expect(
      after.body.hospital.medicineStock.some(
        (row: { medicine: string }) => row.medicine === 'Doxycycline',
      ),
    ).toBe(false);

    // The untouched rows are still there.
    expect(
      after.body.hospital.bloodStock.some((row: { group: string }) => row.group === 'O+'),
    ).toBe(true);
    expect(
      after.body.hospital.medicineStock.some(
        (row: { medicine: string }) => row.medicine === 'Adrenaline',
      ),
    ).toBe(true);
  });
});

describe('fleet registration', () => {
  it('lists the fleet and refuses a duplicate registration number', async () => {
    const fleet = await dispatcher.get('/api/ambulances').expect(200);
    expect(fleet.body.count).toBe(1);

    const duplicate = await dispatcher.post('/api/ambulances').send({
      regNo: 'KA-25-AB-1234',
      lat: 15.36,
      lon: 75.12,
    });
    expect(duplicate.status).toBe(409);
  });

  it('validates coordinates and registration numbers', async () => {
    await dispatcher.post('/api/ambulances').send({
      regNo: 'X',
      lat: 200,
      lon: 75,
    }).expect(400);
  });
});

describe('patient portal access', () => {
  it('signs a patient in with a linked patient record', async () => {
    const me = await patientA.get('/api/auth/me').expect(200);
    expect(me.body.user.role).toBe('PATIENT');
    expect(me.body.user.patientId).toBe(patientAId);

    const overview = await patientA.get('/api/patient/overview').expect(200);
    expect(overview.body.profile.patientId).toBe(patientAId);
  });

  it('keeps patient, hospital and dispatcher areas apart', async () => {
    await patientA.get('/api/queue').expect(403);
    await hospitalA.get('/api/patient/overview').expect(403);
    await dispatcher.get('/api/patient/overview').expect(403);
  });

  it('validates patient registration fields', async () => {
    await request(app).post('/api/auth/register/patient').send({
      name: 'A',
      age: 200,
      contact: '123',
      username: 'bad.patient',
      password: 'short',
    }).expect(400);
  });
});

describe('hospital pre-booking', () => {
  /** A one-hour IST slot a few days ahead, on the hour in Asia/Kolkata. */
  const istSlot = (daysAhead: number, hour: number, minute = 0) => {
    const day = new Date(Date.now() + daysAhead * 86_400_000);
    const stamp = `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`;
    return new Date(
      `${stamp}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`,
    ).toISOString();
  };
  const slot = (daysAhead: number, hour: number) => istSlot(daysAhead, hour);

  it('creates a pending request with a slot and refuses duplicates', async () => {
    const created = await patientA.post('/api/patient/prebookings').send({
      hospitalId: hospitalAId,
      reason: 'Planned observation',
      slotStart: slot(1, 10),
    }).expect(201);
    expect(created.body.prebooking.status).toBe('PENDING');
    expect(created.body.prebooking.slotStart).toBe(slot(1, 10));

    // A slot is required, and it must sit on the hour in the future.
    await patientA.post('/api/patient/prebookings').send({
      hospitalId: hospitalAId,
      reason: 'No slot',
    }).expect(400);
    await patientA.post('/api/patient/prebookings').send({
      hospitalId: hospitalAId,
      reason: 'Past slot',
      slotStart: new Date(Date.now() - 86_400_000).toISOString(),
    }).expect(400);
    // 14:30 IST is not a slot boundary, and an IST 14:00 slot must be accepted
    // even though its UTC instant is 08:30.
    await patientA.post('/api/patient/prebookings').send({
      hospitalId: hospitalAId,
      reason: 'Half hour',
      slotStart: istSlot(1, 14, 30),
    }).expect(400);

    await patientA.post('/api/patient/prebookings').send({
      hospitalId: hospitalAId,
      reason: 'Again',
      slotStart: slot(1, 11),
    }).expect(409);

    const list = await patientA.get('/api/patient/prebookings').expect(200);
    expect(list.body.count).toBe(1);
  });

  it('reserves a bed, admits, discharges and releases the bed', async () => {
    const before = await hospitalA.get('/api/hospital/resources').expect(200);
    const freeBefore = before.body.hospital.freeBeds as number;

    const hospitalList = await hospitalA.get('/api/hospital/prebookings').expect(200);
    const prebooking = hospitalList.body.prebookings.find(
      (row: { patient?: { patientId: string } }) =>
        row.patient?.patientId === patientAId,
    );
    expect(prebooking).toBeTruthy();

    // Another patient cannot cancel it.
    await patientB
      .patch(`/api/patient/prebookings/${prebooking.prebookingId}/cancel`)
      .expect(404);

    const confirmed = await hospitalA
      .patch(`/api/hospital/prebookings/${prebooking.prebookingId}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    expect(confirmed.body.prebooking.status).toBe('CONFIRMED');

    const afterConfirm = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(afterConfirm.body.hospital.freeBeds).toBe(freeBefore - 1);

    const admitted = await hospitalA
      .patch(`/api/hospital/prebookings/${prebooking.prebookingId}`)
      .send({ action: 'ADMIT' })
      .expect(200);
    expect(admitted.body.prebooking.status).toBe('ADMITTED');
    expect(admitted.body.prebooking.admittedAt).toBeTruthy();

    const afterAdmit = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(afterAdmit.body.hospital.freeBeds).toBe(freeBefore - 1);

    const discharged = await hospitalA
      .patch(`/api/hospital/prebookings/${prebooking.prebookingId}`)
      .send({ action: 'DISCHARGE' })
      .expect(200);
    expect(discharged.body.prebooking.status).toBe('DISCHARGED');
    expect(discharged.body.prebooking.dischargedAt).toBeTruthy();

    const afterDischarge = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(afterDischarge.body.hospital.freeBeds).toBe(freeBefore);

    // A discharged booking no longer blocks a new request.
    await patientA.post('/api/patient/prebookings').send({
      hospitalId: hospitalAId,
      reason: 'Second visit',
      slotStart: slot(2, 11),
    }).expect(201);
  });

  it('turns a confirmed cancellation into a request the hospital approves', async () => {
    const before = await hospitalA.get('/api/hospital/resources').expect(200);
    const freeBefore = before.body.hospital.freeBeds as number;

    const hospitalList = await hospitalA.get('/api/hospital/prebookings').expect(200);
    const prebooking = hospitalList.body.prebookings.find(
      (row: { status: string; patient?: { patientId: string } }) =>
        row.status === 'PENDING' && row.patient?.patientId === patientAId,
    );
    expect(prebooking).toBeTruthy();

    await hospitalA
      .patch(`/api/hospital/prebookings/${prebooking.prebookingId}`)
      .send({ action: 'CONFIRM' })
      .expect(200);

    const requested = await patientA
      .patch(`/api/patient/prebookings/${prebooking.prebookingId}/cancel`)
      .send({ reason: 'Treated elsewhere' })
      .expect(200);
    expect(requested.body.prebooking.status).toBe('CANCEL_REQUESTED');
    expect(requested.body.prebooking.cancellationReason).toBe('Treated elsewhere');

    // The bed stays reserved while the request waits for the hospital.
    const duringRequest = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(duringRequest.body.hospital.freeBeds).toBe(freeBefore - 1);

    const approved = await hospitalA
      .patch(`/api/hospital/prebookings/${prebooking.prebookingId}`)
      .send({ action: 'APPROVE_CANCELLATION' })
      .expect(200);
    expect(approved.body.prebooking.status).toBe('CANCELLED');

    const afterApproval = await hospitalA.get('/api/hospital/resources').expect(200);
    expect(afterApproval.body.hospital.freeBeds).toBe(freeBefore);
  });

  it('rejects a pre-booking at a hospital with no free beds', async () => {
    await patientB.post('/api/patient/prebookings').send({
      hospitalId: hospitalBId,
      reason: 'No capacity',
      slotStart: slot(3, 12),
    }).expect(409);
  });
});

describe('donation campaigns', () => {
  let campaignId = '';

  it('lets a hospital publish a blood donation camp', async () => {
    const response = await hospitalA.post('/api/hospital/campaigns').send({
      type: 'BLOOD_DONATION',
      title: 'Campus blood donation camp',
      description: 'Open to all healthy donors above 18 years.',
      location: 'Hospital auditorium',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    }).expect(201);
    campaignId = response.body.campaign.campaignId;
    expect(response.body.campaign.type).toBe('BLOOD_DONATION');
  });

  it('notifies patients and tracks read receipts per patient', async () => {
    const first = await patientA.get('/api/patient/campaigns').expect(200);
    expect(first.body.unread).toBe(1);
    expect(first.body.campaigns[0].read).toBe(false);

    await patientA.post(`/api/patient/campaigns/${campaignId}/read`).expect(200);
    const afterRead = await patientA.get('/api/patient/campaigns').expect(200);
    expect(afterRead.body.unread).toBe(0);

    const secondPatient = await patientB.get('/api/patient/campaigns').expect(200);
    expect(secondPatient.body.unread).toBe(1);

    await patientB.post('/api/patient/campaigns/read-all').expect(200);
    const afterAll = await patientB.get('/api/patient/campaigns').expect(200);
    expect(afterAll.body.unread).toBe(0);
  });

  it('validates campaign dates and types', async () => {
    await hospitalA.post('/api/hospital/campaigns').send({
      type: 'BLOOD_DONATION',
      title: 'Bad date camp',
      description: 'This camp is far outside the allowed window.',
      location: 'Somewhere',
      startsAt: '2035-01-01T00:00:00.000Z',
    }).expect(400);
  });
});

describe('targeted notification delivery', () => {
  const future = () => new Date(Date.now() + 86_400_000).toISOString();

  it('saves delivery details and validates them', async () => {
    await patientA.patch('/api/patient/profile').send({
      email: 'not-an-email',
    }).expect(400);

    const saved = await patientA.patch('/api/patient/profile').send({
      email: 'asha@example.com',
      city: 'Hubballi',
      bloodGroup: 'O+',
    }).expect(200);
    expect(saved.body.profile.email).toBe('asha@example.com');
    expect(saved.body.profile.city).toBe('Hubballi');
    expect(saved.body.profile.bloodGroup).toBe('O+');

    const profile = await patientA.get('/api/patient/profile').expect(200);
    expect(profile.body.profile.notifySms).toBe(true);
    expect(Array.isArray(profile.body.pushDevices)).toBe(true);
  });

  it('only targets and shows a city campaign to matching patients', async () => {
    const created = await hospitalA.post('/api/hospital/campaigns').send({
      type: 'BLOOD_DONATION',
      title: 'Hubballi donor drive',
      description: 'A city-only camp for registered Hubballi patients.',
      location: 'Hubballi blood centre',
      startsAt: future(),
      audience: 'CITY',
      audienceValue: 'Hubballi',
      channels: ['EMAIL', 'PUSH'],
    }).expect(201);

    const campaignId = created.body.campaign.campaignId as string;
    expect(created.body.campaign.audience).toBe('CITY');
    expect(created.body.delivery.recipients).toBe(1);
    expect(created.body.delivery.channels.EMAIL.skipped).toBe(1);
    expect(created.body.delivery.channels.PUSH.skipped).toBe(1);
    expect(created.body.delivery.skippedReasons.EMAIL_NOT_CONFIGURED).toBe(1);
    expect(created.body.delivery.skippedReasons.NO_PUSH_SUBSCRIPTION).toBe(1);

    const matching = await patientA.get('/api/patient/campaigns').expect(200);
    expect(
      matching.body.campaigns.some(
        (campaign: { campaignId: string }) => campaign.campaignId === campaignId,
      ),
    ).toBe(true);

    const other = await patientB.get('/api/patient/campaigns').expect(200);
    expect(
      other.body.campaigns.some(
        (campaign: { campaignId: string }) => campaign.campaignId === campaignId,
      ),
    ).toBe(false);

    const report = await hospitalA
      .get(`/api/hospital/campaigns/${campaignId}/delivery`)
      .expect(200);
    expect(report.body.notifications).toHaveLength(2);
    expect(report.body.summary.recipients).toBe(1);
    expect(report.body.notifications[0].patientName).toBe('Asha Patil');

    await hospitalB.get(`/api/hospital/campaigns/${campaignId}/delivery`).expect(404);
  });

  it('skips a channel the patient opted out of', async () => {
    await patientA.patch('/api/patient/profile').send({ notifySms: false }).expect(200);

    const created = await hospitalA.post('/api/hospital/campaigns').send({
      type: 'ORGAN_DONATION',
      title: 'O+ organ donor registration',
      description: 'Registration camp for O positive organ donors.',
      location: 'Hospital annexe',
      startsAt: future(),
      audience: 'BLOOD_GROUP',
      audienceValue: 'O+',
      channels: ['SMS'],
    }).expect(201);

    expect(created.body.delivery.recipients).toBe(1);
    expect(created.body.delivery.skippedReasons.PATIENT_OPTED_OUT).toBe(1);
    expect(created.body.delivery.attempted).toBe(1);
  });

  it('rejects a missing audience value and unknown channels', async () => {
    const base = {
      type: 'BLOOD_DONATION',
      title: 'Validation camp',
      description: 'A camp used to check delivery validation rules.',
      location: 'Somewhere',
      startsAt: future(),
    };

    await hospitalA.post('/api/hospital/campaigns').send({
      ...base,
      audience: 'CITY',
      channels: ['EMAIL'],
    }).expect(400);

    await hospitalA.post('/api/hospital/campaigns').send({
      ...base,
      channels: [],
    }).expect(400);

    await hospitalA.post('/api/hospital/campaigns').send({
      ...base,
      channels: ['FAX'],
    }).expect(400);
  });

  it('registers and removes a browser push subscription', async () => {
    const key = await patientA.get('/api/patient/push/public-key').expect(200);
    expect(typeof key.body.publicKey).toBe('string');
    expect(key.body.publicKey.length).toBeGreaterThan(20);

    await patientA.post('/api/patient/push/subscriptions').send({
      endpoint: 'http://insecure.example/push',
      keys: { p256dh: 'BExampleKeyMaterial123', auth: 'authSecret123' },
    }).expect(400);

    const endpoint = `https://push.example.test/${Date.now()}`;
    await patientA.post('/api/patient/push/subscriptions').send({
      endpoint,
      keys: { p256dh: 'BExampleKeyMaterial123', auth: 'authSecret123' },
    }).expect(201);

    const profile = await patientA.get('/api/patient/profile').expect(200);
    expect(profile.body.pushDevices).toHaveLength(1);
    expect(profile.body.pushDevices[0].endpointHost).toBe('push.example.test');

    const removed = await patientA
      .delete('/api/patient/push/subscriptions')
      .send({ endpoint })
      .expect(200);
    expect(removed.body.removed).toBe(1);
  });

  it('accepts optional delivery details when a patient registers', async () => {
    const created = await request(app).post('/api/auth/register/patient').send({
      name: 'New Donor',
      age: 22,
      contact: '9845000999',
      email: 'new.donor@example.com',
      city: 'Dharwad',
      bloodGroup: 'A+',
      username: 'new.donor',
      password: PASSWORD,
    });
    expect(created.status).toBe(201);

    await request(app).post('/api/auth/register/patient').send({
      name: 'Bad Email',
      age: 30,
      contact: '9845000998',
      email: 'not-an-email',
      username: 'bad.email',
      password: PASSWORD,
    }).expect(400);
  });
});

describe('ranking and matching', () => {
  it('starts from an empty queue', async () => {
    const response = await dispatcher.get('/api/queue').expect(200);
    expect(response.body.stats.queued).toBe(0);
  });

  it('ranks a critical call above an older high call', async () => {
    const highId = await createEmergency({ severity: 'HIGH' });
    const criticalId = await createEmergency({ severity: 'CRITICAL' });

    const queue = await dispatcher.get('/api/queue').expect(200);
    expect(queue.body.items[0].requestId).toBe(criticalId);
    expect(queue.body.items[1].requestId).toBe(highId);
  });

  it('scores the stocked hospital 100 and excludes the zero-bed hospital', async () => {
    const requestId = await createEmergency();
    const response = await dispatcher
      .get('/api/hospitals/match')
      .query({ requestId })
      .expect(200);

    const alpha = response.body.hospitals.find(
      (row: { hospitalId: string }) => row.hospitalId === hospitalAId,
    );
    expect(alpha.score).toBe(100);
    expect(alpha.partialFlag).toBe(false);
    expect(
      response.body.excludedHospitals.some(
        (row: { hospitalId: string }) => row.hospitalId === hospitalBId,
      ),
    ).toBe(true);
  });

  it('reacts to blood stock and restores it', async () => {
    const requestId = await createEmergency();
    await hospitalA.patch('/api/hospital/resources').send({
      bloodStock: [{ group: 'O+', units: 0 }],
    }).expect(200);

    const after = await dispatcher
      .get('/api/hospitals/match')
      .query({ requestId })
      .expect(200);
    const row = after.body.hospitals.find(
      (item: { hospitalId: string }) => item.hospitalId === hospitalAId,
    );
    expect(row.score).toBe(60);
    expect(row.partialFlag).toBe(true);

    await hospitalA.patch('/api/hospital/resources').send({
      bloodStock: [{ group: 'O+', units: 5 }],
    }).expect(200);
  });

  it('validates and 404s unknown match requests', async () => {
    await dispatcher.get('/api/hospitals/match').expect(400);
    await dispatcher
      .get('/api/hospitals/match')
      .query({ requestId: 'REQ-2026-9999' })
      .expect(404);
  });
});

describe('assignment and closure', () => {
  it('reserves a bed and releases it on closure', async () => {
    const requestId = await createEmergency();
    const ambulances = await dispatcher
      .get('/api/ambulances/search')
      .query({ requestId })
      .expect(200);
    expect(ambulances.body.ambulances[0].ambulanceId).toBe(ambulanceId);

    const matches = await dispatcher
      .get('/api/hospitals/match')
      .query({ requestId })
      .expect(200);
    const target = matches.body.hospitals[0];
    const before = target.freeBeds;

    const assigned = await dispatcher.post('/api/assignments').send({
      requestId,
      ambulanceId,
      hospitalId: target.hospitalId,
    }).expect(201);
    const assignmentId = assigned.body.assignment.assignmentId as string;
    expect(assigned.body.assignment.hospital.remainingFreeBeds).toBe(before - 1);

    const closed = await dispatcher
      .post(`/api/assignments/${assignmentId}/close`)
      .expect(200);
    expect(closed.body.assignment.requestStatus).toBe('CLOSED');
    expect(closed.body.assignment.ambulance.status).toBe('AVAILABLE');
    expect(closed.body.assignment.hospital.freeBeds).toBe(before);

    const history = await dispatcher.get('/api/assignments').query({ limit: 50 }).expect(200);
    const stored = history.body.assignments.find(
      (row: { assignmentId: string }) => row.assignmentId === assignmentId,
    );
    expect(stored.closedAt).not.toBeNull();

    await dispatcher.post(`/api/assignments/${assignmentId}/close`).expect(409);
  });

  it('validates intake on the server', async () => {
    const response = await dispatcher.post('/api/emergency-requests').send({
      patientName: 'Invalid Contact',
      patientAge: 50,
      contact: '12345',
      lat: 15.36,
      lon: 75.12,
      severity: 'HIGH',
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('VALIDATION_ERROR');
  });
});

describe('patient-raised ambulance call', () => {
  it('creates a queued call tied to the signed-in patient', async () => {
    const response = await patientA.post('/api/patient/requests').send({
      lat: 15.3647,
      lon: 75.124,
      severity: 'CRITICAL',
      bloodGroupNeeded: 'O+',
      medicineNeeded: 'Adrenaline',
    }).expect(201);

    expect(response.body.request.patient.patientId).toBe(patientAId);
    expect(response.body.request.status).toBe('QUEUED');
    const requestId = response.body.request.requestId as string;

    const mine = await patientA.get('/api/patient/requests').expect(200);
    expect(mine.body.requests[0].requestId).toBe(requestId);

    const others = await patientB.get('/api/patient/requests').expect(200);
    expect(
      others.body.requests.some((row: { requestId: string }) => row.requestId === requestId),
    ).toBe(false);

    const queue = await dispatcher.get('/api/queue').expect(200);
    expect(
      queue.body.items.some((row: { requestId: string }) => row.requestId === requestId),
    ).toBe(true);
  });

  it('takes identity from the account, not the body', async () => {
    const response = await patientB.post('/api/patient/requests').send({
      lat: 15.36,
      lon: 75.12,
      severity: 'LOW',
      patientName: 'Someone Else',
      contact: '0000000000',
    }).expect(201);
    expect(response.body.request.patient.patientId).toBe(patientBId);
    expect(response.body.request.patient.name).toBe('Ravi Kumar');
  });
});

describe('blood bank directory and shortage alerts', () => {
  let bloodBankId = '';
  let bloodRequestId = '';

  it('saves a blood bank and lists it nearest-first with its phone number', async () => {
    const created = await hospitalA
      .post('/api/hospital/blood/banks')
      .send({
        name: 'City Blood Centre',
        phone: '+91 836 123 4567',
        address: 'PB Road, Vidyanagar',
        city: 'Hubballi',
        lat: 15.3648,
        lon: 75.1241,
        notes: '24x7, platelets available',
      })
      .expect(201);
    bloodBankId = created.body.bloodBank.bloodBankId as string;

    const list = await hospitalA.get('/api/hospital/blood/banks').expect(200);
    expect(list.body.banks[0].bloodBankId).toBe(bloodBankId);
    expect(list.body.banks[0].phone).toBe('+91 836 123 4567');
    expect(list.body.banks[0].distanceKm).toBeLessThan(1);
    expect(list.body.banks[0].ownedByMyHospital).toBe(true);

    // The directory is shared, but only the hospital that added a bank can remove it.
    const other = await hospitalB.get('/api/hospital/blood/banks').expect(200);
    expect(
      other.body.banks.some((bank: { bloodBankId: string }) => bank.bloodBankId === bloodBankId),
    ).toBe(true);
    await hospitalB.delete(`/api/hospital/blood/banks/${bloodBankId}`).expect(403);

    // Patients and dispatchers cannot read the hospital directory.
    await patientA.get('/api/hospital/blood/banks').expect(403);
    await dispatcher.get('/api/hospital/blood/banks').expect(403);
  });

  it('validates the blood bank details', async () => {
    await hospitalA
      .post('/api/hospital/blood/banks')
      .send({ name: 'X', phone: 'abc', address: 'A', city: 'H', lat: 200, lon: 75 })
      .expect(400);
  });

  it('records an SMS attempt and names the phone when SMS is not configured', async () => {
    const sent = await hospitalA
      .post(`/api/hospital/blood/banks/${bloodBankId}/sms`)
      .send({ bloodGroup: 'O-', unitsNeeded: 2, note: 'Needed within 2 hours' })
      .expect(200);
    expect(['SENT', 'SKIPPED']).toContain(sent.body.status);
    // The staff message must always include the number they can call.
    expect(sent.body.message).toContain('+91 836 123 4567');
    expect(sent.body.bank.phone).toBe('+91 836 123 4567');

    await hospitalA
      .post(`/api/hospital/blood/banks/${bloodBankId}/sms`)
      .send({ bloodGroup: 'Z+', unitsNeeded: 0 })
      .expect(400);
  });

  it('alerts every patient, whatever their blood group, and records replies', async () => {
    const created = await hospitalA
      .post('/api/hospital/blood/requests')
      .send({
        bloodGroup: 'O-',
        unitsNeeded: 2,
        note: 'Surgery at 6 pm',
        channels: ['EMAIL', 'SMS'],
      })
      .expect(201);
    bloodRequestId = created.body.request.bloodRequestId as string;
    expect(created.body.request.status).toBe('OPEN');
    expect(created.body.delivery.recipients).toBeGreaterThanOrEqual(2);
    expect(created.body.delivery.skippedReasons.EMAIL_NOT_CONFIGURED).toBeGreaterThanOrEqual(1);

    // Patient B has no blood group set and still receives the O- alert.
    const feedB = await patientB.get('/api/patient/blood/requests').expect(200);
    expect(
      feedB.body.requests.some(
        (request: { bloodRequestId: string }) => request.bloodRequestId === bloodRequestId,
      ),
    ).toBe(true);

    const reply = await patientB
      .post(`/api/patient/blood/requests/${bloodRequestId}/respond`)
      .send({ status: 'ON_MY_WAY', note: 'Leaving now' })
      .expect(200);
    expect(reply.body.donorsOnWay).toBe(1);

    const hospitalView = await hospitalA.get('/api/hospital/blood/requests').expect(200);
    const alert = hospitalView.body.requests.find(
      (request: { bloodRequestId: string }) => request.bloodRequestId === bloodRequestId,
    );
    expect(alert.donorsOnWay).toBe(1);
    expect(alert.responses[0].name).toBe('Ravi Kumar');
    expect(alert.responses[0].contact).toBe('9845000222');

    // A donor can withdraw, and withdrawn replies stop counting.
    const withdrawn = await patientB
      .post(`/api/patient/blood/requests/${bloodRequestId}/respond`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(withdrawn.body.donorsOnWay).toBe(0);

    await patientB
      .post(`/api/patient/blood/requests/${bloodRequestId}/respond`)
      .send({ status: 'ON_MY_WAY' })
      .expect(200);

    // Another hospital cannot see or close this request.
    await hospitalB.patch(`/api/hospital/blood/requests/${bloodRequestId}`).send({ action: 'CLOSE' }).expect(404);

    const closed = await hospitalA
      .patch(`/api/hospital/blood/requests/${bloodRequestId}`)
      .send({ action: 'CLOSE' })
      .expect(200);
    expect(closed.body.status).toBe('closed');

    await patientA
      .post(`/api/patient/blood/requests/${bloodRequestId}/respond`)
      .send({ status: 'ON_MY_WAY' })
      .expect(409);
  });

  it('rejects an invalid shortage alert', async () => {
    await hospitalA
      .post('/api/hospital/blood/requests')
      .send({ bloodGroup: 'Z+', unitsNeeded: 0, channels: [] })
      .expect(400);
  });
});

describe('stock tracking, low-stock alerts and audit log', () => {
  it('returns safety thresholds and computes low-stock alerts', async () => {
    const response = await hospitalA.get('/api/hospital/resources').expect(200);
    const oPositive = response.body.hospital.bloodStock.find(
      (row: { group: string }) => row.group === 'O+',
    );
    expect(oPositive.units).toBe(5);
    expect(oPositive.minimum).toBe(10);

    const adrenaline = response.body.hospital.medicineStock.find(
      (row: { medicine: string }) => row.medicine === 'Adrenaline',
    );
    expect(adrenaline.minimum).toBe(10);

    // Rows at or below their threshold are reported with the shortfall.
    const alert = response.body.alerts.find(
      (row: { kind: string; item: string }) =>
        row.kind === 'BLOOD' && row.item === 'O+',
    );
    expect(alert.units).toBe(5);
    expect(alert.minimum).toBe(10);
    expect(alert.shortfall).toBe(5);
    expect(response.body.alerts.every((row: { units: number; minimum: number }) => row.units <= row.minimum)).toBe(true);
  });

  it('records a reasoned stock movement and an audit entry with the actor', async () => {
    await hospitalA
      .patch('/api/hospital/resources')
      .send({
        bloodStock: [{ group: 'O+', units: 12 }],
        reason: 'RESTOCK',
        note: 'Morning delivery from the blood bank',
      })
      .expect(200);

    const history = await hospitalA
      .get('/api/hospital/resources/history')
      .query({ limit: 25 })
      .expect(200);
    const movement = history.body.movements.find(
      (row: { kind: string; item: string; newUnits: number }) =>
        row.kind === 'BLOOD' && row.item === 'O+' && row.newUnits === 12,
    );
    expect(movement.previousUnits).toBe(5);
    expect(movement.delta).toBe(7);
    expect(movement.reason).toBe('RESTOCK');
    expect(movement.note).toBe('Morning delivery from the blood bank');
    expect(movement.actorName).toBe('alpha.staff');

    const audit = history.body.audits.find(
      (row: { action: string }) => row.action === 'RESOURCE_UPDATE',
    );
    expect(audit.detail).toContain('O+ blood 5 -> 12 units (RESTOCK)');
    expect(audit.actorName).toBe('alpha.staff');
  });

  it('changes a safety threshold without inventing a stock movement', async () => {
    const before = await hospitalA
      .get('/api/hospital/resources/history')
      .query({ limit: 100 })
      .expect(200);
    const movementsBefore = before.body.movements.length as number;

    const updated = await hospitalA
      .patch('/api/hospital/resources')
      .send({ bloodStock: [{ group: 'O+', minimum: 20 }] })
      .expect(200);
    const oPositive = updated.body.hospital.bloodStock.find(
      (row: { group: string }) => row.group === 'O+',
    );
    expect(oPositive.units).toBe(12);
    expect(oPositive.minimum).toBe(20);
    expect(
      updated.body.alerts.find(
        (row: { item: string }) => row.item === 'O+',
      ).shortfall,
    ).toBe(8);

    const after = await hospitalA
      .get('/api/hospital/resources/history')
      .query({ limit: 100 })
      .expect(200);
    expect(after.body.movements.length).toBe(movementsBefore);
    const audit = after.body.audits.find(
      (row: { detail: string }) => row.detail.includes('minimum 10 -> 20'),
    );
    expect(audit).toBeTruthy();
  });

  it('rejects invalid thresholds, reasons and notes', async () => {
    await hospitalA
      .patch('/api/hospital/resources')
      .send({ bloodStock: [{ group: 'O+', minimum: 10_000 }] })
      .expect(400);
    await hospitalA
      .patch('/api/hospital/resources')
      .send({ bloodStock: [{ group: 'O+' }] })
      .expect(400);
    await hospitalA
      .patch('/api/hospital/resources')
      .send({ bloodStock: [{ group: 'O+', units: 5 }], reason: 'THEFT' })
      .expect(400);
    await hospitalA
      .patch('/api/hospital/resources')
      .send({ bloodStock: [{ group: 'O+', units: 5 }], note: 'x'.repeat(301) })
      .expect(400);
  });

  it('logs a full dataset import and its removals', async () => {
    await hospitalA
      .post('/api/hospital/resources/import')
      .send({
        totalBeds: 100,
        freeBeds: 10,
        bloodStock: [{ group: 'O+', units: 12 }],
        medicineStock: [{ medicine: 'Adrenaline', units: 10 }],
      })
      .expect(201);

    const history = await hospitalA
      .get('/api/hospital/resources/history')
      .query({ limit: 100 })
      .expect(200);
    const audit = history.body.audits.find(
      (row: { action: string }) => row.action === 'DATASET_IMPORT',
    );
    expect(audit.detail).toContain('Imported 100 beds');
    expect(audit.actorName).toBe('alpha.staff');

    // A medicine that the import removed is in the ledger with delta 0 units.
    const removed = history.body.movements.find(
      (row: { item: string; newUnits: number }) =>
        row.item === 'Morphine' && row.newUnits === 0,
    );
    expect(removed).toBeTruthy();
    expect(removed.reason).toBe('IMPORT');

    // Existing thresholds survive the re-import.
    const resources = await hospitalA.get('/api/hospital/resources').expect(200);
    const oPositive = resources.body.hospital.bloodStock.find(
      (row: { group: string }) => row.group === 'O+',
    );
    expect(oPositive.minimum).toBe(20);
  });

  it('records a removal and isolates the history per hospital', async () => {
    await hospitalA
      .patch('/api/hospital/resources')
      .send({ bloodStock: [{ group: 'AB-', units: 2 }] })
      .expect(200);
    await hospitalA.delete('/api/hospital/resources/blood/AB-').expect(200);

    const history = await hospitalA
      .get('/api/hospital/resources/history')
      .query({ limit: 50 })
      .expect(200);
    const removal = history.body.movements.find(
      (row: { item: string; reason: string }) =>
        row.item === 'AB-' && row.reason === 'REMOVAL',
    );
    expect(removal.delta).toBe(-2);
    expect(history.body.audits.some((row: { action: string }) => row.action === 'RESOURCE_DELETE')).toBe(true);

    // Beta's history never includes Alpha's O+ delivery.
    const other = await hospitalB
      .get('/api/hospital/resources/history')
      .query({ limit: 100 })
      .expect(200);
    expect(
      other.body.movements.some(
        (row: { item: string; delta: number }) => row.item === 'O+' && row.delta === 7,
      ),
    ).toBe(false);

    await request(app).get('/api/hospital/resources/history').expect(401);
    await dispatcher.get('/api/hospital/resources/history').expect(403);
    await patientA.get('/api/hospital/resources/history').expect(403);
    await hospitalA
      .get('/api/hospital/resources/history')
      .query({ limit: 0 })
      .expect(400);
    await hospitalA
      .get('/api/hospital/resources/history')
      .query({ limit: 'x' })
      .expect(400);
  });
});

describe('fleet management, case lifecycle, accounts and approvals', () => {
  const caseHospital = request.agent(app);
  const newPatient = request.agent(app);
  let caseHospitalId = '';
  let fleetAmbulanceId = '';
  let secondAmbulanceId = '';
  let caseRequestId = '';
  let openAssignmentId = '';
  let firstEpisodeId = '';

  it('edits crew and position, then deactivates a vehicle from dispatch', async () => {
    const created = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9101', lat: 15.36, lon: 75.12 })
      .expect(201);
    fleetAmbulanceId = created.body.ambulance.ambulanceId;

    const updated = await dispatcher
      .patch(`/api/ambulances/${fleetAmbulanceId}`)
      .send({
        driverName: 'Ramesh Gowda',
        driverPhone: '9845000999',
        paramedicName: 'Neha Kulkarni',
        paramedicPhone: '9845000888',
        lat: 15.3651,
        lon: 75.1244,
        status: 'AVAILABLE',
      })
      .expect(200);
    expect(updated.body.ambulance.crew.driverName).toBe('Ramesh Gowda');
    expect(updated.body.ambulance.location.lat).toBeCloseTo(15.3651);

    const fleet = await dispatcher.get('/api/ambulances').expect(200);
    const listed = fleet.body.fleet.find(
      (row: { ambulanceId: string }) => row.ambulanceId === fleetAmbulanceId,
    );
    expect(listed.crew.paramedicName).toBe('Neha Kulkarni');
    expect(listed.active).toBe(true);

    const requestId = await createEmergency({ severity: 'LOW' });
    const before = await dispatcher
      .get('/api/ambulances/search')
      .query({ requestId })
      .expect(200);
    expect(
      before.body.ambulances.some(
        (row: { ambulanceId: string }) => row.ambulanceId === fleetAmbulanceId,
      ),
    ).toBe(true);

    const retired = await dispatcher
      .patch(`/api/ambulances/${fleetAmbulanceId}`)
      .send({ active: false })
      .expect(200);
    expect(retired.body.ambulance.active).toBe(false);

    const after = await dispatcher
      .get('/api/ambulances/search')
      .query({ requestId })
      .expect(200);
    expect(
      after.body.ambulances.some(
        (row: { ambulanceId: string }) => row.ambulanceId === fleetAmbulanceId,
      ),
    ).toBe(false);
    expect(after.body.search.excluded.INACTIVE).toBeGreaterThanOrEqual(1);

    await dispatcher
      .patch(`/api/ambulances/${fleetAmbulanceId}`)
      .send({ active: true })
      .expect(200);
  });

  it('rejects bad fleet input and keeps fleet routes dispatcher-only', async () => {
    await dispatcher
      .patch('/api/ambulances/not-an-id')
      .send({ active: false })
      .expect(400);
    await dispatcher
      .patch(`/api/ambulances/${fleetAmbulanceId}`)
      .send({ driverPhone: 'not-a-phone' })
      .expect(400);
    await hospitalA.get('/api/ambulances').expect(403);
    await patientA
      .patch(`/api/ambulances/${fleetAmbulanceId}/location`)
      .send({ lat: 15.3, lon: 75.1 })
      .expect(403);
  });

  it('registers hospital staff as pending until a dispatcher approves', async () => {
    const gamma = await request(app)
      .post('/api/auth/register/hospital')
      .send({
        hospitalName: 'Gamma Case Hospital',
        lat: 15.37,
        lon: 75.13,
        totalBeds: 20,
        username: 'gamma.staff',
        password: PASSWORD,
      })
      .expect(201);
    expect(gamma.body.status).toBe('pending_approval');
    caseHospitalId = gamma.body.user.hospitalId;

    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ username: 'gamma.staff', password: PASSWORD })
      .expect(403);
    expect(blocked.body.code).toBe('ACCOUNT_PENDING');

    const pendingList = await dispatcher.get('/api/admin/staff').expect(200);
    expect(
      pendingList.body.staff.some(
        (row: { username: string }) => row.username === 'gamma.staff',
      ),
    ).toBe(true);
    await hospitalA.get('/api/admin/staff').expect(403);

    await dispatcher
      .patch(`/api/admin/staff/${gamma.body.user.userId}`)
      .send({ action: 'APPROVE' })
      .expect(200);

    await caseHospital
      .post('/api/auth/login')
      .send({ username: 'gamma.staff', password: PASSWORD })
      .expect(200);

    await caseHospital
      .post('/api/hospital/resources/import')
      .send({
        totalBeds: 20,
        freeBeds: 20,
        bloodStock: [{ group: 'O+', units: 10 }],
        medicineStock: [{ medicine: 'Adrenaline', units: 10 }],
      })
      .expect(201);
  });

  it('records an outcome, keeps the timeline and reopens a closed case', async () => {
    const second = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9102', lat: 15.36, lon: 75.12 })
      .expect(201);
    secondAmbulanceId = second.body.ambulance.ambulanceId;

    caseRequestId = await createEmergency({ severity: 'CRITICAL' });
    const assigned = await dispatcher
      .post('/api/assignments')
      .send({
        requestId: caseRequestId,
        ambulanceId: fleetAmbulanceId,
        hospitalId: caseHospitalId,
      })
      .expect(201);
    openAssignmentId = assigned.body.assignment.assignmentId;
    firstEpisodeId = openAssignmentId;

    const closed = await dispatcher
      .post(`/api/assignments/${openAssignmentId}/close`)
      .send({ outcome: 'ADMITTED', outcomeNotes: 'Kept for overnight observation.' })
      .expect(200);
    expect(closed.body.assignment.outcome).toBe('ADMITTED');

    const history = await dispatcher
      .get(`/api/emergency-requests/${caseRequestId}/history`)
      .expect(200);
    expect(history.body.request.status).toBe('CLOSED');
    expect(history.body.request.outcome).toBe('ADMITTED');
    expect(history.body.events.map((event: { type: string }) => event.type)).toEqual(
      expect.arrayContaining(['CREATED', 'ASSIGNED', 'CLOSED']),
    );
    expect(history.body.assignments[0].closedReason).toBe('CLOSED');

    const reopened = await dispatcher
      .post(`/api/emergency-requests/${caseRequestId}/reopen`)
      .send({ reason: 'Patient returned with complications.' })
      .expect(200);
    expect(reopened.body.status).toBe('reopened');
    expect(reopened.body.requestStatus).toBe('QUEUED');
    expect(reopened.body.reopenedCount).toBe(1);
    expect(reopened.body.previousOutcome).toBe('ADMITTED');

    const afterReopen = await dispatcher
      .get(`/api/emergency-requests/${caseRequestId}/history`)
      .expect(200);
    expect(afterReopen.body.request.reopenedCount).toBe(1);
    expect(
      afterReopen.body.events.some(
        (event: { type: string }) => event.type === 'REOPENED',
      ),
    ).toBe(true);

    const reassignedCase = await dispatcher
      .post('/api/assignments')
      .send({
        requestId: caseRequestId,
        ambulanceId: fleetAmbulanceId,
        hospitalId: caseHospitalId,
      })
      .expect(201);
    openAssignmentId = reassignedCase.body.assignment.assignmentId;

    const reassigned = await dispatcher
      .patch(`/api/assignments/${openAssignmentId}/reassign`)
      .send({ ambulanceId: secondAmbulanceId })
      .expect(200);
    expect(reassigned.body.assignment.previousAssignmentId).toBe(openAssignmentId);
    openAssignmentId = reassigned.body.assignment.assignmentId;

    const reassignedHistory = await dispatcher
      .get(`/api/emergency-requests/${caseRequestId}/history`)
      .expect(200);
    const openEpisodes = reassignedHistory.body.assignments.filter(
      (row: { closedAt: string | null }) => row.closedAt === null,
    );
    expect(openEpisodes).toHaveLength(1);
    expect(openEpisodes[0].ambulanceId).toBe(secondAmbulanceId);
    expect(
      reassignedHistory.body.events.some(
        (event: { type: string }) => event.type === 'REASSIGNED',
      ),
    ).toBe(true);

    const activity = await dispatcher
      .get('/api/cases/activity')
      .query({ limit: 50 })
      .expect(200);
    expect(
      activity.body.events.some(
        (event: { requestId: string }) => event.requestId === caseRequestId,
      ),
    ).toBe(true);

    await dispatcher
      .post(`/api/assignments/${openAssignmentId}/close`)
      .send({ outcome: 'TREATED_DISCHARGED' })
      .expect(200);
    expect(firstEpisodeId).toBeTruthy();
  });

  it('validates routing and geocoding without calling external providers in tests', async () => {
    await dispatcher.get('/api/dispatch/route').expect(400);
    const route = await dispatcher
      .get('/api/dispatch/route')
      .query({ fromLat: 15.36, fromLon: 75.12, toLat: 15.37, toLon: 75.13 })
      .expect(200);
    expect(route.body.route.source).toBe('straight-line');
    expect(route.body.route.etaMinutes).toBeGreaterThan(0);

    await dispatcher.get('/api/dispatch/geocode').query({ q: 'ab' }).expect(400);
    await patientA.get('/api/dispatch/route').query({}).expect(403);
  });

  it('edits the profile, verifies email and changes the password', async () => {
    const registered = await request(app)
      .post('/api/auth/register/patient')
      .send({
        name: 'Meera Rao',
        age: 29,
        contact: '9845000777',
        username: 'meera.account',
        password: PASSWORD,
      })
      .expect(201);
    expect(registered.body.user.role).toBe('PATIENT');

    await newPatient
      .post('/api/auth/login')
      .send({ username: 'meera.account', password: PASSWORD })
      .expect(200);

    const profile = await newPatient
      .patch('/api/account')
      .send({ fullName: 'Meera S Rao', email: 'meera.rao@example.com' })
      .expect(200);
    expect(profile.body.account.fullName).toBe('Meera S Rao');
    expect(profile.body.account.emailVerified).toBe(false);

    const verification = await newPatient
      .post('/api/account/email/verification')
      .expect(200);
    const devToken = verification.body.delivery.devToken as string;
    expect(devToken).toBeTruthy();

    const verified = await newPatient
      .post('/api/account/email/verify')
      .send({ token: devToken })
      .expect(200);
    expect(verified.body.account.emailVerified).toBe(true);

    await newPatient
      .post('/api/account/change-password')
      .send({ currentPassword: 'wrong-password', newPassword: 'NewPass12345' })
      .expect(401);

    await newPatient
      .post('/api/account/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'NewPass12345' })
      .expect(200);

    await request(app)
      .post('/api/auth/login')
      .send({ username: 'meera.account', password: PASSWORD })
      .expect(401);
    await request(app)
      .post('/api/auth/login')
      .send({ username: 'meera.account', password: 'NewPass12345' })
      .expect(200);

    const forgot = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: 'meera.account' })
      .expect(202);
    const resetToken = forgot.body.delivery.devToken as string;
    expect(resetToken).toBeTruthy();

    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, newPassword: 'ResetPass67890' })
      .expect(200);
    await request(app)
      .post('/api/auth/login')
      .send({ username: 'meera.account', password: 'ResetPass67890' })
      .expect(200);

    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, newPassword: 'OneMorePass123' })
      .expect(400);
  });
});

describe('typed beds and bed tracking', () => {
  const bedHospital = request.agent(app);
  let bedHospitalId = '';
  let bedAmbulanceId = '';
  let bedRequestId = '';
  let bedAssignmentId = '';

  it('defines ICU beds, tracks occupancy and keeps the aggregate in step', async () => {
    const registered = await request(app)
      .post('/api/auth/register/hospital')
      .send({
        hospitalName: 'Delta Bed Hospital',
        lat: 15.355,
        lon: 75.11,
        totalBeds: 10,
        username: 'delta.staff',
        password: PASSWORD,
      })
      .expect(201);
    bedHospitalId = registered.body.user.hospitalId;

    await dispatcher
      .patch(`/api/admin/staff/${registered.body.user.userId}`)
      .send({ action: 'APPROVE' })
      .expect(200);
    await bedHospital
      .post('/api/auth/login')
      .send({ username: 'delta.staff', password: PASSWORD })
      .expect(200);
    await bedHospital
      .post('/api/hospital/resources/import')
      .send({
        totalBeds: 10,
        freeBeds: 10,
        bloodStock: [{ group: 'O+', units: 5 }],
        medicineStock: [{ medicine: 'Adrenaline', units: 5 }],
      })
      .expect(201);

    const added = await bedHospital
      .post('/api/hospital/beds')
      .send({ bedType: 'ICU', count: 4, note: 'Second-floor ICU' })
      .expect(201);
    expect(added.body.totalBeds).toBe(14);
    expect(added.body.freeBeds).toBe(14);
    const icu = added.body.beds.find(
      (row: { bedType: string }) => row.bedType === 'ICU',
    );
    expect(icu.totalBeds).toBe(4);
    expect(icu.freeBeds).toBe(4);
    expect(
      added.body.movements.some(
        (row: { reason: string; bedType: string }) =>
          row.reason === 'ADDED' && row.bedType === 'ICU',
      ),
    ).toBe(true);

    const adjusted = await bedHospital
      .patch('/api/hospital/beds/ICU')
      .send({ freeBeds: 3, note: 'One ICU bed occupied by a walk-in' })
      .expect(200);
    expect(adjusted.body.freeBeds).toBe(13);
    const adjustedIcu = adjusted.body.beds.find(
      (row: { bedType: string }) => row.bedType === 'ICU',
    );
    expect(adjustedIcu.occupiedBeds).toBe(1);

    const resources = await bedHospital.get('/api/hospital/resources').expect(200);
    expect(resources.body.hospital.totalBeds).toBe(14);
    expect(resources.body.hospital.freeBeds).toBe(13);

    await bedHospital
      .post('/api/hospital/beds')
      .send({ bedType: 'PRIVATE', count: 2 })
      .expect(400);
    await bedHospital
      .post('/api/hospital/beds')
      .send({ bedType: 'ICU', count: 0 })
      .expect(400);
    await bedHospital
      .patch('/api/hospital/beds/ICU')
      .send({ totalBeds: 1, freeBeds: 5 })
      .expect(400);
    await bedHospital
      .patch('/api/hospital/beds/MATERNITY')
      .send({ freeBeds: 1 })
      .expect(400);

    await patientA.get('/api/hospital/beds').expect(403);
    await dispatcher.post('/api/hospital/beds').expect(403);
  });

  it('reserves the requested bed category on dispatch and releases it on closure', async () => {
    const ambulance = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9201', lat: 15.355, lon: 75.11 })
      .expect(201);
    bedAmbulanceId = ambulance.body.ambulance.ambulanceId;

    bedRequestId = await createEmergency({
      severity: 'CRITICAL',
      bedTypeNeeded: 'ICU',
    });
    const assigned = await dispatcher
      .post('/api/assignments')
      .send({
        requestId: bedRequestId,
        ambulanceId: bedAmbulanceId,
        hospitalId: bedHospitalId,
      })
      .expect(201);
    bedAssignmentId = assigned.body.assignment.assignmentId;
    expect(assigned.body.assignment.bedType).toBe('ICU');

    const afterReserve = await bedHospital.get('/api/hospital/beds').expect(200);
    const reservedIcu = afterReserve.body.beds.find(
      (row: { bedType: string }) => row.bedType === 'ICU',
    );
    expect(reservedIcu.freeBeds).toBe(2);
    expect(
      afterReserve.body.movements.some(
        (row: { reason: string; requestId: string }) =>
          row.reason === 'RESERVED' && row.requestId === bedRequestId,
      ),
    ).toBe(true);

    await dispatcher
      .post(`/api/assignments/${bedAssignmentId}/close`)
      .send({ outcome: 'ADMITTED' })
      .expect(200);

    const afterClose = await bedHospital.get('/api/hospital/beds').expect(200);
    const releasedIcu = afterClose.body.beds.find(
      (row: { bedType: string }) => row.bedType === 'ICU',
    );
    expect(releasedIcu.freeBeds).toBe(3);
    expect(
      afterClose.body.movements.some(
        (row: { reason: string; requestId: string }) =>
          row.reason === 'RELEASED' && row.requestId === bedRequestId,
      ),
    ).toBe(true);
  });

  it('tracks a mission to the patient, then to the hospital after pickup', async () => {
    await hospitalA
      .post('/api/hospital/resources/import')
      .send({
        totalBeds: 100,
        freeBeds: 10,
        bloodStock: [{ group: 'O+', units: 5 }],
        medicineStock: [{ medicine: 'Adrenaline', units: 5 }],
      })
      .expect(201);

    const ambulance = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9301', lat: 15.3647, lon: 75.124 })
      .expect(201);
    const ambulanceId = ambulance.body.ambulance.ambulanceId;

    const call = await patientA
      .post('/api/patient/requests')
      .send({
        lat: 15.3739,
        lon: 75.1039,
        severity: 'HIGH',
        bloodGroupNeeded: 'O+',
        bedTypeNeeded: 'ICU',
      })
      .expect(201);
    const requestId = call.body.request.requestId as string;

    const assigned = await dispatcher
      .post('/api/assignments')
      .send({ requestId, ambulanceId, hospitalId: hospitalAId })
      .expect(201);
    const assignmentId = assigned.body.assignment.assignmentId as string;

    const accepted = await hospitalA
      .patch(`/api/hospital/incoming/${assignmentId}/decision`)
      .send({ action: 'ACCEPT' })
      .expect(200);
    expect(accepted.body.decision).toBe('ACCEPTED');
    expect(accepted.body.requestStatus).toBe('ASSIGNED');

    const toPatient = await patientA.get(`/api/tracking/${requestId}`).expect(200);
    expect(toPatient.body.phase).toBe('TO_PATIENT');
    expect(toPatient.body.active).toBe(true);
    expect(toPatient.body.destination.kind).toBe('PATIENT');
    expect(toPatient.body.ambulance.regNo).toBe('KA-25-AB-9301');
    expect(toPatient.body.route.source).toBe('straight-line');
    expect(toPatient.body.route.geometry).toHaveLength(2);
    expect(toPatient.body.etaMinutes).toBeGreaterThan(0);

    await patientB.get(`/api/tracking/${requestId}`).expect(403);
    await hospitalB.get(`/api/tracking/${requestId}`).expect(403);
    const hospitalView = await hospitalA.get(`/api/tracking/${requestId}`).expect(200);
    expect(hospitalView.body.phase).toBe('TO_PATIENT');
    await request(app).get(`/api/tracking/${requestId}`).expect(401);

    const pickup = await dispatcher
      .post(`/api/assignments/${assignmentId}/pickup`)
      .expect(200);
    expect(pickup.body.status).toBe('picked_up');
    const duplicatePickup = await dispatcher
      .post(`/api/assignments/${assignmentId}/pickup`)
      .expect(200);
    expect(duplicatePickup.body.status).toBe('already_picked_up');

    const toHospital = await patientA.get(`/api/tracking/${requestId}`).expect(200);
    expect(toHospital.body.phase).toBe('TO_HOSPITAL');
    expect(toHospital.body.destination.kind).toBe('HOSPITAL');
    expect(toHospital.body.destination.name).toBe('Alpha General Hospital');

    const history = await dispatcher
      .get(`/api/emergency-requests/${requestId}/history`)
      .expect(200);
    expect(
      history.body.events.some(
        (event: { type: string }) => event.type === 'PICKED_UP',
      ),
    ).toBe(true);
    expect(
      history.body.events.some(
        (event: { type: string }) => event.type === 'HOSPITAL_ACCEPTED',
      ),
    ).toBe(true);

    await dispatcher
      .post(`/api/assignments/${assignmentId}/close`)
      .send({ outcome: 'ADMITTED' })
      .expect(200);
    const closed = await patientA.get(`/api/tracking/${requestId}`).expect(200);
    expect(closed.body.phase).toBe('CLOSED');
    expect(closed.body.missionStatus).toBe('COMPLETE');
    expect(closed.body.active).toBe(false);
  });

  it('returns a declined offer to the queue and releases its resources', async () => {
    const ambulance = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9302', lat: 15.37, lon: 75.12 })
      .expect(201);
    const ambulanceId = ambulance.body.ambulance.ambulanceId;
    const call = await patientA
      .post('/api/patient/requests')
      .send({ lat: 15.38, lon: 75.11, severity: 'MEDIUM' })
      .expect(201);
    const requestId = call.body.request.requestId as string;

    const assigned = await dispatcher
      .post('/api/assignments')
      .send({ requestId, ambulanceId, hospitalId: hospitalAId })
      .expect(201);
    expect(assigned.body.assignment.hospitalDecision).toBe('PENDING');
    const assignmentId = assigned.body.assignment.assignmentId as string;

    await hospitalB
      .patch(`/api/hospital/incoming/${assignmentId}/decision`)
      .send({ action: 'ACCEPT' })
      .expect(403);
    await expect(
      dispatcher.post(`/api/assignments/${assignmentId}/pickup`).expect(409),
    ).resolves.toBeDefined();

    const declined = await hospitalA
      .patch(`/api/hospital/incoming/${assignmentId}/decision`)
      .send({ action: 'DECLINE', note: 'ICU full on arrival' })
      .expect(200);
    expect(declined.body.decision).toBe('DECLINED');
    expect(declined.body.requestStatus).toBe('QUEUED');
    expect(declined.body.releasedAmbulance).toBe(true);
    expect(declined.body.releasedBed).toBe(true);

    const queue = await dispatcher.get('/api/queue').expect(200);
    expect(
      queue.body.items.some((item: { requestId: string }) => item.requestId === requestId),
    ).toBe(true);
    const fleet = await dispatcher.get('/api/ambulances').expect(200);
    expect(
      fleet.body.fleet.find(
        (row: { ambulanceId: string }) => row.ambulanceId === ambulanceId,
      ).status,
    ).toBe('AVAILABLE');

    const reassigned = await dispatcher
      .post('/api/assignments')
      .send({ requestId, ambulanceId, hospitalId: hospitalAId })
      .expect(201);
    expect(reassigned.body.assignment.hospitalDecision).toBe('PENDING');
  });

  it('resets the typed breakdown to GENERAL on a full dataset import', async () => {
    await bedHospital
      .post('/api/hospital/resources/import')
      .send({
        totalBeds: 8,
        freeBeds: 8,
        bloodStock: [{ group: 'O+', units: 2 }],
        medicineStock: [{ medicine: 'Adrenaline', units: 2 }],
      })
      .expect(201);

    const inventory = await bedHospital.get('/api/hospital/beds').expect(200);
    expect(inventory.body.totalBeds).toBe(8);
    expect(inventory.body.beds).toHaveLength(1);
    expect(inventory.body.beds[0].bedType).toBe('GENERAL');
    expect(inventory.body.beds[0].totalBeds).toBe(8);
    expect(
      inventory.body.movements.some(
        (row: { reason: string }) => row.reason === 'IMPORT',
      ),
    ).toBe(true);
  });
});

describe('automatic dispatch policy', () => {
  // The rest of the suite runs with AUTO_DISPATCH_ENABLED=false so calls wait
  // for the dispatch desk. This block turns the policy on for one call and
  // checks that intake really reserves a crew, a bed and an offer deadline.
  afterAll(() => {
    process.env.AUTO_DISPATCH_ENABLED = 'false';
  });

  it('reserves a crew and a free-bed hospital at intake when enabled', async () => {
    process.env.AUTO_DISPATCH_ENABLED = 'true';
    let assignmentId = '';
    try {
      const created = await dispatcher
        .post('/api/emergency-requests')
        .send({
          patientName: 'Auto Dispatch Patient',
          patientAge: 61,
          contact: '9845000777',
          lat: 15.3647,
          lon: 75.124,
          severity: 'CRITICAL',
          bloodGroupNeeded: 'O+',
        })
        .expect(201);

      const dispatch = created.body.dispatch;
      expect(dispatch.status).toBe('ASSIGNED');
      expect(dispatch.assignmentId).toBeTruthy();
      expect(dispatch.ambulanceRegNo).toBeTruthy();
      expect(dispatch.hospitalName).toBeTruthy();
      assignmentId = dispatch.assignmentId as string;

      const requestId = created.body.request.requestId as string;
      const stored = await dispatcher
        .get('/api/emergency-requests')
        .query({ limit: 200 })
        .expect(200);
      const row = stored.body.requests.find(
        (item: { requestId: string }) => item.requestId === requestId,
      );
      expect(row.status).toBe('ASSIGNED');

      // The receiving hospital has its own answer window on the new offer.
      const desk = await dispatcher.get('/api/assignments').query({ limit: 50 }).expect(200);
      const offer = desk.body.assignments.find(
        (item: { assignmentId: string }) => item.assignmentId === assignmentId,
      );
      expect(offer.offerExpiresAt).toBeTruthy();
      expect(offer.offerSecondsRemaining).toBeGreaterThan(0);

      const fleet = await dispatcher.get('/api/ambulances').expect(200);
      expect(
        fleet.body.fleet.find(
          (item: { regNo: string }) => item.regNo === dispatch.ambulanceRegNo,
        ).status,
      ).toBe('BUSY');
    } finally {
      // Switch the policy back before closing, so the closure does not drain
      // any of the calls the rest of the suite deliberately left queued.
      process.env.AUTO_DISPATCH_ENABLED = 'false';
      if (assignmentId) {
        await dispatcher
          .post(`/api/assignments/${assignmentId}/close`)
          .send({ outcome: 'CANCELLED' })
          .expect(200);
      }
    }
  });
});

describe('hospital alert lifecycle', () => {
  const expiryHospital = request.agent(app);
  const declineHospital = request.agent(app);
  const voiceHospital = request.agent(app);

  let expiryHospitalId = '';
  let declineHospitalId = '';
  let voiceHospitalId = '';
  let expiryAmbulanceId = '';
  let declineAmbulanceId = '';
  let voiceAmbulanceId = '';

  async function registerApprovedHospital(
    agent: ReturnType<typeof request.agent>,
    details: { name: string; username: string; lat: number; lon: number; beds: number },
  ): Promise<string> {
    const created = await request(app)
      .post('/api/auth/register/hospital')
      .send({
        hospitalName: details.name,
        lat: details.lat,
        lon: details.lon,
        totalBeds: details.beds,
        username: details.username,
        password: PASSWORD,
      })
      .expect(201);
    await dispatcher
      .patch(`/api/admin/staff/${created.body.user.userId}`)
      .send({ action: 'APPROVE' })
      .expect(200);
    await agent
      .post('/api/auth/login')
      .send({ username: details.username, password: PASSWORD })
      .expect(200);
    await agent
      .post('/api/hospital/resources/import')
      .send({
        totalBeds: details.beds,
        freeBeds: details.beds,
        bloodStock: [{ group: 'O+', units: 5 }],
        medicineStock: [{ medicine: 'Adrenaline', units: 5 }],
      })
      .expect(201);
    return created.body.user.hospitalId as string;
  }

  beforeAll(async () => {
    expiryHospitalId = await registerApprovedHospital(expiryHospital, {
      name: 'Expiry General Hospital',
      username: 'expiry.staff',
      lat: 15.4,
      lon: 75.2,
      beds: 3,
    });
    declineHospitalId = await registerApprovedHospital(declineHospital, {
      name: 'Decline General Hospital',
      username: 'decline.staff',
      lat: 15.42,
      lon: 75.22,
      beds: 3,
    });
    voiceHospitalId = await registerApprovedHospital(voiceHospital, {
      name: 'Voice General Hospital',
      username: 'voice.staff',
      lat: 15.44,
      lon: 75.24,
      beds: 4,
    });

    const expiryAmbulance = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9401', lat: 15.4, lon: 75.2 })
      .expect(201);
    expiryAmbulanceId = expiryAmbulance.body.ambulance.ambulanceId;
    const declineAmbulance = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9402', lat: 15.42, lon: 75.22 })
      .expect(201);
    declineAmbulanceId = declineAmbulance.body.ambulance.ambulanceId;
    const voiceAmbulance = await dispatcher
      .post('/api/ambulances')
      .send({ regNo: 'KA-25-AB-9403', lat: 15.44, lon: 75.24 })
      .expect(201);
    voiceAmbulanceId = voiceAmbulance.body.ambulance.ambulanceId;
  });

  async function closeOpenCase(requestId: string): Promise<void> {
    const open = await prisma.assignment.findFirst({
      where: { requestId, closedAt: null },
      orderBy: { assignedAt: 'desc' },
    });
    if (!open) return;
    await dispatcher
      .post(`/api/assignments/${open.assignmentId}/close`)
      .send({ outcome: 'TREATED_DISCHARGED' })
      .expect(200);
  }

  it('expires an unanswered offer through the sweeper and re-dispatches past that hospital', async () => {
    const requestId = await createEmergency({
      severity: 'HIGH',
      lat: 15.4,
      lon: 75.2,
    });

    const assigned = await dispatcher
      .post('/api/assignments')
      .send({ requestId, ambulanceId: expiryAmbulanceId, hospitalId: expiryHospitalId })
      .expect(201);
    const expiredAssignmentId = assigned.body.assignment.assignmentId as string;

    // Push the deadline into the past, then let the real background sweeper
    // (not a hand-called expiry helper) find it.
    await prisma.assignment.update({
      where: { assignmentId: expiredAssignmentId },
      data: { offerExpiresAt: new Date(Date.now() - 60_000) },
    });

    process.env.AUTO_DISPATCH_ENABLED = 'true';
    let sweep: Awaited<ReturnType<typeof sweepOffers>>;
    try {
      sweep = await sweepOffers();
    } finally {
      process.env.AUTO_DISPATCH_ENABLED = 'false';
    }
    expect(sweep.expired).toBeGreaterThanOrEqual(1);

    const expired = await prisma.assignment.findUniqueOrThrow({
      where: { assignmentId: expiredAssignmentId },
    });
    expect(expired.closedReason).toBe('EXPIRED');
    expect(expired.hospitalDecision).toBe('DECLINED');

    // The timeout is remembered like a decline, so the hospital can never be
    // offered this same call again.
    const decline = await prisma.requestHospitalDecline.findUnique({
      where: {
        requestId_hospitalId: { requestId, hospitalId: expiryHospitalId },
      },
    });
    expect(decline?.reason).toBe('EXPIRED');

    // The bed and crew were released, and the call was re-offered elsewhere.
    const resources = await expiryHospital.get('/api/hospital/resources').expect(200);
    expect(resources.body.hospital.freeBeds).toBe(3);

    const next = await prisma.assignment.findFirst({
      where: { requestId, closedAt: null },
    });
    expect(next).toBeTruthy();
    expect(next!.hospitalId).not.toBe(expiryHospitalId);

    const history = await dispatcher
      .get(`/api/emergency-requests/${requestId}/history`)
      .expect(200);
    expect(
      history.body.events.some((event: { message: string }) =>
        /deadline/i.test(event.message),
      ),
    ).toBe(true);

    await closeOpenCase(requestId);
  });

  it('keeps a hospital that declined out of every later automatic re-dispatch', async () => {
    const requestId = await createEmergency({ severity: 'MEDIUM', lat: 15.42, lon: 75.22 });
    const assigned = await dispatcher
      .post('/api/assignments')
      .send({ requestId, ambulanceId: declineAmbulanceId, hospitalId: declineHospitalId })
      .expect(201);

    const declined = await declineHospital
      .patch(`/api/hospital/incoming/${assigned.body.assignment.assignmentId}/decision`)
      .send({ action: 'DECLINE', note: 'No monitored bed tonight' })
      .expect(200);
    expect(declined.body.requestStatus).toBe('QUEUED');
    expect(declined.body.releasedAmbulance).toBe(true);
    expect(declined.body.releasedBed).toBe(true);

    const decline = await prisma.requestHospitalDecline.findUnique({
      where: {
        requestId_hospitalId: { requestId, hospitalId: declineHospitalId },
      },
    });
    expect(decline?.reason).toBe('DECLINED');
    expect(decline?.note).toBe('No monitored bed tonight');

    const resources = await declineHospital.get('/api/hospital/resources').expect(200);
    expect(resources.body.hospital.freeBeds).toBe(3);

    // A later automatic offer must honour the stored decline, not just the
    // single retry that followed the decline itself.
    process.env.AUTO_DISPATCH_ENABLED = 'true';
    let redispatch: Awaited<ReturnType<typeof autoDispatchRequest>>;
    try {
      redispatch = await autoDispatchRequest(requestId);
    } finally {
      process.env.AUTO_DISPATCH_ENABLED = 'false';
    }
    expect(redispatch.status).toBe('ASSIGNED');

    const next = await prisma.assignment.findFirst({
      where: { requestId, closedAt: null },
    });
    expect(next).toBeTruthy();
    expect(next!.hospitalId).not.toBe(declineHospitalId);
    expect(next!.hospitalId).toBe(
      (await prisma.assignment.findUniqueOrThrow({
        where: { assignmentId: redispatch.assignmentId! },
      })).hospitalId,
    );

    await closeOpenCase(requestId);
  });

  it('only places a voice call for CRITICAL calls when the hospital opts in', async () => {
    await voiceHospital
      .patch('/api/hospital/alerts')
      .send({
        alertEmail: 'voice@example.test',
        alertPhone: '+91 98450 00001',
        alertVoiceEnabled: true,
      })
      .expect(200);

    async function assignedTo(requestId: string): Promise<string> {
      const assigned = await dispatcher
        .post('/api/assignments')
        .send({ requestId, ambulanceId: voiceAmbulanceId, hospitalId: voiceHospitalId })
        .expect(201);
      return assigned.body.assignment.assignmentId as string;
    }

    // CRITICAL + opted in: email, SMS and a voice call are all attempted. The
    // voice provider has no Twilio keys in tests, so the record must say the
    // call was skipped for that reason rather than claiming it happened.
    const criticalId = await createEmergency({ severity: 'CRITICAL', lat: 15.44, lon: 75.24 });
    const criticalAssignment = await assignedTo(criticalId);
    const critical = await notifyHospitalOfIncoming(criticalAssignment);
    const voice = critical.channels.find((channel) => channel.channel === 'VOICE');
    expect(voice).toBeTruthy();
    expect(voice!.status).toBe('SKIPPED');
    expect(voice!.provider).toBe('twilio-voice');
    expect(voice!.detail).toBe('VOICE_NOT_CONFIGURED');

    const voiceHistory = await voiceHospital
      .get('/api/hospital/alerts')
      .query({ channel: 'VOICE', take: 20 })
      .expect(200);
    expect(voiceHistory.body.total).toBeGreaterThanOrEqual(1);
    expect(
      voiceHistory.body.deliveries.some(
        (row: { channel: string; detail: string }) =>
          row.channel === 'VOICE' && row.detail === 'VOICE_NOT_CONFIGURED',
      ),
    ).toBe(true);
    // Release the crew before offering the next patient with it.
    await closeOpenCase(criticalId);

    // HIGH never escalates to a call, even with voice enabled.
    const highId = await createEmergency({ severity: 'HIGH', lat: 15.44, lon: 75.24 });
    const highAssignment = await assignedTo(highId);
    const high = await notifyHospitalOfIncoming(highAssignment);
    expect(high.channels.some((channel) => channel.channel === 'VOICE')).toBe(false);
    await closeOpenCase(highId);

    // CRITICAL with voice switched off: no call either.
    await voiceHospital
      .patch('/api/hospital/alerts')
      .send({ alertVoiceEnabled: false })
      .expect(200);
    const optedOutId = await createEmergency({ severity: 'CRITICAL', lat: 15.44, lon: 75.24 });
    const optedOutAssignment = await assignedTo(optedOutId);
    const optedOut = await notifyHospitalOfIncoming(optedOutAssignment);
    expect(optedOut.channels.some((channel) => channel.channel === 'VOICE')).toBe(false);
    await closeOpenCase(optedOutId);
  });
});
