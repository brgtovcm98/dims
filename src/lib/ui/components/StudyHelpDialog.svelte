<script lang="ts">
  import ConfirmDialog from './ConfirmDialog.svelte';

  let {
    open,
    onclose
  }: {
    open: boolean;
    onclose: () => void;
  } = $props();

  const grades = [
    {
      key: 'again',
      title: '1 · 다시 (Again)',
      description: '완전히 잊었거나 오답. 재학습 단계로 돌아갑니다.'
    },
    {
      key: 'hard',
      title: '2 · 어려움 (Hard)',
      description: '정답을 떠올렸지만 매우 헷갈렸거나 시간이 오래 걸렸습니다.'
    },
    {
      key: 'good',
      title: '3 · 좋음 (Good)',
      description: '적당한 노력으로 정확히 기억했습니다. (기본 선택)'
    },
    {
      key: 'easy',
      title: '4 · 쉬움 (Easy)',
      description: '망설임 없이 즉시 떠올렸습니다. 다음 간격이 크게 늘어납니다.'
    }
  ] as const;
</script>

<ConfirmDialog
  {open}
  title="어떻게 평가해야 할까요?"
  chip="단축키 1–4 · FSRS 평가 기준"
  confirmLabel="확인"
  showCancel={false}
  variant="help"
  onconfirm={onclose}
  oncancel={onclose}
>
  <p class="warning">
    기억하지 못했으면 어려움(Hard)이 아니라 반드시 다시(Again)를 선택하세요. Hard를 실패로 쓰면 다음
    간격이 비정상적으로 길어집니다.
  </p>
  <ul class="grades">
    {#each grades as grade (grade.key)}
      <li class="grade grade-{grade.key}">
        <strong>{grade.title}</strong>
        <span>{grade.description}</span>
      </li>
    {/each}
  </ul>
</ConfirmDialog>

<style>
  .warning {
    margin: 0;
    padding: 12px 14px;
    border: 1px solid var(--dims-border-danger);
    border-radius: var(--dims-dialog-section-radius);
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    line-height: 1.45;
  }

  .grades {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .grade {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-dialog-section-radius);
    background: var(--dims-soft);
  }

  .grade strong {
    font-size: var(--dims-text-sm);
    font-weight: 700;
    line-height: 1.45;
  }

  .grade span {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  .grade-again strong {
    color: var(--dims-danger);
  }

  .grade-hard strong {
    color: var(--dims-learning);
  }

  .grade-good strong {
    color: var(--dims-ink);
  }

  .grade-easy strong {
    color: var(--dims-review);
  }

  @media (max-width: 767px) {
    .warning {
      font-size: var(--dims-text-xs);
    }
  }

  :global(html[data-device='phone']) .warning {
    font-size: var(--dims-text-xs);
  }
</style>
