<script lang="ts">
  // Single `{@html}` sink for the note screens. The parent passes HTML that has
  // already gone through `core/render/sanitize.ts` (D 4절 3단계).
  let { html, label }: { html: string; label: string } = $props();
</script>

<div class="card-preview" aria-label={label}>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized in NoteEditor via sanitizeHtml -->
  {@html html}
</div>

<style>
  .card-preview {
    border: 1px solid var(--dims-border-line, #d8dbe0);
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-paper, #fff);
    color: var(--dims-content-body, #24272c);
    padding: var(--dims-space-16, 16px);
    overflow-wrap: anywhere;
  }

  .card-preview :global(img),
  .card-preview :global(audio) {
    max-width: 100%;
  }

  .card-preview :global(table) {
    border-collapse: collapse;
    max-width: 100%;
  }

  .card-preview :global(td),
  .card-preview :global(th) {
    border: 1px solid var(--dims-border-line, #d8dbe0);
    padding: 4px 8px;
  }
</style>
