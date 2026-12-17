<script lang="ts">
  import type { VersionApplyPlan } from '../../core/notetype/index.js';
  import type { NoteTypeDefinition } from '../../shared/types.js';
  import AlertBanner from '../components/AlertBanner.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import NoteDeleteDialog from '../components/NoteDeleteDialog.svelte';
  import type { NoteDeleteInfo } from './note-delete.js';
  import { buildApplyChangeLine, buildApplySummary } from './note-editor-version.js';

  let {
    confirmOpen,
    deleteInfo,
    onConfirmDelete,
    onCancelDelete,
    leaveOpen,
    onConfirmLeave,
    onCancelLeave,
    applyOpen,
    applyPlan,
    definition,
    applyTargetDefinition,
    applyFromDefinition,
    applyingVersion,
    saving,
    error,
    onConfirmApply,
    onCancelApply
  }: {
    confirmOpen: boolean;
    deleteInfo: NoteDeleteInfo | null;
    onConfirmDelete: () => void;
    onCancelDelete: () => void;
    leaveOpen: boolean;
    onConfirmLeave: () => void;
    onCancelLeave: () => void;
    applyOpen: boolean;
    applyPlan: VersionApplyPlan | null;
    definition: NoteTypeDefinition | null;
    applyTargetDefinition: NoteTypeDefinition | null;
    applyFromDefinition: NoteTypeDefinition | null;
    applyingVersion: boolean;
    saving: boolean;
    error: string;
    onConfirmApply: () => void;
    onCancelApply: () => void;
  } = $props();

  let applySummary = $derived(buildApplySummary(applyPlan));
  let applyChangeLine = $derived(
    buildApplyChangeLine(applyPlan, applyFromDefinition, applyTargetDefinition ?? definition)
  );
</script>

<NoteDeleteDialog
  open={confirmOpen}
  info={deleteInfo}
  onconfirm={onConfirmDelete}
  oncancel={onCancelDelete}
/>

<ConfirmDialog
  open={leaveOpen}
  title="저장하지 않은 변경"
  description="저장하지 않은 변경 사항이 있습니다. 나가면 변경 내용이 사라집니다."
  confirmLabel="나가기"
  cancelLabel="취소"
  onconfirm={onConfirmLeave}
  oncancel={onCancelLeave}
/>

<ConfirmDialog
  open={applyOpen}
  title="새 버전을 적용할까요?"
  confirmLabel={applyPlan && applyPlan.missingRequired.length > 0
    ? '새 버전으로 편집'
    : '버전 적용'}
  busy={applyingVersion || saving}
  onconfirm={onConfirmApply}
  oncancel={onCancelApply}
>
  {#if applyPlan && definition}
    <p class="apply-lead">이 노트에만 적용됩니다. 다른 노트는 변경되지 않습니다.</p>
    <div class="apply-summary" role="group" aria-label="카드 변경 요약">
      {#each applySummary as item (item.key)}
        <div class="apply-stat" data-key={item.key}>
          <span class="apply-stat-label">{item.label}</span>
          <strong class="apply-stat-value">{item.count}장</strong>
        </div>
      {/each}
    </div>
    {#if applyChangeLine}
      <p class="apply-change">{applyChangeLine}</p>
    {/if}
    <p class="apply-keep-note">기존 필드 값과 카드의 학습 기록이 유지됩니다.</p>
    {#if applyPlan.missingRequired.length > 0}
      <AlertBanner tone="warning">
        미입력 필수 필드:
        {applyPlan.missingRequired
          .map(
            (fieldId) =>
              (applyTargetDefinition?.fields ?? definition?.fields ?? []).find(
                (field) => field.id === fieldId
              )?.name ?? fieldId
          )
          .join(', ')}. 새 버전 필드로 편집한 뒤 저장하세요.
      </AlertBanner>
    {/if}
    {#if error}
      <AlertBanner tone="alert">{error}</AlertBanner>
    {/if}
    <details class="apply-details">
      <summary>자세히</summary>
      <div class="apply-details-body">
        <div class="apply-section">
          <h3>값 이전</h3>
          {#if Object.values(applyPlan.fields).some((value) => value.trim().length > 0)}
            <ul>
              {#each applyTargetDefinition?.fields ?? definition.fields as field (field.id)}
                {#if (applyPlan.fields[field.id] ?? '').trim().length > 0}
                  <li>
                    <strong>{field.name}</strong>:
                    {(applyPlan.fields[field.id] ?? '').length > 80
                      ? `${(applyPlan.fields[field.id] ?? '').slice(0, 80)}…`
                      : applyPlan.fields[field.id]}
                  </li>
                {/if}
              {/each}
            </ul>
          {:else}
            <p class="muted">유지할 필드 값이 없습니다.</p>
          {/if}
        </div>
        {#if applyPlan.droppedFields.length > 0}
          <div class="apply-section">
            <h3>제외될 필드 값</h3>
            <ul>
              {#each applyPlan.droppedFields as dropped (dropped.fieldId)}
                <li>
                  <strong>{dropped.name}</strong>:
                  {dropped.value.trim().length === 0 ? '(빈 값)' : dropped.value}
                </li>
              {/each}
            </ul>
          </div>
        {/if}
        <div class="apply-section">
          <h3>카드</h3>
          <p>
            생성 {applyPlan.cards.create.length}장 · 유지 {applyPlan.cards.keep.length}장 · 제외
            {applyPlan.cards.drop.length}장
            {#if applyPlan.cards.revive.length > 0}
              · 되살림 {applyPlan.cards.revive.length}장
            {/if}
          </p>
          <p class="muted small">같은 템플릿 ID의 카드는 ID·복습 기록·학습 상태를 유지합니다.</p>
        </div>
      </div>
    </details>
  {/if}
</ConfirmDialog>

<style>
  .apply-lead,
  .apply-change,
  .apply-keep-note {
    margin: 0;
    font-size: var(--dims-text-sm);
  }

  .apply-change {
    color: var(--dims-ink);
    font-weight: 600;
  }

  .apply-keep-note {
    color: var(--dims-ink-muted);
  }

  .apply-summary {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--dims-space-1);
    padding: 14px 20px;
    background: var(--dims-canvas);
    border-radius: var(--dims-dialog-section-radius);
  }

  .apply-stat {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .apply-stat-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    line-height: 1.45;
  }

  .apply-stat-value {
    font-size: var(--dims-text-lg);
    line-height: 1.35;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .apply-details {
    border-top: 1px solid var(--dims-line);
    padding-top: 10px;
    font-size: var(--dims-text-sm);
  }

  .apply-details summary {
    cursor: pointer;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .apply-details-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 10px;
  }

  .apply-section {
    display: grid;
    gap: 4px;
  }

  .apply-section h3 {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .apply-section ul {
    margin: 0;
    padding-left: 18px;
    display: grid;
    gap: 2px;
    font-size: var(--dims-text-xs);
  }

  .apply-section p {
    margin: 0;
    font-size: var(--dims-text-xs);
  }

  .apply-section .small {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  @media (max-width: 767px) {
    .apply-summary {
      padding: 12px 14px;
    }

    .apply-stat-value {
      font-size: var(--dims-text-md);
    }
  }

  :global(html[data-device='phone']) .apply-summary {
    padding: 12px 14px;
  }

  :global(html[data-device='phone']) .apply-stat-value {
    font-size: var(--dims-text-md);
  }
</style>
