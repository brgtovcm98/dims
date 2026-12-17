<script lang="ts">
  import AlertBanner from '../components/AlertBanner.svelte';
  import Select from '../components/Select.svelte';
  import { mappingEquals } from './model.js';
  import type { ImportFlowState } from './flow.svelte.js';

  let { flow }: { flow: ImportFlowState } = $props();
</script>

<section class="mapping-section" aria-labelledby="import-mapping-title">
  <div class="section-head">
    <h2 id="import-mapping-title">열 매핑</h2>
    {#if flow.columns.length > 0 && flow.mappingIssues.length === 0}
      <span class="muted small">
        헤더 이름을 기준으로 {flow.columns.length}개 열을 연결했습니다.
      </span>
    {/if}
  </div>
  <p class="muted small">
    헤더 이름이 필드 이름과 일치하면 자동 매핑됩니다. 같은 필드를 두 번 연결하거나 필수 필드를
    빠뜨리면 진행할 수 없습니다.
  </p>

  {#if flow.columns.length === 0}
    <AlertBanner tone="alert" title="열이 없습니다">
      파일에서 열을 찾지 못했습니다. 구분자와 파일 내용을 확인해 주세요.
    </AlertBanner>
  {:else}
    {#if flow.mappingIssues.length > 0}
      <AlertBanner tone="alert" title="매핑을 확인하세요">
        <ul class="error-list">
          {#each flow.mappingIssues as issue (issue.code + (issue.fieldId ?? ''))}
            <li>{issue.message}</li>
          {/each}
        </ul>
      </AlertBanner>
    {/if}

    <div class="table-scroll mapping-scroll">
      <table class="mapping-table">
        <thead>
          <tr>
            <th scope="col">파일 열</th>
            <th scope="col">첫 행 예시</th>
            <th scope="col">노트 필드</th>
          </tr>
        </thead>
        <tbody>
          {#each flow.columns as column, index (column.index ?? index)}
            {@const current = flow.mappingAt(index)}
            <tr class="mapping-row">
              <td data-label="파일 열" class="mapping-column">
                <strong>{column.header ?? '(헤더 없음)'}</strong>
                <span class="muted small mapping-col">열 {index + 1}</span>
              </td>
              <td data-label="첫 행 예시" class="mapping-sample">
                {flow.sampleRows[0]?.[column.index] ?? '—'}
              </td>
              <td data-label="노트 필드" class="mapping-target">
                <span class="mapping-arrow" aria-hidden="true">→</span>
                <div class="mapping-select-wrap">
                  <Select
                    size="compact"
                    aria-label={`열 ${index + 1} 매핑`}
                    value={current.kind === 'field' ? `field:${current.field_id}` : current.kind}
                    disabled={flow.refreshing || !flow.definition}
                    onchange={(event) =>
                      flow.onMappingChange(index, (event.currentTarget as HTMLSelectElement).value)}
                  >
                    <option value="ignore">무시</option>
                    <option value="tags">태그</option>
                    {#each flow.definition?.fields ?? [] as field (field.id)}
                      <option value={`field:${field.id}`}>
                        {field.name}{flow.requiredIds.has(field.id) ? ' (필수)' : ''}
                      </option>
                    {/each}
                  </Select>
                  {#if current.kind !== 'ignore' && mappingEquals(current, flow.autoMapping[index])}
                    <span class="auto-badge">자동 매핑</span>
                  {/if}
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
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

  .mapping-section {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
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

  .error-list {
    margin: 0;
    padding-left: 18px;
  }

  .mapping-table {
    min-width: 560px;
    table-layout: fixed;
  }

  .mapping-table th:nth-child(1),
  .mapping-table td:nth-child(1) {
    width: 26%;
  }

  .mapping-table th:nth-child(2),
  .mapping-table td:nth-child(2) {
    width: 34%;
  }

  .mapping-table th:nth-child(3),
  .mapping-table td:nth-child(3) {
    width: 40%;
  }

  .mapping-column {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .mapping-col {
    font-size: var(--dims-text-xs);
  }

  .mapping-sample {
    color: var(--dims-ink-muted);
    overflow-wrap: anywhere;
  }

  .mapping-target {
    align-items: center;
    gap: var(--dims-space-1);
  }

  .mapping-arrow {
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .mapping-select-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }

  .auto-badge {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    min-height: 20px;
    padding: 0 var(--dims-space-1);
    border-radius: 999px;
    background: var(--dims-surface-success);
    color: var(--dims-review);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  @media (max-width: 767px) {
    .mapping-scroll {
      border: 0;
      background: transparent;
      overflow: visible;
    }

    .mapping-table {
      min-width: 0;
      table-layout: auto;
    }

    .mapping-table thead {
      display: none;
    }

    .mapping-table,
    .mapping-table tbody,
    .mapping-table tr,
    .mapping-table td {
      display: block;
      width: 100%;
    }

    .mapping-table tr.mapping-row {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: var(--dims-space-1);
      padding: 10px;
      border: 1px solid var(--dims-border);
      border-radius: var(--dims-radius-card);
      background: var(--dims-soft);
    }

    .mapping-table td {
      border: 0;
      padding: 0;
    }

    .mapping-target {
      display: flex;
    }

    .mapping-arrow {
      display: none;
    }

    .section-head {
      align-items: flex-start;
    }
  }

  :global(html[data-device='phone']) .mapping-scroll {
    border: 0;
    background: transparent;
    overflow: visible;
  }

  :global(html[data-device='phone']) .mapping-table {
    min-width: 0;
    table-layout: auto;
  }

  :global(html[data-device='phone']) .mapping-table thead {
    display: none;
  }

  :global(html[data-device='phone']) .mapping-table,
  :global(html[data-device='phone']) .mapping-table tbody,
  :global(html[data-device='phone']) .mapping-table tr,
  :global(html[data-device='phone']) .mapping-table td {
    display: block;
    width: 100%;
  }

  :global(html[data-device='phone']) .mapping-table tr.mapping-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: var(--dims-space-1);
    padding: 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
    background: var(--dims-soft);
  }

  :global(html[data-device='phone']) .mapping-table td {
    border: 0;
    padding: 0;
  }

  :global(html[data-device='phone']) .mapping-target {
    display: flex;
  }

  :global(html[data-device='phone']) .mapping-arrow {
    display: none;
  }

  :global(html[data-device='phone']) .section-head {
    align-items: flex-start;
  }
</style>
