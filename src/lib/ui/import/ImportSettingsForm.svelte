<script lang="ts">
  import AlertBanner from '../components/AlertBanner.svelte';
  import Checkbox from '../components/Checkbox.svelte';
  import DeckPicker from '../components/DeckPicker.svelte';
  import Select from '../components/Select.svelte';
  import TextField from '../components/TextField.svelte';
  import { DELIMITER_OPTIONS, DUPLICATE_OPTIONS } from './model.js';
  import type { DuplicateMode } from './contract.js';
  import type { ImportFlowState } from './flow.svelte.js';

  let { flow }: { flow: ImportFlowState } = $props();
</script>

{#if flow.job}
  <section class="settings-section" aria-labelledby="import-settings-title">
    <div class="section-head">
      <h2 id="import-settings-title">가져오기 설정</h2>
      {#if flow.unsyncedTypeNames}
        <p class="muted small">동기화 필요 유형: {flow.unsyncedTypeNames}</p>
      {/if}
    </div>

    <div class="settings-row">
      <label class="field">
        <span>덱</span>
        <DeckPicker
          size="standard"
          options={flow.deckPickerOptions}
          placeholder={flow.selectedDeckId ? undefined : '덱을 선택하세요'}
          bind:value={flow.selectedDeckId}
          disabled={flow.refreshing || flow.uploading || flow.decks.length === 0}
          onchange={(event) => flow.onDeckChange(event)}
        />
      </label>
      <div class="field">
        <div class="field-head">
          <label for="import-type-select">노트 유형</label>
          {#if flow.currentVersionLabel}
            <span class="version-note">현재 버전 {flow.currentVersionLabel}</span>
          {/if}
        </div>
        <Select
          size="standard"
          id="import-type-select"
          bind:value={flow.selectedTypeId}
          disabled={flow.refreshing || flow.uploading || flow.types.length === 0}
          onchange={(event) => flow.onTypeChange(event)}
        >
          {#if flow.types.length === 0}
            <option value="">노트 유형이 없습니다</option>
          {/if}
          {#each flow.types as type (type.id)}
            <option value={type.id} disabled={!type.synced}>
              {type.name}{type.synced ? '' : ' (동기화 필요)'}
            </option>
          {/each}
        </Select>
      </div>
      <label class="field">
        <span>구분자</span>
        <Select
          size="standard"
          bind:value={flow.delimiterChoice}
          disabled={flow.refreshing || flow.uploading}
          onchange={(event) => flow.onDelimiterChange(event)}
        >
          {#each DELIMITER_OPTIONS as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </Select>
      </label>
      <label class="field">
        <span>중복 처리</span>
        <Select
          size="standard"
          value={flow.duplicate}
          disabled={flow.refreshing || flow.uploading}
          onchange={(event) =>
            flow.onDuplicateChange(
              (event.currentTarget as HTMLSelectElement).value as DuplicateMode
            )}
        >
          {#each DUPLICATE_OPTIONS as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </Select>
      </label>
    </div>
    {#if flow.duplicateHint}
      <p class="muted small duplicate-hint">{flow.duplicateHint}</p>
    {/if}

    <div class="tags-header-row">
      <div class="tags-field">
        <TextField
          label="공통 태그"
          bind:value={flow.commonTagsInput}
          placeholder="예: 영어, jlpt-n5"
          hint="모든 행에 붙일 태그 · 쉼표 또는 공백으로 구분"
          onenter={() => flow.clearPreviewState()}
        />
      </div>
      <label class="check header-check">
        <Checkbox
          size={18}
          checked={flow.hasHeader}
          disabled={flow.refreshing || flow.uploading}
          onchange={(event) => flow.onHeaderChange(event)}
        />
        <span>첫 행을 헤더로 사용</span>
      </label>
    </div>

    {#if !flow.hasSyncedDeck && !flow.localLoading}
      <AlertBanner tone="warning" title="동기화된 덱이 없습니다">
        덱을 만들고 동기화한 뒤 임포트할 수 있습니다.
      </AlertBanner>
    {/if}
  </section>
{/if}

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

  .settings-section {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .settings-row {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .field,
  .tags-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .field > span,
  .field-head {
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink);
  }

  .field-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: flex-start;
    gap: 6px;
    min-width: 0;
  }

  .version-note {
    font-size: var(--dims-text-xs);
    font-weight: 500;
    color: var(--dims-ink-muted);
    white-space: nowrap;
  }

  .duplicate-hint {
    margin-top: -6px;
  }

  .tags-header-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--dims-space-2);
    align-items: start;
    min-width: 0;
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-field-h);
    font-size: var(--dims-text-sm);
  }

  .header-check {
    padding-top: 18px;
  }

  .check :global(.checkbox) {
    flex: 0 0 auto;
  }

  .tags-field :global(input) {
    min-width: 0;
    max-width: 100%;
  }

  @media (max-width: 767px) {
    .settings-row,
    .tags-header-row {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--dims-space-1);
    }

    .header-check {
      padding-top: 0;
    }
  }

  :global(html[data-device='phone']) .settings-row,
  :global(html[data-device='phone']) .tags-header-row {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-1);
  }

  :global(html[data-device='phone']) .header-check {
    padding-top: 0;
  }
</style>
