<script lang="ts">
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import { IMPORT_LIMIT_LABELS } from './model.js';
  import type { ImportFlowState } from './flow.svelte.js';

  let { flow }: { flow: ImportFlowState } = $props();

  let fileInput: HTMLInputElement | undefined = $state();
  let dragging = $state(false);

  function onFileInput(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    input.value = '';
    if (picked) void flow.uploadFile(picked);
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    dragging = false;
    if (flow.uploading || flow.refreshing) return;
    const dropped = event.dataTransfer?.files?.[0];
    if (dropped) void flow.uploadFile(dropped);
  }
</script>

<section class="file-step" aria-labelledby="import-file-title">
  <h2 id="import-file-title">파일 선택</h2>
  <div
    class="dropzone"
    class:dragging
    role="group"
    aria-label="CSV/TSV 파일 선택 또는 끌어 놓기"
    ondragover={(event) => {
      event.preventDefault();
      dragging = true;
    }}
    ondragleave={() => (dragging = false)}
    ondrop={onDrop}
  >
    <span class="upload-badge" aria-hidden="true">
      <svg
        class="upload-icon desktop-only"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M12 16V4m0 0L8 8m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
      </svg>
      <span class="mobile-only">CSV</span>
    </span>
    <p class="drop-title">
      <span class="desktop-only">CSV 또는 TSV 파일을 여기로 끌어오세요</span>
      <span class="mobile-only">CSV / TSV 파일 선택</span>
    </p>
    <p class="drop-limits">
      <span class="desktop-only">
        UTF-8 인코딩 · 최대 {IMPORT_LIMIT_LABELS.bytes} · 최대 {IMPORT_LIMIT_LABELS.rows}행
      </span>
      <span class="mobile-only">
        UTF-8 · 최대 {IMPORT_LIMIT_LABELS.bytes} · {IMPORT_LIMIT_LABELS.rows} 행까지 지원
      </span>
    </p>
    <input
      bind:this={fileInput}
      class="visually-hidden"
      type="file"
      accept=".csv,.tsv,text/csv,text/tab-separated-values"
      tabindex="-1"
      aria-hidden="true"
      disabled={flow.uploading}
      onchange={onFileInput}
    />
    <Button
      variant="primary"
      loading={flow.uploading}
      disabled={flow.uploading}
      onclick={() => fileInput?.click()}
    >
      <span class="desktop-only">파일 선택</span>
      <span class="mobile-only">파일 선택하기</span>
    </Button>
  </div>

  {#if flow.uploading}
    <p class="loading" role="status">파일을 올리고 분석하는 중…</p>
  {/if}

  {#if flow.uploadError}
    <AlertBanner tone="alert" title="파일을 가져오지 못했습니다">
      {flow.uploadError}
      {#snippet action()}
        {#if flow.retryFile}
          <Button variant="secondary" onclick={() => void flow.uploadFile(flow.retryFile!)}>
            다시 시도
          </Button>
        {/if}
      {/snippet}
    </AlertBanner>
  {/if}

  <section class="format-example" aria-labelledby="import-format-title">
    <h2 id="import-format-title">파일 형식 예시</h2>
    <p class="muted small">첫 행에 필드 이름을 입력하면 해당 열을 자동으로 연결합니다.</p>
    <div class="table-scroll">
      <table class="example-table">
        <thead>
          <tr>
            <th scope="col">앞면</th>
            <th scope="col">뒷면</th>
            <th scope="col">메모</th>
            <th scope="col">태그</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>引き出す</td>
            <td>꺼내다</td>
            <td>예금을 인출하다</td>
            <td>동사</td>
          </tr>
          <tr>
            <td>確かめる</td>
            <td>확인하다</td>
            <td>사실을 확인하다</td>
            <td>동사</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="guide-card" aria-labelledby="import-guide-title">
    <h2 id="import-guide-title">안내</h2>
    <p>
      CSV/TSV · UTF-8(BOM 허용) · 최대 {IMPORT_LIMIT_LABELS.bytes} · {IMPORT_LIMIT_LABELS.rows}
      행 · {IMPORT_LIMIT_LABELS.columns}개 열까지 가져올 수 있습니다. 인코딩이 UTF-8이 아니면 오류로
      안내합니다.
    </p>
    <p>
      {IMPORT_LIMIT_LABELS.bytes}를 넘는 파일은 선택 즉시 안내하며, {IMPORT_LIMIT_LABELS.rows}
      행·{IMPORT_LIMIT_LABELS.columns}개 열 초과는 서버가 거절합니다.
    </p>
    <p>
      대용량 파일이나 열 매핑 작업은 데스크톱에서 더 편리하게 진행할 수 있습니다. 임포트는 인터넷에
      연결되어 있을 때만 사용할 수 있습니다.
    </p>
  </section>
</section>

<style>
  .file-step {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--dims-space-1);
    min-height: 284px;
    padding: var(--dims-space-4) var(--dims-space-2);
    border: 1px dashed var(--dims-border-strong);
    border-radius: var(--dims-radius-card);
    background: var(--dims-surface-tint);
    text-align: center;
    min-width: 0;
  }

  .dropzone.dragging {
    border-color: var(--dims-ink);
    background: var(--dims-active);
  }

  .upload-badge {
    display: inline-grid;
    place-items: center;
    width: 54px;
    height: 54px;
    border-radius: var(--dims-radius-card);
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .upload-icon {
    width: 28px;
    height: 28px;
  }

  .drop-title {
    font-size: var(--dims-text-lg);
    font-weight: 700;
    color: var(--dims-ink);
  }

  .drop-limits {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .mobile-only {
    display: none;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .loading {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .format-example {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .guide-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
    min-width: 0;
  }

  .guide-card h2 {
    font-size: var(--dims-text-sm);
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

  .example-table tbody td {
    color: var(--dims-body);
  }

  .example-table tbody td:first-child {
    color: var(--dims-ink);
    font-weight: 600;
  }

  @media (max-width: 767px) {
    .desktop-only {
      display: none;
    }

    .mobile-only {
      display: inline;
    }

    .dropzone {
      justify-content: flex-start;
      min-height: 0;
      padding: var(--dims-space-3) var(--dims-space-2);
    }

    .upload-badge {
      width: 44px;
      height: 44px;
      font-size: var(--dims-text-xs);
      font-weight: 700;
    }

    .drop-title {
      font-size: var(--dims-text-md);
    }

    .drop-limits {
      font-size: var(--dims-text-xs);
    }

    .format-example {
      display: none;
    }
  }

  :global(html[data-device='phone']) .desktop-only {
    display: none;
  }

  :global(html[data-device='phone']) .mobile-only {
    display: inline;
  }

  :global(html[data-device='phone']) .dropzone {
    justify-content: flex-start;
    min-height: 0;
    padding: var(--dims-space-3) var(--dims-space-2);
  }

  :global(html[data-device='phone']) .upload-badge {
    width: 44px;
    height: 44px;
    font-size: var(--dims-text-xs);
    font-weight: 700;
  }

  :global(html[data-device='phone']) .drop-title {
    font-size: var(--dims-text-md);
  }

  :global(html[data-device='phone']) .drop-limits {
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .format-example {
    display: none;
  }
</style>
