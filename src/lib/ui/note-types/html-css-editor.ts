/** Public props/events contract for `HtmlCssEditor.svelte` (P09 HTML/CSS 방식). */
import type { DimsDB } from '../../client/index.js';
import type { TemplateCodeIssue } from '../../core/notetype/html-template.js';
import type { NoteTypeField } from '../../shared/types.js';

export type HtmlCssTab = 'front' | 'back' | 'css';
export type HtmlCssMobileView = 'edit' | 'preview';

export interface HtmlCssValue {
  frontHtml: string;
  backHtml: string;
  css: string;
}

/** Starter code passed by P09 after a block → HTML conversion (CSS optional). */
export interface HtmlCssStarter {
  frontHtml: string;
  backHtml: string;
  css?: string;
}

export interface HtmlCssEditorProps {
  /** Fields in input order; clicking a field inserts `{{필드 이름}}` at the cursor. */
  fields: readonly NoteTypeField[];
  /** Read-only viewers (built-in or archived note types) block all editing. */
  readonly?: boolean;
  /** Editor display-name HTML (`bind:frontHtml`). */
  frontHtml?: string;
  /** Editor display-name HTML (`bind:backHtml`). */
  backHtml?: string;
  /** Shared note-type CSS (`bind:css`); applied to every HTML template of the type. */
  css?: string;
  /** Sort field used when no explicit `starter` is supplied for reset. */
  sortFieldId?: string;
  /** Explicit starter used by "시작 코드로 되돌리기"; defaults to field-based starter. */
  starter?: HtmlCssStarter;
  /** Example values keyed by field id for the CardView preview. */
  sampleValues?: Record<string, string>;
  deckName?: string;
  tags?: readonly string[];
  /** Passed through to CardView for offline media resolution. */
  db?: DimsDB;
  online?: boolean;
  mediaResolver?: (sha256: string) => Promise<string | null>;
  /** Called whenever front/back HTML or CSS changes (typing, insert, reset). */
  onchange?: (code: HtmlCssValue) => void;
  /** Overrides the built-in reset when supplied by P09 (for confirmation flow). */
  onresetstarter?: () => void;
  /** Called after debounced analysis refreshes the issue list. */
  onissuechange?: (issues: TemplateCodeIssue[]) => void;
}

/** Fallback examples when P09 does not pass actual sample values. */
export function defaultPreviewValues(fields: readonly NoteTypeField[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    values[field.id] = field.kind === 'markdown' ? `${field.name} 예시` : '';
  }
  return values;
}
