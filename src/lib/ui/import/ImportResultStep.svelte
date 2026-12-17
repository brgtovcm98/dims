<script lang="ts">
  import { resolve } from '$app/paths';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import Icon from '../components/Icon.svelte';
  import { previewErrorSentence } from './model.js';
  import type { ImportFlowState } from './flow.svelte.js';

  let { flow }: { flow: ImportFlowState } = $props();
  let result = $derived(flow.result);
  let errorRows = $derived(flow.errorRows);
</script>

<div class="stack result-stack">
  {#if result}
    <section class="result-hero" aria-labelledby="import-result-title">
      <span class="result-check" aria-hidden="true">
        <Icon name="check" size={28} />
      </span>
      <h2 id="import-result-title">노트 {result.summary.notes_added}개를 추가했습니다</h2>
      <p class="muted result-target">
        {flow.selectedDeck?.label ?? ''} · {flow.selectedType?.name ??
          ''}{#if flow.currentVersionLabel}
          · {flow.currentVersionLabel}{/if}
      </p>
      <p class="visually-hidden" role="status">임포트를 완료했습니다.</p>
    </section>

    <section class="totals summary-band" aria-label="임포트 요약">
      <div class="total">
        <span class="total-label muted small">전체 행</span>
        <strong>{flow.totalResultRows}<span class="unit">행</span></strong>
      </div>
      <div class="total">
        <span class="total-label muted small">추가 완료</span>
        <strong class="success">
          {result.summary.notes_added}<span class="unit">개</span>
        </strong>
        <span class="total-sub muted small">카드 {result.summary.cards_created}장</span>
      </div>
      <div class="total">
        <span class="total-label muted small">중복 건너뜀</span>
        <strong>{result.summary.skipped}<span class="unit">행</span></strong>
      </div>
      <div class="total" class:has-error={result.summary.errors > 0}>
        <span class="total-label muted small">오류</span>
        <strong class:danger={result.summary.errors > 0}>
          {result.summary.errors}<span class="unit">행</span>
        </strong>
      </div>
    </section>

    {#if result.error_count > 0}
      <section class="card error-result-card" aria-labelledby="import-error-result-title">
        <div class="section-head">
          <h3 id="import-error-result-title">오류 {result.error_count}행</h3>
          <a
            class="download-link"
            href={resolve('/api/v1/imports/[id]/errors.csv', {
              id: encodeURIComponent(result.id)
            })}
            download={`import-errors-${result.id}.csv`}
          >
            오류 행 CSV 다운로드
          </a>
        </div>
        {#if errorRows.length > 0}
          <ul class="result-error-list">
            {#each errorRows as row (row.row_number)}
              <li>
                <strong>파일 {row.row_number}행</strong>
                <div class="result-error-reasons">
                  {#each row.errors as error, errorIndex (`${row.row_number}:${errorIndex}`)}
                    <span>{previewErrorSentence(error, flow.fieldNames)}</span>
                  {/each}
                </div>
              </li>
            {/each}
          </ul>
          {#if result.error_count > errorRows.length}
            <p class="muted small">나머지 오류는 오류 행 CSV에서 확인하세요.</p>
          {/if}
        {:else}
          <p class="muted small">오류 행은 오류 행 CSV에서 확인하세요.</p>
        {/if}
        <p class="muted small">오류 행 CSV를 수정한 뒤 해당 파일만 다시 가져오세요.</p>
      </section>
    {/if}

    <div class="result-actions">
      <Button variant="secondary" onclick={() => flow.startOver()}>다른 파일 가져오기</Button>
      <Button variant="primary" loading={flow.navigating} onclick={() => void flow.openNotesList()}>
        노트 목록으로
      </Button>
    </div>
  {:else}
    <AlertBanner tone="alert" title="결과가 없습니다">임포트를 다시 실행해 주세요.</AlertBanner>
    <div class="result-actions">
      <Button variant="secondary" onclick={() => flow.startOver()}>다른 파일 가져오기</Button>
      <Button variant="primary" onclick={() => void flow.openNotesList()}>노트 목록으로</Button>
    </div>
  {/if}
</div>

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

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
    padding: var(--dims-space-2);
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
  }

  .result-stack {
    gap: var(--dims-space-3);
  }

  .result-hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2) 0;
    text-align: center;
  }

  .result-check {
    display: inline-grid;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 999px;
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .result-hero h2 {
    color: var(--dims-ink);
    font-size: var(--dims-text-22);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-snug);
  }

  .result-target {
    font-size: var(--dims-text-sm);
  }

  .error-result-card {
    gap: var(--dims-space-1);
  }

  .download-link {
    display: inline-flex;
    align-items: center;
    min-height: var(--dims-button-h);
    padding: 0 14px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .download-link:hover {
    background: var(--dims-soft);
  }

  .result-error-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .result-error-list li {
    display: grid;
    grid-template-columns: minmax(88px, 140px) minmax(0, 1fr);
    gap: var(--dims-space-2);
    align-items: start;
    padding: var(--dims-space-1) 0;
  }

  .result-error-list strong {
    color: var(--dims-ink);
  }

  .result-error-reasons {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--dims-body);
  }

  .result-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--dims-space-1);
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

    .result-actions :global(.btn) {
      flex: 1 1 0;
    }

    .result-error-list li {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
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

  :global(html[data-device='phone']) .result-actions :global(.btn) {
    flex: 1 1 0;
  }

  :global(html[data-device='phone']) .result-error-list li {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }

  :global(html[data-device='phone']) .section-head {
    align-items: flex-start;
  }
</style>
