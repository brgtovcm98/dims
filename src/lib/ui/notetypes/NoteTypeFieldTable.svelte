<script lang="ts">
  import { tick } from 'svelte';
  import Checkbox from '../components/Checkbox.svelte';
  import Icon from '../components/Icon.svelte';
  import MenuItem from '../components/MenuItem.svelte';
  import MenuPanel from '../components/MenuPanel.svelte';
  import Radio from '../components/Radio.svelte';
  import Select from '../components/Select.svelte';
  import type { FieldKind, NoteTypeField } from '../../shared/types.js';
  import { FIELD_KIND_OPTIONS, fieldKindLabel } from './model.js';

  let {
    fields,
    sortFieldId,
    readOnly = false,
    sortLocked = false,
    fieldUsage,
    onUpdateField,
    onSetSortField,
    onMoveField,
    onRemoveField
  }: {
    fields: readonly NoteTypeField[];
    sortFieldId: string;
    readOnly?: boolean;
    sortLocked?: boolean;
    fieldUsage?: (field: NoteTypeField) => string;
    onUpdateField: (fieldId: string, patch: Partial<NoteTypeField>) => void;
    onSetSortField: (fieldId: string) => void;
    onMoveField: (index: number, delta: number) => void;
    onRemoveField: (field: NoteTypeField) => void;
  } = $props();

  let editingFieldId = $state<string | null>(null);
  let originalName = '';
  let editingInput = $state<HTMLInputElement>();

  async function startEditing(field: NoteTypeField): Promise<void> {
    if (readOnly) return;
    editingFieldId = field.id;
    originalName = field.name;
    await tick();
    editingInput?.focus();
    editingInput?.select();
  }

  function commitEditing(): void {
    editingFieldId = null;
    editingInput = undefined;
  }

  function cancelEditing(field: NoteTypeField): void {
    if (field.name !== originalName) onUpdateField(field.id, { name: originalName });
    editingFieldId = null;
    editingInput = undefined;
  }

  function handleNameKeydown(event: KeyboardEvent, field: NoteTypeField): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitEditing();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEditing(field);
    }
  }

  let openFieldId = $state<string | null>(null);
  let menu = $state<HTMLDivElement>();
  let triggerEl = $state<HTMLButtonElement>();
  const menuBase = Math.random().toString(36).slice(2, 9);

  function menuIdFor(fieldId: string): string {
    return `field-menu-${menuBase}-${fieldId}`;
  }

  function items(): HTMLElement[] {
    return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
  }

  async function showMenu(
    fieldId: string,
    edge: 'first' | 'last' = 'first',
    trigger?: HTMLButtonElement
  ): Promise<void> {
    if (trigger) triggerEl = trigger;
    openFieldId = fieldId;
    await tick();
    const list = items();
    (edge === 'last' ? list[list.length - 1] : list[0])?.focus();
  }

  async function hideMenu(fieldId: string, restoreFocus: boolean): Promise<void> {
    if (openFieldId !== fieldId) return;
    openFieldId = null;
    if (restoreFocus) {
      await tick();
      triggerEl?.focus();
    }
  }

  function toggleMenu(fieldId: string, trigger: HTMLButtonElement): void {
    if (openFieldId === fieldId) void hideMenu(fieldId, false);
    else void showMenu(fieldId, 'first', trigger);
  }

  function onTriggerKeydown(event: KeyboardEvent, fieldId: string): void {
    const trigger = event.currentTarget as HTMLButtonElement;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      void showMenu(fieldId, 'first', trigger);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      void showMenu(fieldId, 'last', trigger);
    }
  }

  function onMenuKeydown(event: KeyboardEvent, fieldId: string): void {
    const list = items();
    const current = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      list[(current + 1) % list.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      list[(current - 1 + list.length) % list.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      list[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      list[list.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void hideMenu(fieldId, true);
    } else if (event.key === 'Tab') {
      void hideMenu(fieldId, false);
    }
  }

  function onWindowClick(event: MouseEvent): void {
    if (!openFieldId) return;
    const target = event.target as Node | null;
    if (
      target &&
      (menu?.contains(target) || (target instanceof Element && target.closest('.menu-trigger')))
    ) {
      return;
    }
    void hideMenu(openFieldId, false);
  }
</script>

<svelte:window onclick={onWindowClick} />

<div class="field-table-wrap dims-card">
  <table>
    <thead>
      <tr>
        <th scope="col" class="order-head">순서</th>
        <th scope="col">필드 이름</th>
        <th scope="col">형식</th>
        <th scope="col">필수 입력</th>
        <th scope="col">정렬 기준</th>
        {#if !readOnly}
          <th scope="col"><span class="visually-hidden">필드 메뉴</span></th>
        {/if}
      </tr>
    </thead>
    <tbody>
      {#each fields as field, index (field.id)}
        {@const isSort = sortFieldId === field.id}
        {@const usage = fieldUsage?.(field) ?? ''}
        <tr>
          <td class="order-cell">{index + 1}</td>
          <td>
            <div class="name-cell">
              {#if !readOnly && editingFieldId === field.id}
                <input
                  bind:this={editingInput}
                  class="name-input"
                  type="text"
                  aria-label={`${field.name || '필드'} 표시 이름`}
                  value={field.name}
                  maxlength={80}
                  oninput={(event) => onUpdateField(field.id, { name: event.currentTarget.value })}
                  onkeydown={(event) => handleNameKeydown(event, field)}
                  onblur={commitEditing}
                />
              {:else}
                <span class="field-name">{field.name}</span>
                {#if !readOnly}
                  <button
                    type="button"
                    class="pencil-button"
                    aria-label={`${field.name || '필드'} 표시 이름 편집`}
                    onclick={() => void startEditing(field)}
                  >
                    <Icon name="pencil" size={14} />
                  </button>
                {/if}
              {/if}
              {#if usage}<span class="field-usage muted small" title={usage}>{usage}</span>{/if}
            </div>
          </td>
          <td>
            {#if !readOnly}
              <Select
                class="kind-select"
                size="compact"
                aria-label={`${field.name || '필드'} 형식`}
                value={field.kind}
                disabled={isSort}
                onchange={(event) =>
                  onUpdateField(field.id, { kind: event.currentTarget.value as FieldKind })}
              >
                {#each FIELD_KIND_OPTIONS as option (option.value)}
                  <option value={option.value}>{option.label}</option>
                {/each}
              </Select>
            {:else}
              <span class="readonly-kind">{fieldKindLabel(field.kind)}</span>
            {/if}
          </td>
          <td class="check-cell">
            <Checkbox
              size={18}
              aria-label={`${field.name || '필드'} 필수`}
              checked={field.required}
              disabled={readOnly || isSort}
              onchange={(event) =>
                onUpdateField(field.id, { required: event.currentTarget.checked })}
            />
          </td>
          <td class="check-cell">
            <Radio
              size={18}
              class="sort-radio"
              name="sort-field"
              aria-label={`${field.name || '필드'} 정렬 기준`}
              checked={isSort}
              disabled={readOnly || sortLocked || field.kind !== 'markdown' || !field.required}
              onchange={() => {
                if (!readOnly && !isSort) onSetSortField(field.id);
              }}
            />
          </td>
          {#if !readOnly}
            <td class="menu-cell">
              <div class="field-menu">
                <button
                  type="button"
                  class="menu-trigger"
                  data-field-menu={field.id}
                  aria-haspopup="menu"
                  aria-expanded={openFieldId === field.id}
                  aria-controls={menuIdFor(field.id)}
                  aria-label={`${field.name || '필드'} 필드 메뉴`}
                  onclick={(event) => toggleMenu(field.id, event.currentTarget)}
                  onkeydown={(event) => onTriggerKeydown(event, field.id)}
                >
                  <Icon name="more" size={18} />
                </button>
                {#if openFieldId === field.id}
                  <div class="menu-pop" bind:this={menu}>
                    <MenuPanel
                      role="menu"
                      id={menuIdFor(field.id)}
                      tabindex={-1}
                      onkeydown={(event) => onMenuKeydown(event, field.id)}
                    >
                      <MenuItem
                        role="menuitem"
                        danger
                        aria-label={`${field.name || '필드'} 삭제`}
                        onclick={() => {
                          void hideMenu(field.id, false);
                          onRemoveField(field);
                        }}
                      >
                        <Icon name="trash" size={15} /> 삭제
                      </MenuItem>
                      <MenuItem
                        role="menuitem"
                        aria-label={`${field.name || '필드'} 위로 이동`}
                        disabled={index === 0}
                        onclick={() => {
                          void hideMenu(field.id, false);
                          onMoveField(index, -1);
                        }}
                      >
                        ↑ 위로
                      </MenuItem>
                      <MenuItem
                        role="menuitem"
                        aria-label={`${field.name || '필드'} 아래로 이동`}
                        disabled={index === fields.length - 1}
                        onclick={() => {
                          void hideMenu(field.id, false);
                          onMoveField(index, 1);
                        }}
                      >
                        ↓ 아래로
                      </MenuItem>
                    </MenuPanel>
                  </div>
                {/if}
              </div>
            </td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .field-table-wrap {
    min-width: 0;
    max-width: 100%;
  }

  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: var(--dims-text-sm);
  }

  th,
  td {
    padding: var(--dims-table-cell-pad-y) var(--dims-table-cell-pad-x);
    border-bottom: var(--dims-table-divider-width) solid var(--dims-table-divider-color);
    text-align: left;
    vertical-align: middle;
  }

  th {
    height: var(--dims-table-header-h-compact);
    padding-top: 0;
    padding-bottom: 0;
    background: var(--dims-table-header-bg);
    color: var(--dims-table-header-color);
    font-size: var(--dims-table-header-font-size);
    font-weight: var(--dims-table-header-font-weight);
    line-height: var(--dims-table-header-line-height);
    white-space: nowrap;
  }

  @media (min-width: 768px) {
    tbody tr {
      height: var(--dims-table-row-h-compact);
    }
  }

  tbody tr:last-child td {
    border-bottom: 0;
  }

  th:nth-child(1),
  td:nth-child(1) {
    width: 48px;
  }

  th:nth-child(3),
  td:nth-child(3) {
    width: 140px;
  }

  th:nth-child(4),
  td:nth-child(4) {
    width: 88px;
  }

  th:nth-child(5),
  td:nth-child(5) {
    width: 88px;
  }

  th:nth-child(6),
  td:nth-child(6) {
    width: 56px;
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    th:nth-child(1),
    td:nth-child(1) {
      width: 40px;
    }

    th:nth-child(3),
    td:nth-child(3) {
      width: 104px;
    }

    th:nth-child(4),
    td:nth-child(4) {
      width: 56px;
    }

    th:nth-child(5),
    td:nth-child(5) {
      width: 56px;
    }

    th:nth-child(6),
    td:nth-child(6) {
      width: 44px;
    }

    .field-name,
    .field-usage {
      white-space: nowrap;
    }

    .field-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  .order-head,
  .order-cell {
    text-align: center;
    color: var(--dims-ink-muted);
  }

  .name-cell {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
  }

  .field-name {
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: 500;
  }

  .pencil-button {
    display: inline-grid;
    place-items: center;
    flex: 0 0 auto;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
  }

  .pencil-button:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .name-input {
    width: 100%;
    min-width: 0;
    min-height: var(--dims-field-compact-h);
    padding: 0 var(--dims-space-1);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink);
  }

  .readonly-kind {
    color: var(--dims-ink);
  }

  .check-cell {
    text-align: center;
  }

  .check-cell :global(.checkbox),
  .check-cell :global(.radio) {
    vertical-align: middle;
  }

  .field-usage {
    min-width: 0;
    margin-left: var(--dims-space-1);
    font-size: var(--dims-text-xs);
    line-height: 1.4;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu-cell {
    text-align: right;
  }

  .field-menu {
    position: relative;
    display: inline-block;
    text-align: left;
  }

  .menu-trigger {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .menu-trigger:hover,
  .menu-trigger[aria-expanded='true'] {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
    min-width: 140px;
  }

  .small {
    font-size: var(--dims-text-sm);
  }

  @media (max-width: 767px) {
    th,
    td {
      padding: 0.375rem 0.25rem;
    }

    th {
      height: auto;
      font-size: var(--dims-text-xs);
      white-space: normal;
      line-height: 1.3;
    }

    th:nth-child(1),
    td:nth-child(1) {
      width: 24px;
    }

    th:nth-child(3),
    td:nth-child(3) {
      width: 84px;
    }

    th:nth-child(4),
    td:nth-child(4) {
      width: 40px;
    }

    th:nth-child(5),
    td:nth-child(5) {
      width: 40px;
    }

    th:nth-child(6),
    td:nth-child(6) {
      width: 32px;
    }

    .field-name {
      font-size: var(--dims-text-sm);
      overflow-wrap: anywhere;
    }

    .field-menu .menu-trigger {
      width: 28px;
      height: 28px;
    }

    .menu-pop {
      min-width: 128px;
    }
  }

  :global(html[data-device='phone']) th,
  :global(html[data-device='phone']) td {
    padding: 0.375rem 0.25rem;
  }

  :global(html[data-device='phone']) th {
    height: auto;
    font-size: var(--dims-text-xs);
    white-space: normal;
    line-height: 1.3;
  }

  :global(html[data-device='phone']) th:nth-child(1),
  :global(html[data-device='phone']) td:nth-child(1) {
    width: 24px;
  }

  :global(html[data-device='phone']) th:nth-child(3),
  :global(html[data-device='phone']) td:nth-child(3) {
    width: 84px;
  }

  :global(html[data-device='phone']) th:nth-child(4),
  :global(html[data-device='phone']) td:nth-child(4) {
    width: 40px;
  }

  :global(html[data-device='phone']) th:nth-child(5),
  :global(html[data-device='phone']) td:nth-child(5) {
    width: 40px;
  }

  :global(html[data-device='phone']) th:nth-child(6),
  :global(html[data-device='phone']) td:nth-child(6) {
    width: 32px;
  }

  :global(html[data-device='phone']) .field-name {
    font-size: var(--dims-text-sm);
    overflow-wrap: anywhere;
  }

  :global(html[data-device='phone']) .field-menu .menu-trigger {
    width: 28px;
    height: 28px;
  }

  :global(html[data-device='phone']) .menu-pop {
    min-width: 128px;
  }
</style>
