/**
 * CSV/TSV delimiter detection (D 5절).
 *
 * The first 20 logical records (quotes and quoted newlines respected) are
 * scanned for tab, comma, semicolon and pipe outside quoted fields. The
 * candidate producing the most consistent, widest table wins; a single-column
 * file falls back to comma.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import { IMPORT_DETECT_ROWS } from '../../shared/limits.js';
import type { ImportDelimiterOption } from '../../shared/schema/import.js';

export type ImportDelimiter = 'tab' | 'comma' | 'semicolon' | 'pipe';
export type DelimiterOption = ImportDelimiterOption;

export const IMPORT_DELIMITERS: readonly ImportDelimiter[] = ['tab', 'comma', 'semicolon', 'pipe'];

export const IMPORT_DELIMITER_CHARS: Record<ImportDelimiter, string> = {
  tab: '\t',
  comma: ',',
  semicolon: ';',
  pipe: '|'
};

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

interface RowCounts {
  tab: number;
  comma: number;
  semicolon: number;
  pipe: number;
}

const CHAR_TO_DELIMITER: Record<string, ImportDelimiter> = {
  '\t': 'tab',
  ',': 'comma',
  ';': 'semicolon',
  '|': 'pipe'
};

function emptyCounts(): RowCounts {
  return { tab: 0, comma: 0, semicolon: 0, pipe: 0 };
}

/** Counts candidate delimiters outside quotes for the first `maxRows` records. */
function scanFirstRows(text: string, maxRows: number): RowCounts[] {
  const rows: RowCounts[] = [];
  let counts = emptyCounts();
  let hasContent = false;
  let inQuotes = false;

  for (let index = 0; index < text.length && rows.length < maxRows; index += 1) {
    const char = text[index];

    if (char === '"') {
      if (inQuotes && text[index + 1] === '"') {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      hasContent = true;
      continue;
    }

    if (!inQuotes) {
      const delimiter = CHAR_TO_DELIMITER[char];
      if (delimiter !== undefined) {
        counts[delimiter] += 1;
        hasContent = true;
        continue;
      }
      if (char === '\r' || char === '\n') {
        if (char === '\r' && text[index + 1] === '\n') {
          index += 1;
        }
        if (hasContent || Object.values(counts).some((value) => value > 0)) {
          rows.push(counts);
        }
        counts = emptyCounts();
        hasContent = false;
        continue;
      }
    }

    if (char.trim().length > 0) {
      hasContent = true;
    }
  }

  if (rows.length < maxRows && (hasContent || Object.values(counts).some((value) => value > 0))) {
    rows.push(counts);
  }

  return rows;
}

interface CandidateScore {
  columns: number;
  frequency: number;
  total: number;
}

function scoreCandidate(rows: readonly RowCounts[], candidate: ImportDelimiter): CandidateScore {
  const frequencies = new Map<number, number>();
  let total = 0;

  for (const row of rows) {
    const columns = row[candidate] + 1;
    total += row[candidate];
    frequencies.set(columns, (frequencies.get(columns) ?? 0) + 1);
  }

  let columns = 1;
  let frequency = 0;
  for (const [candidateColumns, count] of frequencies) {
    if (count > frequency || (count === frequency && candidateColumns > columns)) {
      columns = candidateColumns;
      frequency = count;
    }
  }

  return { columns, frequency, total };
}

function isBetterScore(left: CandidateScore, right: CandidateScore): boolean {
  if (left.columns !== right.columns) return left.columns > right.columns;
  if (left.frequency !== right.frequency) return left.frequency > right.frequency;
  return left.total > right.total;
}

export function detectDelimiter(text: string, maxRows = IMPORT_DETECT_ROWS): ImportDelimiter {
  const rows = scanFirstRows(stripBom(text), maxRows);
  if (rows.length === 0) {
    return 'comma';
  }

  let best: ImportDelimiter = 'comma';
  let bestScore = { columns: 1, frequency: 0, total: 0 };

  for (const candidate of IMPORT_DELIMITERS) {
    const score = scoreCandidate(rows, candidate);
    if (score.columns > 1 && isBetterScore(score, bestScore)) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
}

export function resolveDelimiter(
  text: string,
  option: DelimiterOption,
  maxRows = IMPORT_DETECT_ROWS
): ImportDelimiter {
  return option === 'auto' ? detectDelimiter(text, maxRows) : option;
}
