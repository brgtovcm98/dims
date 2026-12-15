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
import {
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_EMPTY_ROWS,
  IMPORT_MAX_ROWS,
  IMPORT_SAMPLE_ROWS
} from '../../shared/limits.js';
import type { ImportDelimiterOption } from '../../shared/schema/import.js';
import {
  IMPORT_DELIMITER_CHARS,
  resolveDelimiter,
  stripBom,
  type ImportDelimiter
} from './delimiter.js';

export type ImportLimitKind = 'rows' | 'columns';

/** Thrown before/while scanning when a document exceeds an import limit. */
export class ImportLimitError extends Error {
  readonly limit: ImportLimitKind;
  readonly max: number;

  constructor(limit: ImportLimitKind, max: number) {
    super(
      limit === 'rows'
        ? `import file exceeds ${max} data rows`
        : `import row exceeds ${max} columns`
    );
    this.name = 'ImportLimitError';
    this.limit = limit;
    this.max = max;
  }
}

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

/**
 * Quote-aware pre-scan before PapaParse allocates any row arrays (E 2절
 * "보안·한도"). Counts logical records and columns outside quotes and stops as
 * soon as the data-row, empty-record or column limit is exceeded. Trailing
 * blank records are excluded from the data-row count (matching
 * `parseCsvRows`), while a separate cap stops an all-blank 10MB file from
 * reaching the full parser.
 */
export function assertImportLimits(
  text: string,
  delimiter: ImportDelimiter,
  hasHeader: boolean
): void {
  const clean = stripBom(text);
  if (clean.length === 0) {
    return;
  }

  const delimiterChar = IMPORT_DELIMITER_CHARS[delimiter];
  let inQuotes = false;
  let columns = 1;
  let recordHasContent = false;
  let totalRecords = 0;
  let trailingEmptyRecords = 0;
  let emptyRecords = 0;

  const finishRecord = (): void => {
    totalRecords += 1;
    if (recordHasContent) {
      trailingEmptyRecords = 0;
    } else {
      trailingEmptyRecords += 1;
      emptyRecords += 1;
      if (emptyRecords > IMPORT_MAX_EMPTY_ROWS) {
        throw new ImportLimitError('rows', IMPORT_MAX_ROWS);
      }
    }

    const effectiveRecords = totalRecords - trailingEmptyRecords;
    const dataRows = Math.max(0, effectiveRecords - (hasHeader ? 1 : 0));
    if (dataRows > IMPORT_MAX_ROWS) {
      throw new ImportLimitError('rows', IMPORT_MAX_ROWS);
    }

    columns = 1;
    recordHasContent = false;
  };

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];

    if (char === '"') {
      if (inQuotes && clean[index + 1] === '"') {
        recordHasContent = true;
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (inQuotes) {
      recordHasContent = true;
      continue;
    }

    if (char === delimiterChar) {
      columns += 1;
      if (columns > IMPORT_MAX_COLUMNS) {
        throw new ImportLimitError('columns', IMPORT_MAX_COLUMNS);
      }
      continue;
    }

    if (char === '\r' || char === '\n') {
      if (char === '\r' && clean[index + 1] === '\n') {
        index += 1;
      }
      finishRecord();
      continue;
    }

    recordHasContent = true;
  }

  if (!inQuotes && (recordHasContent || columns > 1)) {
    finishRecord();
  } else if (inQuotes) {
    // Unterminated quote: the row is still one logical record.
    finishRecord();
  }
}

/** Parses raw text into the shared import table shape (D 5절, E 2절). */
export function parseImportDocument(
  text: string,
  options: { delimiter: ImportDelimiterOption; has_header: boolean }
): ParsedImportDocument {
  const delimiter = resolveDelimiter(stripBom(text), options.delimiter);
  assertImportLimits(text, delimiter, options.has_header);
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

/** Formula-like leading characters neutralized in exported error CSV. */
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;
const PLAIN_SIGNED_NUMBER = /^[+-]?\d+(\.\d+)?$/;

/**
 * Prefixes a single quote so spreadsheets do not evaluate a cell as a formula.
 * Plain signed numbers (`-5`, `+3`, `-1.5`) are not formulas and stay intact so
 * error CSV values still round-trip when fixed and re-imported (E 2절).
 */
export function neutralizeCsvCell(value: string): string {
  if (!CSV_FORMULA_PREFIX.test(value)) {
    return value;
  }
  if (PLAIN_SIGNED_NUMBER.test(value)) {
    return value;
  }
  return `'${value}`;
}

/**
 * Serializes the error CSV with PapaParse quoting (E 2절). Every cell,
 * including header names and the reason column, is neutralized against CSV
 * formula injection.
 */
export function serializeCsv(rows: readonly (readonly string[])[]): string {
  return Papa.unparse(rows.map((row) => row.map((cell) => neutralizeCsvCell(cell))));
}
