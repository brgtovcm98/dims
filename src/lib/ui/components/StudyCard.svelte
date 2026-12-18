<script lang="ts">
  import type { TypeDiffRun } from '#lib/core/render/typediff.js';
  import CardView from './CardView.svelte';
  import Icon from './Icon.svelte';
  import TypedAnswerBox from './TypedAnswerBox.svelte';
  import { studyState } from '../state/study.svelte.js';
  import { app } from '../state/app.svelte.js';
  import { getRuntime } from '../runtime.js';

  let {
    remainingTotal,
    isType,
    isCloze,
    clozeFrontHtml,
    typedCorrect,
    typedRuns,
    onreveal
  }: {
    remainingTotal: number;
    isType: boolean;
    isCloze: boolean;
    clozeFrontHtml: string;
    typedCorrect: boolean;
    typedRuns: TypeDiffRun[];
    onreveal: () => void;
  } = $props();
</script>

<div class="remaining-row" aria-label="남은 카드">
  <span class="remaining-total">
    <Icon name="layers" size={18} /> 남은 카드 <strong>{remainingTotal}장</strong>
  </span>
  <div class="remaining-counts">
    <span class="rem new">
      <i class="dot" aria-hidden="true"></i>신규 <strong>{studyState.remaining.new}</strong>
    </span>
    <span class="rem learning">
      <i class="dot" aria-hidden="true"></i>학습 중
      <strong>{studyState.remaining.learning}</strong>
    </span>
    <span class="rem review">
      <i class="dot" aria-hidden="true"></i>복습
      <strong>{studyState.remaining.review}</strong>
    </span>
  </div>
</div>

