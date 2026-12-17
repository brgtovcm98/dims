<script lang="ts">
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import { isErrorField, previewStatusLabel, previewWarningText } from './model.js';
  import type { ImportFlowState } from './flow.svelte.js';

  let { flow }: { flow: ImportFlowState } = $props();
  let preview = $derived(flow.preview);
</script>

{#if preview}
  <div class="stack">
    <section class="totals summary-band" aria-label="예상 결과">
      <div class="total">
        <span class="total-label muted small">전체 행</span>
        <strong>{preview.row_count}<span class="unit">행</span></strong>
      </div>
      <div class="total">
        <span class="total-label muted small">추가 예정</span>
        <strong class="success">
          {preview.totals.notes_to_add}<span class="unit">개</span>
        </strong>
        <span class="total-sub muted small">카드 {preview.totals.cards_to_create}장</span>
      </div>
      <div class="total">
        <span class="total-label muted small">중복 건너뜀</span>
        <strong>{preview.totals.skipped}<span class="unit">행</span></strong>
      </div>
      <div class="total" class:has-error={preview.totals.errors > 0}>
        <span class="total-label muted small">오류</span>
        <strong class:danger={preview.totals.errors > 0}>
          {preview.totals.errors}<span class="unit">행</span>
        </strong>
      </div>
    </section>
    {#if preview.totals.warnings > 0}
      <p class="muted small warning-summary">경고 {preview.totals.warnings}건</p>
    {/if}

    <div class="section-head">
      <h2 id="import-preview-title">노트 미리보기</h2>
      <span class="muted small">
        {flow.selectedDeck?.label ?? ''} · {flow.selectedType?.name ??
          ''}{#if flow.currentVersionLabel}
          · {flow.currentVersionLabel}{/if}
      </span>
    </div>

    <div class="table-scroll preview-table-wrap">
      <table class="preview-table" aria-labelledby="import-preview-title">
        <thead>
          <tr>
            <th scope="col">파일 행</th>
            {#each flow.previewFields as field (field.id)}
              <th scope="col">{field.name}</th>
            {/each}
            <th scope="col">태그</th>
            <th scope="col">상태</th>
          </tr>
        </thead>
        <tbody>
          {#each preview.rows as row (row.row_number)}
            <tr class="preview-row" class:error-row={row.action === 'error'}>
              <td class="row-number">{row.row_number}</td>
              {#each flow.previewFields as field (field.id)}
                {@const value = row.fields[field.id] ?? ''}
                {#if value.trim().length === 0}
                  <td class:field-error={isErrorField(row, field.id)}>
                    {#if isErrorField(row, field.id)}
                      <span class="empty-value">비어 있음</span>
                    {:else}
                      <span class="muted">—</span>
                    {/if}
                  </td>
                {:else}
                  <td class:field-error={isErrorField(row, field.id)}>
                    <span class="field-value">{value}</span>
                  </td>
                {/if}
              {/each}
              <td class="tags-cell">
                {#if row.tags.length > 0}
                  {row.tags.join(', ')}
                {:else}
                  <span class="muted">—</span>
                {/if}
              </td>
              <td class="status-cell">
                <span class="status-with-dot {row.action}">
                  <span class="status-dot" aria-hidden="true"></span>
                  <span class="status-pill {row.action}">
                    {previewStatusLabel(row, flow.fieldNames)}
                  </span>
                </span>
                {#if row.warnings.length > 0}
                  <span class="row-warning muted small">
                    {row.warnings.map(previewWarningText).join(' · ')}
                  </span>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <p class="summary-note muted small">
      중복 및 오류 행을 제외하고 노트 {preview.totals.notes_to_add}개를 추가합니다.
    </p>

    {#if flow.runError}
      <AlertBanner tone="alert" title="임포트를 실행하지 못했습니다">
        {flow.runError}
      </AlertBanner>
    {/if}

    <div class="step-footer">
      <Button variant="secondary" disabled={flow.running} onclick={() => flow.backToSettings()}>
        이전
      </Button>
      <Button
        variant="primary"
        loading={flow.running}
        disabled={!flow.canRun || flow.running}
        onclick={() => void flow.runImport()}
      >
        임포트 실행
      </Button>
    </div>
  </div>
{:else}
  <div class="stack">
    <p class="muted">미리보기가 없습니다.</p>
    <div class="step-footer">
      <Button variant="secondary" onclick={() => flow.backToSettings()}>이전</Button>
    </div>
  </div>
{/if}

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-width: 0;
    padding-bottom: var(--dims-space-1);
    border-bottom: 1px solid var(--dims-line);
  }

  .table-scroll {
    width: 100%;
    max-width: 100%;
    overflow-x: auto;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--dims-text-sm);
  }

  th,
  td {
    padding: 10px 12px;
    border-bottom: 1px solid var(--dims-line);
    text-align: left;
    vertical-align: top;
  }

  th {
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  tbody tr:last-child td {
    border-bottom: 0;
  }

  .step-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    padding-top: var(--dims-space-1);
    min-width: 0;
  }

  .totals {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
    min-width: 0;
    height: 92px;
    border-radius: var(--dims-radius-card);
    background: var(--dims-surface-tint);
    padding: 10px 0;
  }

  .total {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    padding: 0 var(--dims-space-2);
    border-left: 1px solid var(--dims-line);
  }

  .total:first-child {
    border-left: 0;
  }

  .total-label {
    font-size: var(--dims-text-xs);
  }

  .total strong {
    font-size: var(--dims-text-xl);
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
    color: var(--dims-ink);
  }

  .total strong .unit {
    margin-left: 4px;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  .total strong.success {
    color: var(--dims-review);
  }

  .total strong.danger {
    color: var(--dims-danger);
  }

  .total strong.success .unit,
  .total strong.danger .unit {
    color: inherit;
  }

  .total-sub {
    font-size: var(--dims-text-xs);
  }

  .warning-summary {
    margin-top: calc(var(--dims-space-1) * -1);
  }

  .preview-table {
    min-width: 640px;
  }

  .preview-table th:first-child,
  .preview-table td:first-child {
    width: 72px;
    white-space: nowrap;
  }

  .preview-table th:last-child,
  .preview-table td:last-child {
    min-width: 150px;
  }

  .preview-row.error-row td {
    background: var(--dims-surface-alert);
  }

  .preview-row.error-row .row-number {
    color: var(--dims-danger);
  }

  .field-value {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .empty-value,
  .preview-row .field-error {
    color: var(--dims-danger);
    font-weight: 600;
  }

  .row-number {
    color: var(--dims-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .tags-cell {
    color: var(--dims-ink-muted);
    overflow-wrap: anywhere;
  }

  .status-cell {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .status-with-dot {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--dims-border-strong);
    flex: 0 0 auto;
  }

  .status-with-dot.add .status-dot {
    background: var(--dims-review);
  }

  .status-with-dot.error .status-dot {
    background: var(--dims-danger);
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    min-height: 22px;
    padding: 0;
    border-radius: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .status-pill.add {
    color: var(--dims-review);
  }

  .status-pill.skip {
    color: var(--dims-ink-muted);
  }

  .status-pill.error {
    color: var(--dims-danger);
  }

  .row-warning {
    color: var(--dims-learning);
    font-size: var(--dims-text-xs);
  }

  .summary-note {
    margin-top: -6px;
  }

  @media (max-width: 767px) {
    .totals {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      height: auto;
      row-gap: var(--dims-space-2);
    }

    .total:nth-child(odd) {
      border-left: 0;
    }

    .step-footer {
      flex-wrap: nowrap;
    }

    .step-footer :global(.btn) {
      flex: 1 1 0;
    }

    .section-head {
      align-items: flex-start;
    }
  }

  :global(html[data-device='phone']) .totals {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    height: auto;
    row-gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .total:nth-child(odd) {
    border-left: 0;
  }

  :global(html[data-device='phone']) .step-footer {
    flex-wrap: nowrap;
  }

  :global(html[data-device='phone']) .step-footer :global(.btn) {
    flex: 1 1 0;
  }

  :global(html[data-device='phone']) .section-head {
    align-items: flex-start;
  }
</style>
