<script lang="ts">
  import type { FieldKind } from '../../shared/types.js';
  import type { HtmlToBlocksPreview } from '../../core/notetype/index.js';
  import Checkbox from '../components/Checkbox.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import Select from '../components/Select.svelte';
  import TextField from '../components/TextField.svelte';
  import { versionSaveHeadline, type ExcludedStats, type VersionDiffSummary } from './model.js';

  interface PendingSave {
    definition: unknown;
    versionId: string;
    typeName: string;
    currentVersionNumber: number;
    versionNumber: number;
    summary: VersionDiffSummary;
    stats: ExcludedStats;
    noteCount: number;
  }

  interface PendingBlocksConversion {
    templateId: string;
    templateName: string;
    preview: HtmlToBlocksPreview;
  }

  let {
    addOpen,
    newFieldName = $bindable(''),
    newFieldKind = $bindable<FieldKind>('markdown'),
    newFieldRequired = $bindable(false),
    addError,
    onConfirmAddField,
    onCancelAddField,
    pendingSave,
    busy,
    onConfirmSaveVersion,
    onCancelSaveVersion,
    pendingBlocksConversion,
    typeName,
    onConfirmBlocksConversion,
    onCancelBlocksConversion,
    leaveOpen,
    onConfirmLeave,
    onCancelLeave
  }: {
    addOpen: boolean;
    newFieldName: string;
    newFieldKind: FieldKind;
    newFieldRequired: boolean;
    addError: string;
    onConfirmAddField: () => void;
    onCancelAddField: () => void;
    pendingSave: PendingSave | null;
    busy: boolean;
    onConfirmSaveVersion: () => void | Promise<void>;
    onCancelSaveVersion: () => void;
    pendingBlocksConversion: PendingBlocksConversion | null;
    typeName: string;
    onConfirmBlocksConversion: () => void;
    onCancelBlocksConversion: () => void;
    leaveOpen: boolean;
    onConfirmLeave: () => void;
    onCancelLeave: () => void;
  } = $props();
</script>

<ConfirmDialog
  open={addOpen}
  title="필드 추가"
  confirmLabel="추가"
  onconfirm={onConfirmAddField}
  oncancel={onCancelAddField}
>
  <TextField label="필드 이름" bind:value={newFieldName} error={addError} maxlength={80} />
  <label class="dialog-field">
    <span>형식</span>
    <Select size="standard" bind:value={newFieldKind}>
      <option value="markdown">텍스트</option>
      <option value="image">이미지</option>
      <option value="audio">오디오</option>
    </Select>
  </label>
  <label class="dialog-check">
    <Checkbox size={18} bind:checked={newFieldRequired} />
    <span>필수 필드</span>
  </label>
</ConfirmDialog>

<ConfirmDialog
  open={pendingSave !== null}
  title="새 버전으로 저장할까요?"
  confirmLabel="새 버전 저장"
  confirmIcon="check"
  {busy}
  onconfirm={onConfirmSaveVersion}
  oncancel={onCancelSaveVersion}
