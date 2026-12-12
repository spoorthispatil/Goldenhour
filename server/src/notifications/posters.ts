import fs from 'node:fs';
import path from 'node:path';

/**
 * Campaign posters. Each campaign type has one poster that is sent with the
 * notification: attached inline to email, shown as the image on web push, and
 * served publicly so the in-app feed can display it.
 */

export const POSTER_DIR = path.resolve(__dirname, '../../assets/posters');
export const POSTER_CID = 'campaign-poster';

const FILES: Record<string, string> = {
  BLOOD_DONATION: 'blood-donation.png',
  ORGAN_DONATION: 'organ-donation.png',
};

export interface EmailAttachment {
  filename: string;
  contentBase64: string;
  contentId: string;
}

const cache = new Map<string, string>();

/** Public path the web app and push notifications load the poster from. */
export function posterUrlPath(type: string): string | null {
  const file = FILES[type];
  return file ? `/api/public/posters/${file}` : null;
}

/** The poster as an inline email attachment, or null when the file is missing. */
export function posterAttachment(type: string): EmailAttachment | null {
  const file = FILES[type];
  if (!file) return null;
  let content = cache.get(file);
  if (!content) {
    try {
      content = fs.readFileSync(path.join(POSTER_DIR, file)).toString('base64');
    } catch {
      return null;
    }
    cache.set(file, content);
  }
  return { filename: file, contentBase64: content, contentId: POSTER_CID };
}
