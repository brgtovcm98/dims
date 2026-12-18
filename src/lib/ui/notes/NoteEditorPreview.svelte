<script lang="ts">
  import type { CardRow, NoteRow, SettingsRow } from '../../client/db/tables.js';
  import type { DimsDB } from '../../client/index.js';
  import CardView from '../components/CardView.svelte';
  import Icon from '../components/Icon.svelte';
  import Select from '../components/Select.svelte';
  import { cardStateLabel, formatDue } from './model.js';
  import type { PreviewCard } from './note-editor-preview.js';

  let {
    mode,
    previewCards,
    activePreview,
    cards,
    original,
    settings,
    isCustomType,
    showTemplateSelect,
    db,
    online,
    onStepPreview,
    onSelectPreview
  }: {
    mode: 'page' | 'panel' | 'study';
    previewCards: PreviewCard[];
    activePreview: number;
    cards: CardRow[];
    original: NoteRow | null;
    settings: SettingsRow | null;
    isCustomType: boolean;
    showTemplateSelect: boolean;
    db: DimsDB;
    online: boolean;
    onStepPreview: (delta: number) => void;
    onSelectPreview: (index: number) => void;
  } = $props();
</script>

<div class="preview-panel" class:study={mode === 'study'}>
  <div class="panel-head">
    <span class="panel-title"><Icon name="eye" /> 카드 미리보기</span>
    {#if showTemplateSelect && previewCards.length > 0}
      <div class="template-select">
        <Select
          size="compact"
          aria-label="템플릿 방향"
          value={String(activePreview)}
          onchange={(event) =>
            onSelectPreview(Number((event.currentTarget as HTMLSelectElement).value))}
        >
          {#each previewCards as card, index (card.key)}
            <option value={String(index)}>{card.direction}</option>
          {/each}
        </Select>
      </div>
    {:else}
      <div class="preview-nav">
        <button
          type="button"
          aria-label="이전 카드"
          onclick={() => onStepPreview(-1)}
          disabled={previewCards.length <= 1}
        >
          <Icon name="chevronLeft" />
        </button>
        <span>{previewCards.length ? activePreview + 1 : 0} / {previewCards.length}</span>
        <button
          type="button"
          aria-label="다음 카드"
          onclick={() => onStepPreview(1)}
          disabled={previewCards.length <= 1}
        >
          <Icon name="chevronRight" />
        </button>
      </div>
    {/if}
  </div>
  {#if previewCards.length === 0}
    <div class="preview-card empty-preview" class:study={mode === 'study'}>
      <p class="empty">생성될 카드가 없습니다.</p>
    </div>
  {:else}
    <div class="preview-card" class:study={mode === 'study'}>
      <div class="face">
        {#key previewCards[activePreview]?.mode}
          <CardView
            html={previewCards[activePreview]?.front ?? ''}
            mode={previewCards[activePreview]?.mode ?? 'blocks'}
            face="front"
            css={previewCards[activePreview]?.css ?? ''}
            {db}
            {online}
          />
        {/key}
      </div>
      <div class="face back">
        {#key previewCards[activePreview]?.mode}
          <CardView
            html={previewCards[activePreview]?.back ?? ''}
            mode={previewCards[activePreview]?.mode ?? 'blocks'}
            face="back"
            css={previewCards[activePreview]?.css ?? ''}
            {db}
            {online}
          />
        {/key}
      </div>
    </div>
  {/if}
</div>

{#if mode !== 'study'}
  <section
    class="generated-panel"
    class:status-panel={Boolean(original)}
    aria-label={original ? '카드 상태' : '생성될 카드'}
  >
    <div class="panel-head">
      <span class="panel-title">{original ? '카드 상태' : '생성될 카드'}</span>
      <span class="panel-count">{previewCards.length}장</span>
    </div>
    {#if previewCards.length === 0}
      <p class="empty">생성될 카드가 없습니다.</p>
    {:else}
      <table class="generated-table">
        <thead class="visually-hidden">
          <tr>
            <th>카드</th>
            <th>방향</th>
            <th>상태</th>
          </tr>
        </thead>
        <tbody>
          {#each previewCards as card, index (card.key)}
            {@const existing = cards.find((row) => row.id === card.key)}
            <tr class:active={activePreview === index}>
              <td class="gc-name">카드 {index + 1}</td>
              <td class="gc-dir">{card.direction}</td>
              <td class="gc-state">
                {#if original && existing}
                  <span
                    class="state-dot"
                    class:learning={existing.state === 1 || existing.state === 3}
                    class:review={existing.state === 2}
                  ></span>
                  <span>{cardStateLabel(existing.state)}</span>
                  <span class="gc-due">
                    {formatDue(existing.due_at, Date.now(), settings?.timezone ?? 'UTC')}
                  </span>
                {:else}
                  <span class="state-dot new"></span>
                  <span>신규</span>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    {#if isCustomType}
      <p class="generated-note">* 필수 입력 · 값이 없는 선택 필드는 숨겨집니다.</p>
    {/if}
  </section>
{/if}

<style>
  .preview-panel {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    padding: 20px;
    background: var(--dims-tint);
    border-radius: var(--dims-radius-lg);
    min-width: 0;
  }

  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .panel-title {
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: 700;
    line-height: 1.45;
  }

  .panel-title :global(svg) {
    color: var(--dims-ink-muted);
  }

  .panel-count {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .preview-nav {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 34px;
    padding: 0 4px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    font-variant-numeric: tabular-nums;
  }

  .template-select {
    flex: 0 0 144px;
    width: 144px;
    min-width: 0;
  }

  .preview-nav button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .preview-nav button:hover:not(:disabled) {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .preview-card {
    display: flex;
    flex-direction: column;
    min-height: 423px;
    padding: 20px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    justify-content: center;
    min-width: 0;
  }

  .preview-card.empty-preview {
    min-height: 220px;
  }

  .preview-card .face {
    padding: 14px 4px;
    min-width: 0;
  }

  .preview-card .face.back {
    border-top: 1px solid var(--dims-line);
  }

  .preview-card :global(.card-host) {
    text-align: center;
  }

  .generated-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 18px 20px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    min-width: 0;
  }

  .generated-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }

  .generated-table td {
    padding: var(--dims-space-1) 0;
    vertical-align: middle;
    font-size: var(--dims-text-sm);
    border-top: 1px solid var(--dims-line);
  }

  .generated-table tbody tr:first-child td {
    border-top: 0;
  }

  .generated-table tr.active td {
    font-weight: 600;
  }

  .gc-name {
    width: 70px;
    color: var(--dims-ink);
    font-weight: 600;
  }

  .gc-dir {
    color: var(--dims-body);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding-right: var(--dims-space-1) !important;
  }

  .gc-state {
    width: 104px;
    text-align: right;
    color: var(--dims-ink-muted);
    white-space: nowrap;
  }

  .gc-due {
    display: block;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    font-weight: 400;
  }

  .state-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 6px;
    border-radius: 50%;
    background: var(--dims-ink-muted);
    vertical-align: middle;
  }

  .state-dot.new {
    background: var(--dims-ink);
  }

  .state-dot.learning {
    background: var(--dims-learning);
  }

  .state-dot.review {
    background: var(--dims-review);
  }

  .generated-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .empty {
    padding: var(--dims-space-2);
    text-align: center;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  @media (max-width: 767px) {
    .preview-panel {
      padding: 14px;
    }

    .preview-card {
      min-height: 300px;
      padding: 14px;
    }

    .generated-panel {
      padding: 14px;
    }
  }

  :global(html[data-device='phone']) .preview-panel {
    padding: 14px;
  }

  :global(html[data-device='phone']) .preview-card {
    min-height: 300px;
    padding: 14px;
  }

  :global(html[data-device='phone']) .generated-panel {
    padding: 14px;
  }

  .preview-panel.study {
    padding: var(--dims-space-2);
    background: var(--dims-tint);
  }

  .preview-panel.study .preview-card {
    min-height: 300px;
    padding: var(--dims-space-2);
  }
</style>