{#if studyState.current}
  <section class="card-column">
    <div
      class="card-area"
      class:revealed={studyState.revealed}
      class:cloze={isCloze}
      role="group"
      aria-label="학습 카드 (탭하면 정답 보기)"
      onpointerup={(event) => {
        const targetElement = event.target as HTMLElement | null;
        if (targetElement?.closest('input, button, a, form')) return;
        if (!studyState.revealed) onreveal();
      }}
    >
      <!-- A shadow root cannot be removed, so re-create the host when the mode changes. -->
      {#key studyState.current.mode}
        {#if !studyState.revealed}
          {#if isType}
            <div class="type-card-face">
              <span class="mode-chip">입력형</span>
              <CardView
                html={studyState.current.frontHtml}
                mode={studyState.current.mode}
                face="front"
                css={studyState.current.css}
                db={getRuntime().db}
                online={app.online}
              />
              <form
                class="typed-form"
                onsubmit={(event) => {
                  event.preventDefault();
                  onreveal();
                }}
                onpointerup={(event) => event.stopPropagation()}
              >
                <input
                  class="typed-input"
                  aria-label="답 입력"
                  bind:value={studyState.typed}
                  autocomplete="off"
                  inputmode="text"
                />
              </form>
              <p class="typed-hint">Enter를 누르면 정답을 확인할 수 있습니다.</p>
            </div>
          {:else if isCloze}
            <div class="cloze-face">
              <span class="mode-chip">빈칸 채우기</span>
              <div class="cloze-sentence">
                <CardView
                  html={clozeFrontHtml}
                  mode={studyState.current.mode}
                  face="front"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
              </div>
            </div>
          {:else}
            <CardView
              html={studyState.current.frontHtml}
              mode={studyState.current.mode}
              face="front"
              css={studyState.current.css}
              db={getRuntime().db}
              online={app.online}
            />
          {/if}
        {:else if isType}
          <div class="type-card-face revealed">
            <span class="mode-chip">입력형</span>
            <CardView
              html={studyState.current.frontHtml}
              mode={studyState.current.mode}
              face="front"
              css={studyState.current.css}
              db={getRuntime().db}
              online={app.online}
            />
            <TypedAnswerBox runs={typedRuns} correct={typedCorrect} />
            <div class="card-divider"></div>
            <span class="answer-label">정답</span>
            <CardView
              html={studyState.current.backHtml}
              mode={studyState.current.mode}
              face="back"
              css={studyState.current.css}
              db={getRuntime().db}
              online={app.online}
            />
          </div>
        {:else if isCloze}
          <div class="cloze-face revealed">
            <span class="mode-chip">빈칸 채우기</span>
            <div class="cloze-sentence">
              <CardView
                html={studyState.current.clozeBackHtml}
                mode={studyState.current.mode}
                face="front"
                css={studyState.current.css}
                db={getRuntime().db}
                online={app.online}
              />
            </div>
            {#if studyState.current.clozeMemoHtml}
              <div class="card-divider"></div>
              <div class="cloze-memo">
                <CardView
                  html={studyState.current.clozeMemoHtml}
                  mode={studyState.current.mode}
                  face="back"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
              </div>
            {/if}
          </div>
        {:else if studyState.current.mode === 'blocks'}
          <div class="builtin-reveal">
            <CardView
              html={studyState.current.frontHtml}
              mode={studyState.current.mode}
              face="front"
              css={studyState.current.css}
              db={getRuntime().db}
              online={app.online}
            />
            <div class="card-divider"></div>
            <CardView
              html={studyState.current.backHtml}
              mode={studyState.current.mode}
              face="back"
              css={studyState.current.css}
              db={getRuntime().db}
              online={app.online}
            />
          </div>
        {:else}
          <CardView
            html={studyState.current.backHtml}
            mode={studyState.current.mode}
            face="back"
            css={studyState.current.css}
            db={getRuntime().db}
            online={app.online}
          />
        {/if}
      {/key}
    </div>
  </section>
{/if}

<style>
  .remaining-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 38px;
    width: 100%;
  }

  .remaining-total {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    white-space: nowrap;
  }

  .remaining-total :global(svg) {
    color: var(--dims-ink-muted);
  }

  .remaining-total strong {
    color: var(--dims-ink);
    font-weight: 700;
  }

  .remaining-counts {
    display: flex;
    align-items: center;
    gap: 1.125rem;
    font-size: var(--dims-text-sm);
    white-space: nowrap;
  }

  .rem {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    color: var(--dims-ink-muted);
  }

  .rem strong {
    font-weight: 700;
  }

  .rem.new strong {
    color: var(--dims-ink);
  }

  .rem.learning strong {
    color: var(--dims-learning);
  }

  .rem.review strong {
    color: var(--dims-review);
  }

  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  .rem.new .dot {
    background: var(--dims-ink);
  }

  .rem.learning .dot {
    background: var(--dims-learning);
  }

  .rem.review .dot {
    background: var(--dims-review);
  }

  .card-column {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    min-width: 0;
  }

  .card-area {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 1rem;
    min-height: 480px;
    padding: 3rem;
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
    cursor: pointer;
  }

  .card-area.revealed {
    cursor: default;
  }

  .card-area.cloze {
    justify-content: flex-start;
    padding-top: 54px;
  }

  .type-card-face,
  .cloze-face,
  .builtin-reveal {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1rem;
    width: 100%;
    min-width: 0;
  }

  .cloze-sentence,
  .cloze-memo {
    width: 100%;
    min-width: 0;
  }

  .cloze-sentence {
    margin-top: 26px;
  }

  .cloze-face.revealed .card-divider {
    margin-top: 22px;
  }

  .cloze-memo {
    margin-top: 18px;
  }

  .builtin-reveal {
    gap: 1.25rem;
  }

  .mode-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.625rem;
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    line-height: 1.35;
  }

  .typed-form {
    width: min(504px, 100%);
  }

  .typed-input {
    width: 100%;
    height: 64px;
    padding: 0 1rem;
    border: 1px solid var(--dims-ink);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    text-align: center;
    font-size: 1.125rem;
    outline: none;
  }

  .typed-input:focus-visible {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .typed-hint {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    text-align: center;
  }

  .card-divider {
    width: 100%;
    height: 1px;
    background: var(--dims-line);
  }

  .answer-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .cloze-face :global(.card-host[data-card-mode='blocks'][data-card-face='front'] p:first-child) {
    max-width: 480px;
    margin: 0 auto;
    font-size: var(--dims-text-28);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.55;
    letter-spacing: -0.02em;
    text-align: center;
  }

  .cloze-face :global(.card-host[data-card-mode='blocks'][data-card-face='front'] .cloze) {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 180px;
    height: 63px;
    max-width: 100%;
    margin: 24px auto 0;
    padding: 0 12px;
    border-radius: var(--dims-radius-card);
    background: var(--dims-active);
    color: var(--dims-ink);
    font-size: var(--dims-text-28);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1;
    letter-spacing: 0.12em;
  }

  .cloze-face.revealed
    .cloze-sentence
    :global(.card-host[data-card-mode='blocks'][data-card-face='front'] .cloze) {
    font-size: var(--dims-text-26);
    letter-spacing: normal;
  }

  .cloze-face.revealed
    .cloze-memo
    :global(.card-host[data-card-mode='blocks'][data-card-face='back']) {
    text-align: center;
  }

  .cloze-face.revealed
    .cloze-memo
    :global(.card-host[data-card-mode='blocks'][data-card-face='back'] p) {
    margin: 0;
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-regular);
    line-height: 1.5;
    color: var(--dims-ink-muted);
  }

  .cloze-face.revealed
    .cloze-memo
    :global(.card-host[data-card-mode='blocks'][data-card-face='back'] p:first-child) {
    margin-bottom: 16px;
    font-size: var(--dims-text-md);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.5;
    color: var(--dims-ink);
  }

  @media (max-width: 767px), (orientation: landscape) and (max-height: 500px) {
    .remaining-row {
      gap: 0.5rem;
      min-height: 32px;
      font-size: var(--dims-text-xs);
    }

    .remaining-total {
      font-size: var(--dims-text-xs);
      gap: 0.375rem;
    }

    .remaining-counts {
      gap: 0.75rem;
      font-size: var(--dims-text-xs);
    }

    .rem {
      gap: 0.25rem;
    }

    .card-column {
      flex: 1;
    }

    .card-area {
      flex: 1;
      min-height: 200px;
      padding: var(--dims-space-3) var(--dims-space-2);
      overflow: auto;
      border-radius: var(--dims-radius-card);
    }

    .card-area.cloze {
      padding-top: var(--dims-space-3);
    }

    .typed-input {
      height: 56px;
    }
  }

  @media (orientation: landscape) and (max-height: 500px) {
    .remaining-row {
      grid-column: 1;
      grid-row: 1;
    }

    .card-column {
      grid-column: 1;
      grid-row: 2;
      flex: none;
      gap: 0;
      min-height: 0;
    }

    .card-area {
      flex: 1;
      min-height: 0;
      padding: var(--dims-space-2);
    }

    .card-area.cloze {
      padding-top: var(--dims-space-2);
    }

    .remaining-row {
      font-size: var(--dims-text-xs);
    }

    .remaining-total,
    .remaining-counts {
      font-size: var(--dims-text-xs);
    }
  }
</style>