>
  {#if pendingSave}
    <p class="save-subject">
      {versionSaveHeadline({
        typeName: pendingSave.typeName,
        currentVersion: pendingSave.currentVersionNumber,
        nextVersion: pendingSave.versionNumber
      })}
    </p>
    <div class="save-stats" role="group" aria-label="버전 적용 요약">
      <div class="save-stat">
        <span class="save-stat-label">기존 노트</span>
        <strong class="save-stat-value">
          {pendingSave.noteCount}개 · v{pendingSave.currentVersionNumber} 유지
        </strong>
      </div>
      <div class="save-stat">
        <span class="save-stat-label">적용 범위</span>
        <strong class="save-stat-value">새로 만드는 노트부터</strong>
      </div>
    </div>
    <div class="save-changes">
      <p class="save-changes-label">바뀐 내용</p>
      {#if pendingSave.summary.changedLines.length === 0}
        <p class="muted small">바뀐 항목이 없습니다.</p>
      {:else}
        <ul>
          {#each pendingSave.summary.changedLines.slice(0, 2) as line (line)}
            <li>{line}</li>
          {/each}
        </ul>
        {#if pendingSave.summary.changedLines.length > 2}
          <p class="muted small">
            외 {pendingSave.summary.changedLines.length - 2}개 변경은 '자세히'에서 확인하세요.
          </p>
        {/if}
      {/if}
    </div>
    <p class="save-keep-note">기존 노트에는 P05에서 노트마다 새 버전을 적용합니다.</p>
    <details class="save-details">
      <summary>자세히</summary>
      <div class="save-details-body">
        <div class="dialog-section">
          <h3>바뀐 필드·템플릿</h3>
          {#if pendingSave.summary.changedLines.length === 0}
            <p class="muted small">바뀐 항목이 없습니다.</p>
          {:else}
            <ul>
              {#each pendingSave.summary.changedLines as line (line)}
                <li>{line}</li>
              {/each}
            </ul>
          {/if}
        </div>
        <div class="dialog-section">
          <h3>기존 노트에 새 버전을 적용하면 제외될 필드와 템플릿</h3>
          {#if pendingSave.stats.fields.length === 0 && pendingSave.stats.templates.length === 0}
            <p class="muted small">제외될 필드나 템플릿이 없습니다.</p>
          {:else}
            <ul>
              {#each pendingSave.stats.fields as stat (stat.item.id)}
                <li>필드 "{stat.item.name}" · 값이 있는 노트 {stat.noteCount}개</li>
              {/each}
              {#each pendingSave.stats.templates as stat (stat.item.id)}
                <li>템플릿 "{stat.item.name}" · 카드가 있는 노트 {stat.noteCount}개</li>
              {/each}
            </ul>
          {/if}
        </div>
        <p class="muted small">
          적용 범위는 새로 만드는 노트부터입니다. 기존 노트의 값과 카드 학습 기록은 그대로
          유지됩니다.
        </p>
      </div>
    </details>
  {/if}
</ConfirmDialog>

<ConfirmDialog
  open={pendingBlocksConversion !== null}
  title="블록 방식으로 전환할까요?"
  chip="HTML/CSS → 블록"
  confirmLabel="블록 방식으로 전환"
  tone="danger"
  onconfirm={onConfirmBlocksConversion}
  oncancel={onCancelBlocksConversion}
>
  {#if pendingBlocksConversion}
    <p class="save-subject">
      {typeName} · {pendingBlocksConversion.templateName}
    </p>
    <div class="save-stats" role="group" aria-label="전환 요약">
      <div class="save-stat">
        <span class="save-stat-label">버릴 HTML</span>
        <strong class="save-stat-value">
          {`앞면 ${pendingBlocksConversion.preview.frontLineCount}줄 · 뒷면 ${pendingBlocksConversion.preview.backLineCount}줄`}
        </strong>
      </div>
      <div class="save-stat">
        <span class="save-stat-label">블록으로 옮길 필드</span>
        <strong class="save-stat-value">
          {`${pendingBlocksConversion.preview.fieldCount}개 · 블록 ${pendingBlocksConversion.preview.blockCount}개`}
        </strong>
      </div>
    </div>
    <p class="dialog-lead">
      삭제 범위: HTML 앞면·뒷면 코드 {pendingBlocksConversion.preview.lineCount}줄을 버리고 참조된
      필드만 본문 블록으로 옮깁니다. 유형 CSS는 유지됩니다.
    </p>
  {/if}
</ConfirmDialog>

<ConfirmDialog
  open={leaveOpen}
  title="저장하지 않은 변경"
  description="저장하지 않은 변경 사항이 있습니다. 나가면 변경 내용이 사라집니다."
  confirmLabel="나가기"
  tone="danger"
  onconfirm={onConfirmLeave}
  oncancel={onCancelLeave}
/>

<style>
  .small {
    font-size: var(--dims-text-sm);
  }

  .dialog-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink);
  }

  .dialog-check {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    font-size: var(--dims-text-sm);
  }

  .dialog-lead {
    font-size: var(--dims-text-sm);
  }

  .dialog-section {
    display: grid;
    gap: 4px;
  }

  .dialog-section h3 {
    font-size: var(--dims-text-sm);
  }

  .dialog-section ul {
    margin: 0;
    padding-left: 18px;
    display: grid;
    gap: 2px;
    font-size: var(--dims-text-sm);
  }

  .save-subject {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
  }

  .save-stats {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-height: 80px;
    padding: 14px 22px;
    border-radius: var(--dims-dialog-section-radius);
    background: var(--dims-canvas);
  }

  .save-stat {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    padding: 0;
  }

  .save-stat + .save-stat {
    padding-left: 22px;
    border-left: 1px solid var(--dims-line);
  }

  .save-stat-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    line-height: 1.45;
  }

  .save-stat-value {
    color: var(--dims-ink);
    font-size: var(--dims-text-lg);
    font-weight: 700;
    line-height: 1.35;
  }

  .save-changes {
    display: grid;
    gap: 0.375rem;
  }

  .save-changes-label {
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .save-changes ul,
  .save-details ul {
    margin: 0;
    padding-left: 1.125rem;
    display: grid;
    gap: 0.1875rem;
    font-size: var(--dims-text-sm);
    line-height: 1.5;
  }

  .save-keep-note {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .save-details {
    font-size: var(--dims-text-sm);
  }

  .save-details summary {
    width: fit-content;
    color: var(--dims-ink-muted);
    font-weight: 600;
    cursor: pointer;
  }

  .save-details-body {
    margin-top: var(--dims-space-2);
    padding-top: var(--dims-space-2);
    border-top: 1px solid var(--dims-line);
    display: grid;
    gap: var(--dims-space-2);
  }

  @media (max-width: 767px) {
    .save-stat-value {
      font-size: var(--dims-text-md);
    }
  }

  :global(html[data-device='phone']) .save-stat-value {
    font-size: var(--dims-text-md);
  }
</style>
