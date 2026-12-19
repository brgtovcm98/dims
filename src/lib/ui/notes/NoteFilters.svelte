<script lang="ts">
  import Checkbox from '../components/Checkbox.svelte';
  import Icon from '../components/Icon.svelte';
  import NoteFilterSelect from './NoteFilterSelect.svelte';
  import { countAdvancedFilters, type DeckFilterOption, type NoteFilters } from './model.js';
  import type { NoteTypeRow } from '../../client/db/tables.js';

  let {
    filters = $bindable(),
    deckOptions,
    types,
    allTags,
    searchPlaceholder = '노트 내용 검색'
  }: {
    filters: NoteFilters;
    deckOptions: DeckFilterOption[];
    types: NoteTypeRow[];
    allTags: string[];
    searchPlaceholder?: string;
  } = $props();

  let open = $state(false);
  let filterButton: HTMLButtonElement;
  let panel = $state<HTMLDivElement>();
  const advancedCount = $derived(countAdvancedFilters(filters));
  const deckChoices = $derived([{ value: 'all', label: '모든 덱' }, ...deckOptions]);
  const typeChoices = $derived([
    { value: 'all', label: '노트 유형' },
    ...types.map(({ id, name }) => ({ value: id, label: name }))
  ]);
  const tagChoices = $derived([
    { value: 'all', label: '태그' },
    ...allTags.map((tag) => ({ value: tag, label: tag }))
  ]);
  const noteStates = [
    { value: 'all', label: '전체' },
    { value: 'active', label: '활성' },
    { value: 'draft', label: '초안' },
    { value: 'pending_delete', label: '삭제 대기' }
  ] as const;
  const cardStates = [
    { value: 'all', label: '전체' },
    { value: 'new', label: '신규' },
    { value: 'learning', label: '학습 중' },
    { value: 'review', label: '복습' },
    { value: 'relearning', label: '재학습' }
  ] as const;
  const suspensionChoices = [
    { value: 'all', label: '전체' },
    { value: 'yes', label: '보류만' },
    { value: 'no', label: '보류 제외' }
  ] as const;

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open || event.defaultPrevented) return;
    const path = event.composedPath();
    if (!panel || (!path.includes(panel) && !path.includes(filterButton))) return;
    event.preventDefault();
    open = false;
    filterButton.focus({ preventScroll: true });
  }

  function closeOutsidePanel(event: Event) {
    if (!open || !panel) return;
    const path = event.composedPath();
    if (!path.includes(panel) && !path.includes(filterButton)) open = false;
  }

  function update<K extends keyof NoteFilters>(key: K, value: NoteFilters[K]) {
    filters = { ...filters, [key]: value };
  }

  function reset() {
    filters = {
      ...filters,
      search: '',
      deck: 'all',
      tag: 'all',
      notetype: 'all',
      status: 'all',
      cardState: 'all',
      suspended: 'all',
      leech: false
    };
  }
</script>

<svelte:window onkeydown={onWindowKeydown} onclickcapture={closeOutsidePanel} />

