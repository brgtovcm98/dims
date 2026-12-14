/**
 * Media references allowed in cards (docs/D 4절).
 *
 * The only accepted address is `/media/<sha256>`; anything else is stripped by
 * `sanitize.ts` and `css.ts`.
 */

const MEDIA_SHA256 = /^[0-9a-f]{64}$/;

const MEDIA_PATH_SOURCE = '\\/media\\/([0-9a-f]{64})';
const MEDIA_PATH = new RegExp(`^${MEDIA_PATH_SOURCE}$`);

const SOUND_TOKEN = /\[sound:(.+?)]/g;

export function isMediaSha256(value: string): boolean {
  return MEDIA_SHA256.test(value);
}

/** `true` for exactly `/media/<64 lowercase hex chars>`. */
export function isMediaPath(value: string): boolean {
  return MEDIA_PATH.test(value);
}

/** Returns the sha256 of a `/media/<sha256>` reference, or `null`. */
export function mediaShaOfPath(value: string): string | null {
  const match = MEDIA_PATH.exec(value.trim());
  return match ? match[1] : null;
}

/** Finds the first valid `/media/<sha256>` reference inside free text. */
export function findMediaSha(value: string): string | null {
  const match = new RegExp(MEDIA_PATH_SOURCE).exec(value);
  return match ? match[1] : null;
}

/** Finds the first valid `[sound:<sha256>]` token. */
export function findSoundSha(value: string): string | null {
  const token = /\[sound:(.+?)]/.exec(value);
  if (!token) return null;
  const sha = token[1].trim();
  return isMediaSha256(sha) ? sha : null;
}

/**
 * `[sound:<sha256>]` → `<audio controls src="/media/<sha256>"></audio>`
 * (docs/D 4절 1단계). Invalid tokens are left untouched so they stay visible
 * instead of silently disappearing.
 */
export function replaceSoundTokens(markdown: string): string {
  return markdown.replace(SOUND_TOKEN, (token, rawSha: string) => {
    const sha = rawSha.trim();
    if (!isMediaSha256(sha)) return token;
    return `<audio controls src="/media/${sha}"></audio>`;
  });
}

/** Builds the renderer output for an image or audio field (docs/D 1절). */
export function mediaFieldHtml(kind: 'image' | 'audio', value: string): string {
  const sha = kind === 'audio' ? (findMediaSha(value) ?? findSoundSha(value)) : findMediaSha(value);
  if (!sha) return '';
  if (kind === 'image') {
    return `<img src="/media/${sha}" alt="">`;
  }
  return `<audio controls src="/media/${sha}"></audio>`;
}
