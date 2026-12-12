import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';

/**
 * Signed, short-lived links for the email/SMS alert.
 *
 * A hospital reading the alert on a phone should not have to sign in on a
 * laptop to answer it, so the alert carries a link that authorises exactly one
 * offer. The token names the assignment and the hospital it was issued for and
 * expires with the offer; it is signed with the session secret, so it cannot be
 * minted or edited by the recipient.
 *
 * The link opens a page with Accept and Decline buttons rather than acting on
 * GET: mail scanners fetch URLs, and a prefetched link must never accept a
 * patient on the hospital's behalf.
 */

interface OfferTokenPayload {
  assignmentId: string;
  hospitalId: string;
  expiresAt: number;
}

function sign(value: string): string {
  return createHmac('sha256', env.jwtSecret).update(value).digest('base64url');
}

export function createOfferToken(input: {
  assignmentId: string;
  hospitalId: string;
  expiresAt: Date;
}): string {
  const payload: OfferTokenPayload = {
    assignmentId: input.assignmentId,
    hospitalId: input.hospitalId,
    expiresAt: Math.floor(input.expiresAt.getTime() / 1000),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function verifyOfferToken(
  token: string,
  now = Date.now(),
): OfferTokenPayload | null {
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;

  const expected = sign(body);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as Partial<OfferTokenPayload>;
    if (
      typeof payload.assignmentId !== 'string' ||
      typeof payload.hospitalId !== 'string' ||
      typeof payload.expiresAt !== 'number'
    ) {
      return null;
    }
    if (payload.expiresAt * 1000 <= now) return null;
    return {
      assignmentId: payload.assignmentId,
      hospitalId: payload.hospitalId,
      expiresAt: payload.expiresAt,
    };
  } catch {
    return null;
  }
}

export function offerLink(assignmentId: string, hospitalId: string, expiresAt: Date): string {
  const token = createOfferToken({ assignmentId, hospitalId, expiresAt });
  return `${env.clientOrigin.replace(/\/$/, '')}/hospital/offer/${token}`;
}
