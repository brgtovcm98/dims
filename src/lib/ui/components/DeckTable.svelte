<script lang="ts">
  import { resolve } from '$app/paths';
  import Icon from './Icon.svelte';
  import GroupMenu from './GroupMenu.svelte';
  import MenuItem from './MenuItem.svelte';
  import MenuPanel from './MenuPanel.svelte';
  import { hrefSuffix } from '../paths.js';
  import type { DeckSummary, GroupSummary } from '../state/home.svelte.js';

  let {
    groups,
    ungrouped,
    onedit,
    ondelete,
    onrename
  }: {
    groups: GroupSummary[];
    ungrouped: DeckSummary[];
    onedit: (deck: DeckSummary) => void;
    ondelete: (deck: DeckSummary) => void;
    onrename: (name: string) => void;
  } = $props();

  let collapsed = $state<Record<string, boolean>>({});

  function isExpanded(name: string): boolean {
    return !(collapsed[name] ?? false);
  }

  function toggleGroup(name: string): void {
    collapsed = { ...collapsed, [name]: isExpanded(name) };
  }

  function closeDeckMenu(event: MouseEvent): void {
    const details = (event.currentTarget as HTMLElement | null)?.closest('details');
    if (details) details.open = false;
  }
</script>

{#snippet deckRow(deck: DeckSummary, nested: boolean)}
  <tr class="deck-row" class:nested data-deck-id={deck.id}>
    <td class="name-cell">
      <a class="deck-link" href={resolve('/(local)/study/[deckId]', { deckId: deck.id })}>
        <span class="deck-icon" aria-hidden="true"><Icon name="deck" /></span>
        <span class="deck-name">{deck.name}</span>
      </a>
    </td>
    <td class="count-cell count new">{deck.newCount}</td>
    <td class="count-cell count learning">{deck.learningCount}</td>
    <td class="count-cell count review">
      {#if deck.done}
        <span class="done">완료</span>
      {:else}
        {deck.reviewCount}
      {/if}
    </td>
    <td class="actions-cell">
      <div class="row-actions">
        <details class="deck-menu">
          <summary aria-label={`${deck.name} 덱 메뉴`}><Icon name="more" /></summary>
          <div class="menu-pop">
            <MenuPanel>
              <MenuItem
                onclick={(event) => {
                  closeDeckMenu(event);
                  onedit(deck);
                }}
              >
                <Icon name="pencil" /> 덱 수정
              </MenuItem>
              <MenuItem
                danger
                onclick={(event) => {
                  closeDeckMenu(event);
                  ondelete(deck);
                }}
              >
                <Icon name="trash" /> 덱 삭제
              </MenuItem>
            </MenuPanel>
          </div>
        </details>
      </div>
    </td>
  </tr>
{/snippet}

<table class="deck-table">
  <colgroup>
    <col class="col-name" />
    <col class="col-count" />
    <col class="col-count" />
    <col class="col-count" />
    <col class="col-actions" />
  </colgroup>
  <thead>
    <tr>
      <th scope="col" class="name-head">덱 이름</th>
      <th scope="col" class="count-head"><span class="dot new"></span>신규</th>
      <th scope="col" class="count-head"><span class="dot learning"></span>학습 중</th>
      <th scope="col" class="count-head"><span class="dot review"></span>복습</th>
      <th scope="col" class="actions-head"><span class="visually-hidden">작업</span></th>
    </tr>
  </thead>
  <tbody>
    {#each groups as group (group.name)}
      <tr class="group-row" data-group={group.name}>
        <td class="name-cell">
          <button
            type="button"
            class="group-toggle"
            aria-expanded={isExpanded(group.name)}
            onclick={() => toggleGroup(group.name)}
          >
            <span class="chevron" class:closed={!isExpanded(group.name)}>
              <Icon name="chevron" />
            </span>
            <span class="folder-icon" aria-hidden="true"><Icon name="folder" /></span>
            <span class="group-name">{group.name}</span>
          </button>
        </td>
        <td class="count-cell count new">{group.newCount}</td>
        <td class="count-cell count learning">{group.learningCount}</td>
        <td class="count-cell count review">{group.reviewCount}</td>
        <td class="actions-cell">
          <div class="row-actions">
            <a
              class="group-study"
              href={resolve(`/(local)/study/group${hrefSuffix({ query: { name: group.name } })}`)}
            >
              그룹 학습
            </a>
            <GroupMenu groupName={group.name} onrename={() => onrename(group.name)} />
          </div>
        </td>
      </tr>
      {#if isExpanded(group.name)}
        {#each group.decks as deck (deck.id)}
          {@render deckRow(deck, true)}
        {/each}
      {/if}
    {/each}
    {#each ungrouped as deck (deck.id)}
      {@render deckRow(deck, false)}
    {/each}
  </tbody>
</table>

<style>
  .deck-table {
    width: 100%;
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 0;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    overflow: visible;
  }

  .col-count {
    width: 15.3%;
  }

  .col-actions {
    width: 154px;
  }

  .deck-table th,
  .deck-table td {
    padding: var(--dims-table-cell-pad-y) var(--dims-table-cell-pad-x);
    border: 0;
    text-align: left;
    vertical-align: middle;
  }

  .deck-table thead th {
    height: var(--dims-table-header-h);
    padding: 0 var(--dims-table-cell-pad-x);
    color: var(--dims-table-header-color);
    font-size: var(--dims-table-header-font-size);
    font-weight: var(--dims-table-header-font-weight);
    line-height: var(--dims-table-header-line-height);
    background: var(--dims-table-header-bg);
    border-bottom: var(--dims-table-divider-width) solid var(--dims-table-divider-color);
  }

  .deck-table thead th:first-child {
    padding-left: var(--dims-space-3);
    border-top-left-radius: var(--dims-radius-card);
  }

  .deck-table thead th:last-child {
    border-top-right-radius: var(--dims-radius-card);
  }

  .count-head {
    text-align: center !important;
    padding: 0 4px !important;
    white-space: nowrap;
  }

  .dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 6px;
    border-radius: 50%;
    vertical-align: middle;
  }

  .dot.new {
    background: var(--dims-ink);
  }

  .dot.learning {
    background: var(--dims-learning);
  }

  .dot.review {
    background: var(--dims-review);
  }

  .deck-table tbody tr + tr > * {
    border-top: var(--dims-table-divider-width) solid var(--dims-table-divider-color);
  }

  .group-row > * {
    height: var(--dims-table-row-h);
    background: var(--dims-tint);
  }

  .deck-row > * {
    height: var(--dims-table-row-h);
    background: var(--dims-paper);
  }

  .deck-row:hover > * {
    background: var(--dims-tint);
  }

  .name-cell {
    padding-left: 20px !important;
    padding-right: var(--dims-space-1) !important;
    overflow: hidden;
  }

  .group-toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
    max-width: 100%;
    min-height: 40px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: 650;
    text-align: left;
  }

  .chevron {
    display: inline-flex;
    flex: 0 0 auto;
    color: var(--dims-ink-muted);
    transition: transform 120ms ease;
  }

  .chevron.closed {
    transform: rotate(-90deg);
  }

  .folder-icon {
    display: inline-flex;
    flex: 0 0 auto;
    color: var(--dims-ink);
  }

  .group-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .deck-link {
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
    max-width: 100%;
    min-height: 40px;
  }

  .deck-row.nested .deck-link {
    padding-left: var(--dims-space-3);
  }

  .deck-icon {
    display: inline-flex;
    flex: 0 0 auto;
    color: var(--dims-ink-muted);
  }

  .deck-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--dims-text-md);
    font-weight: 600;
  }

  .count-cell {
    text-align: center !important;
    padding: 0 4px !important;
    font-size: var(--dims-text-md);
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .count-cell.new {
    color: var(--dims-ink);
  }

  .count-cell.learning {
    color: var(--dims-learning);
  }

  .count-cell.review {
    color: var(--dims-review);
  }

  .done {
    color: var(--dims-review);
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .actions-cell {
    padding: 0 var(--dims-space-1) 0 0 !important;
  }

  .row-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    min-height: 40px;
  }

  .group-study {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    padding: 0 10px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .group-study:hover {
    background: var(--dims-soft);
  }

  .deck-menu {
    position: relative;
  }

  .deck-menu summary {
    list-style: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: var(--dims-radius-sm);
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .deck-menu summary::-webkit-details-marker {
    display: none;
  }

  .deck-menu summary:hover {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
    min-width: 132px;
  }

  .deck-table tbody tr:last-child > *:first-child {
    border-bottom-left-radius: var(--dims-radius-card);
  }

  .deck-table tbody tr:last-child > *:last-child {
    border-bottom-right-radius: var(--dims-radius-card);
  }

  @media (max-width: 767px) {
    .col-count {
      width: 14.5%;
    }

    .col-actions {
      width: 44px;
    }

    .deck-table thead th {
      height: 36px;
      padding: 0 4px;
      font-size: var(--dims-text-xs);
    }

    .deck-table thead th:first-child {
      padding-left: 14px;
    }

    .deck-table .group-row > *,
    .deck-table .deck-row > * {
      height: 50px;
      padding-top: 0;
      padding-bottom: 0;
    }

    .name-cell {
      padding-left: 0 !important;
      padding-right: 4px !important;
    }

    .group-toggle {
      gap: 6px;
      padding-left: 10px;
      font-size: var(--dims-text-md);
    }

    .deck-link {
      gap: 6px;
      padding-left: 12px;
    }

    .deck-row.nested .deck-link {
      padding-left: var(--dims-space-4);
    }

    .count-cell {
      font-size: var(--dims-text-sm);
    }

    .done {
      font-size: var(--dims-text-xs);
    }

    .actions-cell {
      padding-right: 2px !important;
    }

    .group-study {
      display: none;
    }
  }

  :global(html[data-device='phone']) .col-count {
    width: 14.5%;
  }

  :global(html[data-device='phone']) .col-actions {
    width: 44px;
  }

  :global(html[data-device='phone']) .deck-table thead th {
    height: 36px;
    padding: 0 4px;
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .deck-table thead th:first-child {
    padding-left: 14px;
  }

  :global(html[data-device='phone']) .deck-table .group-row > *,
  :global(html[data-device='phone']) .deck-table .deck-row > * {
    height: 50px;
    padding-top: 0;
    padding-bottom: 0;
  }

  :global(html[data-device='phone']) .name-cell {
    padding-left: 0 !important;
    padding-right: 4px !important;
  }

  :global(html[data-device='phone']) .group-toggle {
    gap: 6px;
    padding-left: 10px;
    font-size: var(--dims-text-md);
  }

  :global(html[data-device='phone']) .deck-link {
    gap: 6px;
    padding-left: 12px;
  }

  :global(html[data-device='phone']) .deck-row.nested .deck-link {
    padding-left: var(--dims-space-4);
  }

  :global(html[data-device='phone']) .count-cell {
    font-size: var(--dims-text-sm);
  }

  :global(html[data-device='phone']) .done {
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .actions-cell {
    padding-right: 2px !important;
  }

  :global(html[data-device='phone']) .group-study {
    display: none;
  }
</style>