<div class="filter-area">
  <section class="filters" aria-label="노트 필터">
    <label class="search">
      <span class="sr-only">검색</span>
      <span class="search-icon" aria-hidden="true"><Icon name="search" /></span>
      <input
        type="search"
        placeholder={searchPlaceholder}
        value={filters.search}
        oninput={(event) => update('search', event.currentTarget.value)}
      />
    </label>

    <div class="filter-chips">
      <div class="select-chip deck-filter">
        <NoteFilterSelect
          chip
          label="그룹·덱"
          value={filters.deck}
          options={deckChoices}
          onchange={(value) => update('deck', value)}
        />
      </div>

      <div class="select-chip type-filter">
        <NoteFilterSelect
          chip
          label="노트 유형"
          value={filters.notetype}
          options={typeChoices}
          onchange={(value) => update('notetype', value)}
        />
      </div>

      <div class="select-chip tag-filter">
        <NoteFilterSelect
          chip
          label="태그"
          value={filters.tag}
          options={tagChoices}
          onchange={(value) => update('tag', value)}
        />
      </div>

      <span class="chip-action">
        <button
          type="button"
          class="leech-chip"
          class:active={filters.leech}
          aria-pressed={filters.leech}
          onclick={() => update('leech', !filters.leech)}
        >
          거머리
        </button>
      </span>

      <span class="chip-action">
        <button
          type="button"
          class="filter-button"
          class:active={open || advancedCount > 0}
          aria-label="필터"
          aria-expanded={open}
          aria-controls={open ? 'note-filter-panel' : undefined}
          bind:this={filterButton}
          onclick={() => {
            open = !open;
            if (open) filterButton.focus({ preventScroll: true });
          }}
        >
          <Icon name="filter" />
          <span class="filter-label">필터</span>
          {#if advancedCount > 0}<span class="filter-count" aria-hidden="true">
              {advancedCount}
            </span>{/if}
          <span class="filter-chevron" aria-hidden="true"><Icon name="chevron" /></span>
        </button>
      </span>
    </div>
  </section>

  {#if open}
    <div
      class="filter-panel"
      id="note-filter-panel"
      role="region"
      aria-label="상세 필터"
      bind:this={panel}
    >
      <div class="filter-panel-head">
        <strong>필터</strong>
        <button type="button" class="ghost reset" onclick={reset}>필터 초기화</button>
      </div>

      <div class="panel-field">
        <span aria-hidden="true">노트 상태</span>
        <NoteFilterSelect
          label="노트 상태"
          value={filters.status}
          options={noteStates}
          onchange={(value) => update('status', value)}
        />
      </div>

      <div class="panel-field">
        <span aria-hidden="true">카드 상태</span>
        <NoteFilterSelect
          label="카드 상태"
          value={filters.cardState}
          options={cardStates}
          onchange={(value) => update('cardState', value)}
        />
      </div>

      <div class="panel-field">
        <span aria-hidden="true">보류</span>
        <NoteFilterSelect
          label="보류"
          value={filters.suspended}
          options={suspensionChoices}
          onchange={(value) => update('suspended', value)}
        />
      </div>

      <label class="check">
        <Checkbox
          size={16}
          checked={filters.leech}
          onchange={(event) => update('leech', event.currentTarget.checked)}
        />
        <span>거머리만</span>
      </label>
    </div>
  {/if}
</div>

<style>
  .filter-area {
    position: relative;
    min-width: 0;
    max-width: 100%;
  }

  .filters {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    max-width: 100%;
  }

  .filter-chips {
    display: contents;
  }

  .chip-action {
    display: contents;
  }

  input {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    min-height: var(--dims-field-filter-h);
    padding: 0 var(--dims-field-pad-x);
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: var(--dims-leading-normal);
  }

  .search {
    position: relative;
    display: block;
    flex: 1 1 240px;
    min-width: 120px;
    max-width: 100%;
  }

  .search input {
    padding-left: 36px;
    padding-right: var(--dims-field-pad-x);
  }

  .search-icon {
    position: absolute;
    left: 12px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    color: var(--dims-ink-muted);
    pointer-events: none;
  }

  .select-chip {
    display: block;
    flex: 0 1 155px;
    width: 155px;
    min-width: 0;
  }

  .type-filter {
    flex-basis: 132px;
    width: 132px;
  }

  .tag-filter {
    flex-basis: 110px;
    width: 110px;
  }

  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: var(--dims-field-filter-h);
    padding: 0 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  button:hover {
    background: var(--dims-soft);
  }

  .filter-button {
    flex: 0 0 auto;
    min-width: 127px;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
  }

  .filter-chevron {
    display: inline-flex;
  }

  .filter-button[aria-expanded='true'] .filter-chevron {
    transform: rotate(180deg);
  }

  .filter-button.active {
    border-color: var(--dims-ink);
    color: var(--dims-ink);
  }

  .filter-count {
    display: inline-grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 999px;
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  .leech-chip {
    display: none;
  }

  .filter-panel {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 20;
    display: grid;
    gap: 12px;
    width: min(340px, 100%);
    max-width: 100%;
    max-height: min(70vh, 520px);
    overflow: auto;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
    background: var(--dims-paper);
    box-shadow: var(--dims-shadow-popover);
    color: var(--dims-body);
  }

  .filter-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    color: var(--dims-ink);
  }

  .reset {
    min-height: 32px;
    padding: 0 10px;
    border-color: transparent;
    background: transparent;
    color: var(--dims-ink-muted);
  }

  .reset:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .panel-field {
    display: grid;
    gap: 4px;
    min-width: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: 36px;
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  @media (max-width: 767px) {
    .filters {
      flex-wrap: wrap;
      gap: var(--dims-space-1);
    }

    .search {
      flex: 1 0 100%;
      width: 100%;
    }

    .search input {
      min-height: var(--dims-field-h);
      border-radius: var(--dims-radius);
    }

    .filter-chips {
      display: flex;
      flex-wrap: nowrap;
      align-items: center;
      gap: var(--dims-space-1);
      width: 100%;
      max-width: 100%;
      overflow-x: auto;
      padding-bottom: 2px;
      scrollbar-width: thin;
    }

    .chip-action {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
      min-width: var(--dims-field-h);
      min-height: var(--dims-field-h);
    }

    .select-chip,
    .type-filter,
    .tag-filter {
      flex: 0 0 auto;
      width: auto;
    }

    /* Visual 26px chips keep a 44px touch target through the label wrapper. */
    .select-chip {
      padding: 9px 0;
    }

    .filter-chips :global(.select-trigger) {
      height: 26px;
      min-height: 26px;
      padding: 4px 8px;
      border-color: var(--dims-line);
      border-radius: 999px;
      background: var(--dims-soft);
      color: var(--dims-body);
      font-size: 11px;
      line-height: 1.45;
    }

    .filter-chips :global(.select-trigger::after) {
      content: '';
      position: absolute;
      inset: -9px 0;
    }

    .filter-chips button {
      height: 26px;
      min-height: 26px;
      padding: 4px 8px;
      border: 1px solid var(--dims-line);
      border-radius: 999px;
      background: var(--dims-soft);
      color: var(--dims-body);
      font-size: 11px;
      font-weight: 500;
      line-height: 1.45;
      position: relative;
    }

    .filter-chips button::after {
      content: '';
      position: absolute;
      left: 50%;
      top: 50%;
      width: max(100%, var(--dims-field-h));
      height: max(100%, var(--dims-field-h));
      transform: translate(-50%, -50%);
    }

    .filter-panel .reset {
      min-height: var(--dims-field-h);
    }

    .filter-panel .check {
      min-height: var(--dims-field-h);
    }

    .deck-filter :global(.filter-select) {
      max-width: 92px;
    }

    .type-filter :global(.filter-select) {
      max-width: 86px;
    }

    .tag-filter :global(.filter-select) {
      max-width: 64px;
    }

    .leech-chip {
      display: inline-flex;
      flex: 0 0 auto;
    }

    .filter-button {
      min-width: var(--dims-field-h);
      gap: 4px;
    }

    .filter-label,
    .filter-chevron {
      display: none;
    }

    .leech-chip.active {
      border-color: var(--dims-ink);
      background: var(--dims-active);
      color: var(--dims-ink);
    }

    .filter-panel {
      position: static;
      width: 100%;
      max-height: none;
      margin-top: var(--dims-space-1);
      border-radius: var(--dims-radius);
    }
  }

  :global(html[data-device='phone']) .filters {
    flex-wrap: wrap;
    gap: var(--dims-space-1);
  }

  :global(html[data-device='phone']) .search {
    flex: 1 0 100%;
    width: 100%;
  }

  :global(html[data-device='phone']) .search input {
    min-height: var(--dims-field-h);
    border-radius: var(--dims-radius);
  }

  :global(html[data-device='phone']) .filter-chips {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: var(--dims-space-1);
    width: 100%;
    max-width: 100%;
    overflow-x: auto;
    padding-bottom: 2px;
    scrollbar-width: thin;
  }

  :global(html[data-device='phone']) .chip-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    min-width: var(--dims-field-h);
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .select-chip,
  :global(html[data-device='phone']) .type-filter,
  :global(html[data-device='phone']) .tag-filter {
    flex: 0 0 auto;
    width: auto;
  }

  :global(html[data-device='phone']) .select-chip {
    padding: 9px 0;
  }

  :global(html[data-device='phone']) .filter-chips :global(.select-trigger) {
    height: 26px;
    min-height: 26px;
    padding: 4px 8px;
    border-color: var(--dims-line);
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: 11px;
    line-height: 1.45;
  }

  :global(html[data-device='phone']) .filter-chips :global(.select-trigger::after) {
    content: '';
    position: absolute;
    inset: -9px 0;
  }

  :global(html[data-device='phone']) .filter-chips button {
    height: 26px;
    min-height: 26px;
    padding: 4px 8px;
    border: 1px solid var(--dims-line);
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: 11px;
    font-weight: 500;
    line-height: 1.45;
    position: relative;
  }

  :global(html[data-device='phone']) .filter-chips button::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: max(100%, var(--dims-field-h));
    height: max(100%, var(--dims-field-h));
    transform: translate(-50%, -50%);
  }

  :global(html[data-device='phone']) .filter-panel .reset {
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .filter-panel .check {
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .deck-filter :global(.filter-select) {
    max-width: 92px;
  }

  :global(html[data-device='phone']) .type-filter :global(.filter-select) {
    max-width: 86px;
  }

  :global(html[data-device='phone']) .tag-filter :global(.filter-select) {
    max-width: 64px;
  }

  :global(html[data-device='phone']) .leech-chip {
    display: inline-flex;
    flex: 0 0 auto;
  }

  :global(html[data-device='phone']) .filter-button {
    min-width: var(--dims-field-h);
    gap: 4px;
  }

  :global(html[data-device='phone']) .filter-label,
  :global(html[data-device='phone']) .filter-chevron {
    display: none;
  }

  :global(html[data-device='phone']) .leech-chip.active {
    border-color: var(--dims-ink);
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  :global(html[data-device='phone']) .filter-panel {
    position: static;
    width: 100%;
    max-height: none;
    margin-top: var(--dims-space-1);
    border-radius: var(--dims-radius);
  }
</style>
