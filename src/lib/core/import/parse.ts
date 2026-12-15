/**
 * CSV parsing shared by the server and browser (D 5절, I 3절 `core/import`).
 *
 * Uses PapaParse for quoted delimiters/newlines, strips a UTF-8 BOM and drops
 * empty trailing rows. Header handling and column indexing live here so upload,
 * preview and run all see the same table shape.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import Papa from 'papaparse';
import { IMPORT_SAMPLE_ROWS } from '../../shared/limits.js';
import type { ImportDelimiterOption } from '../../shared/schema/import.js';
import {
  IMPORT_DELIMITER_CHARS,
  resolveDelimiter,
  stripBom,
  type ImportDelimiter
} from './delimiter.js';

export interface ImportColumn {
  index: number;
  header: string | null;
}

export interface ImportDataRow {
  row_number: number;
  cells: string[];
}

export interface ParsedImportDocument {
  delimiter: ImportDelimiter;
  has_header: boolean;
  /** Original header row when `has_header` is true and the file is non-empty. */
  header: string[] | null;
  columns: ImportColumn[];
  column_count: number;
  rows: ImportDataRow[];
}

/** Parses CSV text with PapaParse, keeping quoted delimiters and newlines. */
export function parseCsvRows(text: string, delimiter: ImportDelimiter): string[][] {
  const clean = stripBom(text);
  if (clean.length === 0) {
    return [];
  }

  const parsed = Papa.parse<string[]>(clean, {
    delimiter: IMPORT_DELIMITER_CHARS[delimiter],
    header: false,
    dynamicTyping: false,
    skipEmptyLines: false,
    quoteChar: '"',
    escapeChar: '"'
  });

  const rows = parsed.data.map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell == null ? '' : String(cell))) : []
  );

  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell === '')) {
    rows.pop();
  }

  return rows;
}

/** Parses raw text into the shared import table shape (D 5절, E 2절). */
export function parseImportDocument(
  text: string,
  options: { delimiter: ImportDelimiterOption; has_header: boolean }
): ParsedImportDocument {
  const delimiter = resolveDelimiter(stripBom(text), options.delimiter);
  const allRows = parseCsvRows(text, delimiter);
  const hasHeader = options.has_header && allRows.length > 0;
  const header = hasHeader ? allRows[0] : null;
  const dataRows = hasHeader ? allRows.slice(1) : allRows;

  let columnCount: number;
  if (hasHeader && header) {
    columnCount = header.length;
  } else {
    columnCount = 0;
    for (const row of dataRows) {
      columnCount = Math.max(columnCount, row.length);
    }
  }

  const columns: ImportColumn[] = hasHeader
    ? (header ?? []).map((name, index) => ({ index, header: name }))
    : Array.from({ length: columnCount }, (_, index) => ({ index, header: null }));

  const rows: ImportDataRow[] = dataRows.map((cells, index) => ({
    row_number: index + 1 + (hasHeader ? 1 : 0),
    cells
  }));

  return {
    delimiter,
    has_header: options.has_header,
    header,
    columns,
    column_count: columnCount,
    rows
  };
}

/** Decodes upload bytes as strict UTF-8 (BOM allowed); null when invalid. */
export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\u0000')) {
      return null;
    }
    return stripBom(text);
  } catch {
    return null;
  }
}

export function sampleRows(rows: readonly ImportDataRow[], limit = IMPORT_SAMPLE_ROWS): string[][] {
  return rows.slice(0, limit).map((row) => row.cells);
}

/** Serializes a CSV document (errors.csv) with PapaParse quoting. */
export function serializeCsv(rows: readonly (readonly string[])[]): string {
  return Papa.unparse(rows.map((row) => [...row]));
}
