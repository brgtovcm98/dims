/** Media reference extraction and validation for note fields (D 4절, E 3절). */
import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client.js';
import { media } from '../../db/schema.js';

export interface MediaReferenceCandidate {
  fieldId: string;
  reference: string;
  sha: string;
}

export interface InvalidMediaReference {
  fieldId: string;
  reference: string;
}

/** Collects `/media/<sha>` Markdown/HTML references and `[sound:<sha>]` in field order. */
export function extractMediaReferences(fields: Record<string, string>): MediaReferenceCandidate[] {
  const candidates: MediaReferenceCandidate[] = [];
  for (const [fieldId, value] of Object.entries(fields)) {
    for (const match of value.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = (match[1] ?? '').trim();
      if (target.startsWith('/media/')) {
        candidates.push({ fieldId, reference: target, sha: target.slice('/media/'.length) });
      }
    }
    for (const match of value.matchAll(/<[^>]+\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      const target = (match[1] ?? '').trim();
      if (target.startsWith('/media/')) {
        candidates.push({ fieldId, reference: target, sha: target.slice('/media/'.length) });
      }
    }
    for (const match of value.matchAll(/\[sound:([^\]]*)\]/gi)) {
      const raw = (match[1] ?? '').trim();
      candidates.push({ fieldId, reference: `[sound:${raw}]`, sha: raw });
    }
  }
  return candidates;
}

/** Returns the first malformed or missing/deleted media reference, if any. */
export function findInvalidMediaReference(
  db: DbExecutor,
  fields: Record<string, string>
): InvalidMediaReference | null {
  for (const candidate of extractMediaReferences(fields)) {
    if (!/^[0-9a-f]{64}$/.test(candidate.sha)) {
      return { fieldId: candidate.fieldId, reference: candidate.reference };
    }
    const row = db
      .select({ sha256: media.sha256, deletedAt: media.deletedAt })
      .from(media)
      .where(eq(media.sha256, candidate.sha))
      .get();
    if (!row || row.deletedAt !== null) {
      return { fieldId: candidate.fieldId, reference: candidate.reference };
    }
  }
  return null;
}
