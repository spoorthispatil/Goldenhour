import { Router } from 'express';
import { HospitalDecision } from '@prisma/client';
import { prisma } from '../db/prisma';
import { asyncHandler } from '../middleware/asyncHandler';
import { verifyOfferToken } from '../notifications/offerToken';
import { emitRealtime } from '../realtime/realtime';
import {
  AssignmentError,
  decideHospitalOffer,
  type AssignmentActor,
} from '../services/assignmentService';
import { autoDispatchRequest } from '../services/autoDispatchService';
import { BED_TYPE_LABELS } from '../services/bedService';

export const offerLinkRouter = Router();

/**
 * One-tap offer links carried by the alert email and SMS.
 *
 * The token is the authorisation: it names the assignment and the hospital it
 * was issued for, is signed with the session secret and expires with the offer.
 * These routes therefore sit outside the role-guarded routers (nobody is signed
 * in on the phone that received the text), but they can only ever answer the
 * one offer named in the token.
 *
 * GET deliberately does not act, because mail scanners prefetch links; it
 * renders the offer and the page posts the decision.
 */

const LINK_ACTOR: AssignmentActor = { userId: 'offer-link', name: 'Alert link' };

function readToken(value: string | undefined) {
  return value ? verifyOfferToken(value) : null;
}

offerLinkRouter.get(
  '/:token',
  asyncHandler(async (req, res) => {
    const token = readToken(req.params.token);
    if (!token) {
      res.status(410).json({
        status: 'error',
        code: 'OFFER_LINK_INVALID',
        message: 'This offer link has expired. Open GoldenHour and sign in to answer the offer.',
      });
      return;
    }

    const assignment = await prisma.assignment.findUnique({
      where: { assignmentId: token.assignmentId },
      include: {
        hospital: { select: { hospitalId: true, name: true } },
        ambulance: { select: { regNo: true } },
        request: {
          select: {
            requestId: true,
            severity: true,
            patient: { select: { name: true, age: true } },
          },
        },
      },
    });

    if (!assignment || assignment.hospital.hospitalId !== token.hospitalId) {
      res.status(404).json({
        status: 'error',
        code: 'OFFER_NOT_FOUND',
        message: 'This offer no longer exists.',
      });
      return;
    }

    const state = assignment.closedAt
      ? assignment.closedReason === 'EXPIRED'
        ? 'EXPIRED'
        : assignment.closedReason === 'DECLINED'
          ? 'DECLINED'
          : 'CLOSED'
      : assignment.hospitalDecision === HospitalDecision.ACCEPTED
        ? 'ACCEPTED'
        : new Date() > (assignment.offerExpiresAt ?? new Date(0))
          ? 'EXPIRED'
          : 'PENDING';

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      hospitalName: assignment.hospital.name,
      requestId: assignment.request.requestId,
      severity: assignment.request.severity,
      patientName: assignment.request.patient.name,
      patientAge: assignment.request.patient.age,
      ambulanceRegNo: assignment.ambulance.regNo,
      bedType: BED_TYPE_LABELS[assignment.bedType],
      expiresAt: assignment.offerExpiresAt?.toISOString() ?? null,
      state,
      canDecide: state === 'PENDING' && !assignment.pickupAt,
    });
  }),
);

offerLinkRouter.post(
  '/:token/decision',
  asyncHandler(async (req, res) => {
    const token = readToken(req.params.token);
    if (!token) {
      res.status(410).json({
        status: 'error',
        code: 'OFFER_LINK_INVALID',
        message: 'This offer link has expired. Open GoldenHour and sign in to answer the offer.',
      });
      return;
    }

    const action = String(req.body?.action ?? '').trim().toUpperCase();
    if (action !== 'ACCEPT' && action !== 'DECLINE') {
      res.status(400).json({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Action must be ACCEPT or DECLINE.',
      });
      return;
    }

    try {
      const result = await decideHospitalOffer(
        token.assignmentId,
        token.hospitalId,
        action,
        'Answered from the alert link',
        LINK_ACTOR,
      );
      emitRealtime({
        entity: 'assignment',
        action: action === 'DECLINE' ? 'closed' : 'updated',
        requestId: result.requestId,
        assignmentId: result.assignmentId,
        hospitalId: result.hospitalId,
      });
      emitRealtime({ entity: 'case', action: 'updated', requestId: result.requestId });
      emitRealtime({ entity: 'emergency', action: 'updated', requestId: result.requestId });
      emitRealtime({ entity: 'hospital', action: 'updated', hospitalId: result.hospitalId });

      if (result.status === 'declined') {
        const redispatch = await autoDispatchRequest(result.requestId, {
          excludeHospitalIds: [token.hospitalId],
          actor: LINK_ACTOR,
        });
        res.json({ ...result, redispatch });
        return;
      }
      res.json(result);
    } catch (error) {
      if (error instanceof AssignmentError) {
        res.status(error.status).json({
          status: 'error',
          code: error.code,
          message: error.message,
        });
        return;
      }
      throw error;
    }
  }),
);
