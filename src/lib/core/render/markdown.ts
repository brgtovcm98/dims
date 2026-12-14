/**
 * Markdown → HTML (docs/D 4절 2단계).
 *
 * Sanitization is a separate step (`sanitize.ts` / M3 `CardView`); this
 * function only converts. Raw HTML from the note passes through marked and is
 * removed later by DOMPurify.
 */
import { marked } from 'marked';

export function markdownToHtml(markdown: string): string {
  const html = marked.parse(markdown, {
    async: false,
    gfm: true,
    breaks: false
  });
  return html.trim();
}
