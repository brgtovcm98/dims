<script lang="ts">
  /**
   * P09 HTML/CSS template editor (H P09 "HTML/CSS 방식", D 1·4절, J 8절).
   *
   * Code tabs, field list insertion at the cursor, syntax help, debounced
   * line-numbered error/warning list, starter reset and a CardView-only
   * preview. This component never renders `{@html}` itself.
   */
  import { onDestroy, tick } from 'svelte';
  import Button from '../components/Button.svelte';
  import CardView from '../components/CardView.svelte';
  import Icon from '../components/Icon.svelte';
  import MenuItem from '../components/MenuItem.svelte';
  import MenuPanel from '../components/MenuPanel.svelte';
  import Tabs from '../components/Tabs.svelte';
  import {
    analyzeTemplateCode,
    insertFieldReference,
    insertTextAtSelection,
    lineStartOffset,
    starterTemplate,
    type TemplateCodeIssue,
    type TemplateCodeSection
  } from '../../core/notetype/html-template.js';
  import { renderFaces } from '../../core/render/index.js';
  import type { RenderNoteTypeDefinition } from '../../core/render/types.js';
  import type { FieldKind, NoteTypeField } from '../../shared/types.js';
  import {
    defaultPreviewValues,
    type HtmlCssEditorProps,
    type HtmlCssTab
  } from './html-css-editor.js';

  let {
    fields,
    readonly = false,
    frontHtml = $bindable(''),
    backHtml = $bindable(''),
    css = $bindable(''),
    sortFieldId,
    starter,
    sampleValues,
    deckName = '',
    tags = [],
    db,
    online = true,
    mediaResolver,
    onchange,
    onresetstarter,
    onissuechange
  }: HtmlCssEditorProps = $props();

  const tabs: ReadonlyArray<{ id: HtmlCssTab; label: string }> = [
    { id: 'front', label: '앞면 HTML' },
    { id: 'back', label: '뒷면 HTML' },
    { id: 'css', label: 'CSS' }
  ];
  const kindLabels: Record<FieldKind, string> = {
    markdown: '텍스트',
    image: '이미지',
    audio: '오디오'
  };
  const sectionLabels: Record<TemplateCodeSection, string> = {
    front: '앞면 HTML',
    back: '뒷면 HTML',
    css: 'CSS'
  };

  type PreviewFace = 'front' | 'back';

  let activeTab = $state<HtmlCssTab>('front');
  let mobileView = $state<'edit' | 'preview'>('edit');
  let previewOverride = $state<PreviewFace | null>(null);
  let helpOpen = $state(false);
  let issues = $state<TemplateCodeIssue[]>([]);
  let gutterScrollTop = $state(0);
  let escapedTab = $state(false);
  let frontTextarea = $state<HTMLTextAreaElement>();
  let backTextarea = $state<HTMLTextAreaElement>();
  let cssTextarea = $state<HTMLTextAreaElement>();

  let analysisTimer: ReturnType<typeof setTimeout> | undefined;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let gutterTimer: ReturnType<typeof setTimeout> | undefined;
  let analyzedOnce = false;
  let previewInitialized = false;
  let lineNumbersInitialized = false;

  const activeCode = $derived(
    activeTab === 'front' ? frontHtml : activeTab === 'back' ? backHtml : css
  );
  const activeLineNumbers = $derived.by(() => {
    const lines = activeCode.length === 0 ? 1 : activeCode.split(/\r\n|\r|\n/).length;
    return Array.from({ length: lines }, (_, index) => index + 1);
  });
  let displayedLineNumbers = $state<number[]>([1]);
  const errorCount = $derived(issues.filter((issue) => issue.severity === 'error').length);
  const warningCount = $derived(issues.filter((issue) => issue.severity === 'warning').length);
  const previewFace = $derived<PreviewFace>(
    previewOverride ?? (activeTab === 'front' ? 'front' : 'back')
  );
  const previewValues = $derived<Record<string, string>>({
    ...defaultPreviewValues(fields),
    ...sampleValues
  });

  function buildPreview(
    previewFields: readonly NoteTypeField[],
    values: Record<string, string>,
    front: string,
    back: string,
    cssCode: string,
    previewDeckName: string,
    previewTags: readonly string[]
  ): ReturnType<typeof renderFaces> {
    const definition: RenderNoteTypeDefinition = {
      fields: [...previewFields],
      templates: [
        {
          id: 'preview',
          name: '미리보기',
          mode: 'html',
          front_html: front,
          back_html: back
        }
      ],
      css: cssCode
    };
    return renderFaces({
      noteType: 'custom-preview',
      templateId: 'preview',
      fields: values,
      definition,
      deckName: previewDeckName,
      tags: previewTags
    });
  }

  let previewFaces = $state<ReturnType<typeof renderFaces>>({
    mode: 'html',
    front: '',
    back: '',
    warnings: []
  });

  $effect(() => {
    const input = { fields, frontHtml, backHtml, css };
    if (!analyzedOnce) {
      analyzedOnce = true;
      runAnalysis(input);
      return;
    }
    if (analysisTimer !== undefined) clearTimeout(analysisTimer);
    analysisTimer = setTimeout(() => {
      analysisTimer = undefined;
      runAnalysis(input);
    }, 150);
    return () => {
      if (analysisTimer !== undefined) {
        clearTimeout(analysisTimer);
        analysisTimer = undefined;
      }
    };
  });

  $effect(() => {
    // Debounce preview rendering so typing at the 32KB limit does not run
    // CardView sanitize/Shadow DOM work on every keystroke.
    const previewFields = fields;
    const values = previewValues;
    const front = frontHtml;
    const back = backHtml;
    const cssCode = css;
    const previewDeckName = deckName;
    const previewTags = tags;
    if (!previewInitialized) {
      previewInitialized = true;
      previewFaces = buildPreview(
        previewFields,
        values,
        front,
        back,
        cssCode,
        previewDeckName,
        previewTags
      );
      return;
    }
    if (previewTimer !== undefined) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewTimer = undefined;
      previewFaces = buildPreview(
        previewFields,
        values,
        front,
        back,
        cssCode,
        previewDeckName,
        previewTags
      );
    }, 150);
    return () => {
      if (previewTimer !== undefined) {
        clearTimeout(previewTimer);
        previewTimer = undefined;
      }
    };
  });

  $effect(() => {
    // Keep the line-number calculation intact but only refresh its rendered
    // numbers after typing pauses (H P09, J 8절 32KB inputs).
    const _code = activeCode;
    if (!lineNumbersInitialized) {
      lineNumbersInitialized = true;
      displayedLineNumbers = activeLineNumbers;
      return;
    }
    if (gutterTimer !== undefined) clearTimeout(gutterTimer);
    gutterTimer = setTimeout(() => {
      gutterTimer = undefined;
      displayedLineNumbers = activeLineNumbers;
    }, 150);
    return () => {
      if (gutterTimer !== undefined) {
        clearTimeout(gutterTimer);
        gutterTimer = undefined;
      }
    };
  });

  onDestroy(() => {
    if (analysisTimer !== undefined) clearTimeout(analysisTimer);
    if (previewTimer !== undefined) clearTimeout(previewTimer);
    if (gutterTimer !== undefined) clearTimeout(gutterTimer);
  });

  function runAnalysis(input: {
    fields: readonly NoteTypeField[];
    frontHtml: string;
    backHtml: string;
    css: string;
  }): void {
    const analysis = analyzeTemplateCode(input);
    issues = analysis.issues;
    onissuechange?.(analysis.issues);
  }

  function emitChange(): void {
    onchange?.({ frontHtml, backHtml, css });
  }

  function setCode(tab: HtmlCssTab, value: string): void {
    if (readonly) return;
    if (tab === 'front') frontHtml = value;
    else if (tab === 'back') backHtml = value;
    else css = value;
    emitChange();
  }

  function activeValue(tab: HtmlCssTab): string {
    return tab === 'front' ? frontHtml : tab === 'back' ? backHtml : css;
  }

  function textareaFor(tab: HtmlCssTab): HTMLTextAreaElement | undefined {
    return tab === 'front' ? frontTextarea : tab === 'back' ? backTextarea : cssTextarea;
  }

  function selectTab(tab: HtmlCssTab): void {
    activeTab = tab;
    previewOverride = null;
    gutterScrollTop = 0;
    escapedTab = false;
    if (lineNumbersInitialized) displayedLineNumbers = activeLineNumbers;
  }

  function closeCodeMenu(event: Event): void {
    (event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');
  }

  function onCodeInput(tab: HtmlCssTab, event: Event): void {
    if (readonly) return;
    setCode(tab, (event.currentTarget as HTMLTextAreaElement).value);
  }

  function onCodeScroll(event: Event): void {
    gutterScrollTop = (event.currentTarget as HTMLTextAreaElement).scrollTop;
  }

  function insertField(field: NoteTypeField): void {
    if (readonly || activeTab === 'css') return;
    const tab = activeTab;
    const current = activeValue(tab);
    const textarea = textareaFor(tab);
    const start = textarea?.selectionStart ?? current.length;
    const end = textarea?.selectionEnd ?? current.length;
    const result = insertFieldReference(current, start, end, field);
    setCode(tab, result.value);
    void tick().then(() => {
      const element = textareaFor(tab);
      element?.focus();
      element?.setSelectionRange(result.selectionStart, result.selectionEnd);
    });
  }

  function onCodeKeydown(tab: HtmlCssTab, event: KeyboardEvent): void {
    if (readonly) return;
    if (event.key === 'Escape') {
      escapedTab = true;
      return;
    }
    if (event.key !== 'Tab') {
      escapedTab = false;
      return;
    }
    if (event.shiftKey) return;
    if (escapedTab) {
      escapedTab = false;
      return;
    }
    event.preventDefault();
    const textarea = event.currentTarget as HTMLTextAreaElement;
    const current = activeValue(tab);
    const start = textarea.selectionStart ?? current.length;
    const end = textarea.selectionEnd ?? current.length;
    const result = insertTextAtSelection(current, start, end, '  ');
    setCode(tab, result.value);
    void tick().then(() => {
      const element = textareaFor(tab);
      element?.focus();
      element?.setSelectionRange(result.selectionStart, result.selectionEnd);
    });
  }

  function resetToStarter(): void {
    if (readonly) return;
    if (onresetstarter) {
      onresetstarter();
      return;
    }
    const code = starter ?? starterTemplate({ fields, sortFieldId });
    frontHtml = code.frontHtml;
    backHtml = code.backHtml;
    const nextCss: string | undefined = starter ? starter.css : code.css;
    if (nextCss !== undefined) css = nextCss;
    emitChange();
  }

  function jumpToIssue(issue: TemplateCodeIssue): void {
    const tab = issue.section;
    selectTab(tab);
    const current = activeValue(tab);
    const offset = lineStartOffset(current, issue.line);
    void tick().then(() => {
      const element = textareaFor(tab);
      element?.focus();
      element?.setSelectionRange(offset, offset);
    });
  }
</script>

<div class="html-css-editor">
  <div class="view-toggle" role="group" aria-label="편집/미리보기 전환">
    <button
      type="button"
      class:active={mobileView === 'edit'}
      aria-pressed={mobileView === 'edit'}
      onclick={() => (mobileView = 'edit')}
    >
      편집
    </button>
    <button
      type="button"
      class:active={mobileView === 'preview'}
      aria-pressed={mobileView === 'preview'}
      onclick={() => (mobileView = 'preview')}
    >
      미리보기
    </button>
  </div>

  <div class="workspace">
    <aside
      class="palette-pane"
      class:mobile-hidden={mobileView === 'preview'}
      aria-label="필드 삽입"
    >
      <div class="palette-head">
        <h4>필드 · 눌러서 삽입</h4>
        <p class="small muted">
          {#if activeTab === 'css'}
            CSS 탭에서는 필드를 삽입할 수 없습니다.
          {:else}
            필드를 누르면 커서 위치에 {'{{필드}}'}를 삽입합니다.
          {/if}
        </p>
      </div>
      <section class="fields" aria-label="필드 목록">
        <div class="field-list">
          {#each fields as field (field.id)}
            <button
              type="button"
              class="field-button"
              title={activeTab === 'css'
                ? 'HTML 탭에서만 삽입할 수 있습니다'
                : `{{${field.name.trim()}}} 삽입`}
              disabled={readonly || activeTab === 'css'}
              onclick={() => insertField(field)}
            >
              <span class="field-button-name">{field.name}</span>
              <span class="field-kind">{kindLabels[field.kind]}</span>
            </button>
          {/each}
        </div>
      </section>

      <details class="syntax-help">
        <summary>문법 도움말</summary>
        <ul>
          <li><code>{'{{필드}}'}</code> 필드 값</li>
          <li><code>{'{{#필드}}…{{/필드}}'}</code> 값이 있을 때만 표시</li>
          <li><code>{'{{^필드}}…{{/필드}}'}</code> 값이 없을 때만 표시</li>
          <li><code>{'{{@앞면}}'}</code> 뒷면 전용, 이 카드의 앞면 전체</li>
          <li><code>{'{{@덱}}'}</code> · <code>{'{{@태그}}'}</code> 덱 이름·태그</li>
        </ul>
        <p class="small muted">
          HTML과 CSS는 표시할 때 정제되며 스크립트는 어떤 경로로도 실행되지 않습니다.
        </p>
      </details>
    </aside>

    <section
      class="editor-pane"
      class:mobile-hidden={mobileView === 'preview'}
      aria-label="코드 편집"
    >
      <div class="editor-shell">
        <div class="editor-tabbar">
          <Tabs
            size="code"
            ariaLabel="템플릿 코드 종류"
            items={tabs.map((tab) => ({
              id: tab.id,
              label: tab.label,
              idAttr: `html-css-tab-${tab.id}`,
              controls: `html-css-panel-${tab.id}`
            }))}
            value={activeTab}
            onchange={(id) => selectTab(id as HtmlCssTab)}
          />
          <div class="tabbar-actions">
            <Button variant="ghost" disabled={readonly} onclick={resetToStarter}>
              시작 코드로 되돌리기
            </Button>
            <details class="code-menu">
              <summary aria-label="코드 메뉴">
                <Icon name="more" size={18} />
              </summary>
              <div class="menu-pop code-pop">
                <MenuPanel role="menu">
                  <MenuItem
                    role="menuitem"
                    disabled={readonly}
                    onclick={(event) => {
                      closeCodeMenu(event);
                      resetToStarter();
                    }}
                  >
                    <Icon name="undo" size={16} /> 시작 코드로 되돌리기
                  </MenuItem>
                  <MenuItem
                    role="menuitem"
                    onclick={(event) => {
                      closeCodeMenu(event);
                      helpOpen = !helpOpen;
                    }}
                  >
                    <Icon name="help" size={16} /> 문법 도움말
                  </MenuItem>
                </MenuPanel>
              </div>
            </details>
          </div>
        </div>

        {#if helpOpen}
          <div class="code-help-popover" role="note" aria-label="문법 도움말">
            <ul>
              <li><code>{'{{필드}}'}</code> 필드 값</li>
              <li><code>{'{{#필드}}…{{/필드}}'}</code> 값이 있을 때만 표시</li>
              <li><code>{'{{^필드}}…{{/필드}}'}</code> 값이 없을 때만 표시</li>
              <li><code>{'{{@앞면}}'}</code> 뒷면 전용, 이 카드의 앞면 전체</li>
              <li><code>{'{{@덱}}'}</code> · <code>{'{{@태그}}'}</code> 덱 이름·태그</li>
            </ul>
          </div>
        {/if}

        <div class="code-area-wrap">
          {#each tabs as tab (tab.id)}
            <div
              id={`html-css-panel-${tab.id}`}
              role="tabpanel"
              aria-labelledby={`html-css-tab-${tab.id}`}
              hidden={activeTab !== tab.id}
              class="code-shell"
            >
              {#if activeTab === tab.id}
                <div
                  class="gutter"
                  aria-hidden="true"
                  style={`transform: translateY(${-gutterScrollTop}px)`}
                >
                  {#each displayedLineNumbers as line (line)}<span>{line}</span>{/each}
                </div>
                {#if activeTab === 'front'}
                  <textarea
                    bind:this={frontTextarea}
                    class="code-area"
                    aria-label="앞면 HTML"
                    aria-readonly={readonly ? 'true' : undefined}
                    {readonly}
                    wrap="off"
                    spellcheck="false"
                    autocomplete="off"
                    autocapitalize="off"
                    value={frontHtml}
                    oninput={(event) => onCodeInput('front', event)}
                    onkeydown={(event) => onCodeKeydown('front', event)}
                    onscroll={onCodeScroll}
                    onblur={() => (escapedTab = false)}></textarea>
                {:else if activeTab === 'back'}
                  <textarea
                    bind:this={backTextarea}
                    class="code-area"
                    aria-label="뒷면 HTML"
                    aria-readonly={readonly ? 'true' : undefined}
                    {readonly}
                    wrap="off"
                    spellcheck="false"
                    autocomplete="off"
                    autocapitalize="off"
                    value={backHtml}
                    oninput={(event) => onCodeInput('back', event)}
                    onkeydown={(event) => onCodeKeydown('back', event)}
                    onscroll={onCodeScroll}
                    onblur={() => (escapedTab = false)}></textarea>
                {:else}
                  <textarea
                    bind:this={cssTextarea}
                    class="code-area"
                    aria-label="유형 CSS"
                    aria-readonly={readonly ? 'true' : undefined}
                    {readonly}
                    wrap="off"
                    spellcheck="false"
                    autocomplete="off"
                    autocapitalize="off"
                    value={css}
                    oninput={(event) => onCodeInput('css', event)}
                    onkeydown={(event) => onCodeKeydown('css', event)}
                    onscroll={onCodeScroll}
                    onblur={() => (escapedTab = false)}></textarea>
                {/if}
              {/if}
            </div>
          {/each}
          <span class="code-fade" aria-hidden="true"></span>
        </div>

        <section class="issues" aria-live="polite" aria-label="오류와 경고">
          <div class="issues-head">
            <h4>문제</h4>
            <span class="issues-summary">오류 {errorCount} · 경고 {warningCount}</span>
          </div>
          {#if issues.length === 0}
            <p class="small muted">오류나 경고가 없습니다.</p>
          {:else}
            <ul>
              {#each issues as issue, index (`${issue.section}-${issue.code}-${issue.line}-${index}`)}
                <li class={issue.severity}>
                  <button type="button" class="issue-button" onclick={() => jumpToIssue(issue)}>
                    <span class="issue-location">
                      {`${sectionLabels[issue.section]} ${issue.line}행 · ${
                        issue.severity === 'error' ? '오류' : '경고'
                      }`}
                    </span>
                    <span class="issue-message">{issue.message}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      </div>
    </section>

    <section class="preview-pane" class:mobile-hidden={mobileView === 'edit'} aria-label="미리보기">
      <div class="preview-head">
        <div class="preview-title">
          <Icon name="eye" size={18} />
          <h4>카드 미리보기</h4>
        </div>
        <span class="preview-face">{previewFace === 'front' ? '앞면' : '뒷면'}</span>
      </div>
      <button
        type="button"
        class="face-switch"
        onclick={() => (previewOverride = previewFace === 'front' ? 'back' : 'front')}
      >
        {`${previewFace === 'front' ? '앞면' : '뒷면'} · 눌러서 ${
          previewFace === 'front' ? '뒷면' : '앞면'
        } 보기`}
      </button>
      <div class="preview-stage">
        <CardView
          html={previewFace === 'front' ? previewFaces.front : previewFaces.back}
          mode="html"
          face={previewFace}
          {css}
          {db}
          {online}
          {mediaResolver}
        />
      </div>
      <p class="muted small preview-note">
        카드 CSS는 카드 안에만 적용됩니다. 코드를 고치면 미리보기가 바로 바뀝니다.
      </p>
    </section>
  </div>
  <p class="version-notice">
    CSS는 이 유형의 모든 HTML 템플릿에 적용됩니다. 스크립트는 실행하지 않습니다.
  </p>
</div>

<style>
  .html-css-editor {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .view-toggle {
    display: none;
    gap: 4px;
    padding: 4px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .view-toggle button {
    flex: 1;
    min-height: var(--dims-field-compact-h);
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .view-toggle button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: var(--dims-shadow-control);
  }

  .workspace {
    display: grid;
    grid-template-columns:
      minmax(150px, 0.214fr)
      minmax(0, 0.469fr)
      minmax(210px, 0.317fr);
    gap: 20px;
    align-items: start;
    min-width: 0;
  }

  .palette-pane,
  .editor-pane,
  .preview-pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .palette-pane,
  .preview-pane {
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    padding: 16px;
    gap: var(--dims-space-1);
  }

  .palette-pane {
    min-height: 573px;
  }

  .preview-pane {
    height: 573px;
    min-height: 573px;
    background: var(--dims-soft);
    border-radius: var(--dims-radius-lg);
    padding: 18px;
  }

  .palette-head h4,
  .palette-head p {
    margin: 0;
  }

  .palette-head h4 {
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: 700;
    line-height: 1.45;
  }

  .palette-head {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .editor-pane {
    gap: var(--dims-space-2);
  }

  .editor-shell {
    position: relative;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    height: 573px;
    min-height: 0;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    overflow: hidden;
  }

  .editor-tabbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-height: 36px;
    min-width: 0;
    padding: 0 12px 0 6px;
    border-bottom: 1px solid var(--dims-line);
  }

  .editor-tabbar :global(.tabs) {
    flex: 1;
    min-width: 0;
    border-bottom: 0;
  }

  .tabbar-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
  }

  .tabbar-actions :global(.btn) {
    min-height: 28px;
    padding: 0 8px;
    font-size: var(--dims-text-xs);
    font-weight: var(--dims-font-weight-medium);
    color: var(--dims-ink-muted);
  }

  .code-menu {
    position: relative;
    display: none;
  }

  .code-menu > summary {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    list-style: none;
    border-radius: var(--dims-radius-sm);
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .code-menu > summary::-webkit-details-marker {
    display: none;
  }

  .code-menu > summary:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .menu-pop {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 20;
    min-width: 194px;
  }

  .code-help-popover {
    position: absolute;
    top: 42px;
    right: 12px;
    left: 12px;
    z-index: 15;
    padding: 10px 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    box-shadow: var(--dims-shadow-popover);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  .code-help-popover ul {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding-left: 16px;
  }

  .code-help-popover code {
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
  }

  .code-area-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 334px;
    min-width: 0;
  }

  .code-shell {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;
    background: var(--dims-paper);
    overflow: hidden;
  }

  .code-shell[hidden] {
    display: none;
  }

  .code-shell:focus-within {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: calc(var(--dims-focus-offset) * -1);
  }

  .gutter {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 1;
    width: 44px;
    padding: 12px var(--dims-space-1) 12px 0;
    background: var(--dims-soft);
    border-right: 1px solid var(--dims-line);
    color: var(--dims-ink-muted);
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-sm);
    line-height: 21px;
    text-align: right;
    user-select: none;
    pointer-events: none;
    will-change: transform;
  }

  .gutter span {
    display: block;
    height: 21px;
  }

  .code-area {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 0;
    margin: 0;
    padding: 12px 12px 12px 52px;
    border: 0;
    outline: none;
    resize: none;
    background: transparent;
    color: var(--dims-ink);
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-sm);
    line-height: 21px;
    tab-size: 2;
    white-space: pre;
    overflow: auto;
  }

  .code-fade {
    display: none;
  }

  .issues h4,
  .preview-pane h4 {
    margin: 0;
  }

  .field-list {
    display: flex;
    flex-direction: column;
    flex-wrap: nowrap;
    gap: 4px;
    margin-top: 2px;
  }

  .field-button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    min-height: 38px;
    padding: 0 10px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    text-align: left;
  }

  .field-button-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .field-button:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .field-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .field-kind {
    flex: 0 0 auto;
    color: var(--dims-ink-muted);
    font-size: 10px;
    font-weight: 500;
  }

  .syntax-help {
    margin-top: auto;
    padding: var(--dims-space-1) 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    font-size: var(--dims-text-sm);
  }

  .syntax-help summary {
    cursor: pointer;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 700;
  }

  .syntax-help ul {
    margin: var(--dims-space-1) 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .syntax-help code {
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    background: var(--dims-paper);
    padding: 1px 4px;
    border-radius: 4px;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .syntax-help p,
  .issues p,
  .palette-head p {
    margin: 0;
  }

  .issues {
    padding: 12px 16px;
    border-top: 1px solid var(--dims-line);
    background: var(--dims-paper);
    max-height: 190px;
    overflow: auto;
  }

  .issues-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--dims-space-1);
    margin-bottom: 4px;
  }

  .issues h4 {
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 700;
  }

  .issues-summary {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .issues ul {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 128px;
    overflow: auto;
  }

  .issue-button {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    text-align: left;
    font-size: var(--dims-text-sm);
  }

  .issues li.error .issue-button {
    background: var(--dims-surface-alert);
  }

  .issues li.warning .issue-button {
    background: var(--dims-surface-warning);
  }

  .issue-location {
    font-size: var(--dims-text-xs);
    font-weight: 700;
  }

  .issues li.error .issue-location {
    color: var(--dims-danger);
  }

  .issues li.warning .issue-location {
    color: var(--dims-learning);
  }

  .issue-message {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    overflow-wrap: anywhere;
  }

  .preview-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .preview-title {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--dims-ink);
  }

  .preview-title h4 {
    font-size: var(--dims-text-md);
    font-weight: 700;
    line-height: 1.45;
  }

  .preview-face {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  .face-switch {
    display: none;
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-xs);
    text-align: left;
    cursor: pointer;
  }

  .preview-stage {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    min-width: 0;
    overflow: auto;
  }

  .preview-note {
    margin: 0;
    text-align: center;
  }

  .version-notice {
    display: none;
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  @media (max-width: 1023px) {
    .workspace {
      grid-template-columns: minmax(150px, 0.85fr) minmax(0, 1.6fr);
    }

    .palette-pane,
    .preview-pane {
      height: auto;
      min-height: 0;
    }

    .preview-pane {
      grid-column: 1 / -1;
    }
  }

  @media (max-width: 767px) {
    .view-toggle {
      display: flex;
    }

    .workspace {
      grid-template-columns: minmax(0, 1fr);
    }

    .palette-pane {
      order: 2;
    }

    .editor-pane {
      order: 1;
    }

    .preview-pane {
      order: 1;
      grid-column: auto;
      padding: var(--dims-space-2);
    }

    .mobile-hidden {
      display: none;
    }

    .editor-shell {
      height: 411px;
    }

    .editor-tabbar {
      padding: 0 6px 0 4px;
    }

    .tabbar-actions :global(.btn) {
      display: none;
    }

    .code-menu {
      display: block;
    }

    .palette-pane {
      padding: 12px;
    }

    .palette-head h4 {
      font-size: var(--dims-text-sm);
    }

    .field-list {
      flex-direction: row;
      overflow-x: auto;
      padding-bottom: 2px;
    }

    .field-button {
      flex: 0 0 auto;
      width: auto;
      min-height: 32px;
      padding: 0 10px;
      white-space: nowrap;
    }

    .syntax-help {
      margin-top: 0;
    }

    .code-area-wrap {
      min-height: 0;
    }

    .gutter {
      width: 36px;
      padding: 12px 6px 12px 0;
      font-size: var(--dims-text-xs);
    }

    .code-area {
      padding: 12px 12px 12px 38px;
      font-size: var(--dims-text-xs);
    }

    .code-fade {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      z-index: 2;
      display: block;
      width: 24px;
      background: linear-gradient(90deg, transparent, var(--dims-paper));
      pointer-events: none;
    }

    .issues {
      padding: 10px 12px;
    }

    .preview-pane {
      height: auto;
      min-height: 0;
    }

    .face-switch {
      display: block;
    }

    .preview-stage {
      min-height: 221px;
    }

    .version-notice {
      display: block;
    }
  }

  :global(html[data-device='phone']) .view-toggle {
    display: flex;
  }

  :global(html[data-device='phone']) .workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  :global(html[data-device='phone']) .palette-pane {
    order: 2;
  }

  :global(html[data-device='phone']) .editor-pane {
    order: 1;
  }

  :global(html[data-device='phone']) .preview-pane {
    order: 1;
    grid-column: auto;
    padding: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .mobile-hidden {
    display: none;
  }

  :global(html[data-device='phone']) .editor-shell {
    height: 411px;
  }

  :global(html[data-device='phone']) .editor-tabbar {
    padding: 0 6px 0 4px;
  }

  :global(html[data-device='phone']) .tabbar-actions :global(.btn) {
    display: none;
  }

  :global(html[data-device='phone']) .code-menu {
    display: block;
  }

  :global(html[data-device='phone']) .palette-pane {
    padding: 12px;
  }

  :global(html[data-device='phone']) .palette-head h4 {
    font-size: var(--dims-text-sm);
  }

  :global(html[data-device='phone']) .field-list {
    flex-direction: row;
    overflow-x: auto;
    padding-bottom: 2px;
  }

  :global(html[data-device='phone']) .field-button {
    flex: 0 0 auto;
    width: auto;
    min-height: 32px;
    padding: 0 10px;
    white-space: nowrap;
  }

  :global(html[data-device='phone']) .syntax-help {
    margin-top: 0;
  }

  :global(html[data-device='phone']) .code-area-wrap {
    min-height: 0;
  }

  :global(html[data-device='phone']) .gutter {
    width: 36px;
    padding: 12px 6px 12px 0;
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .code-area {
    padding: 12px 12px 12px 38px;
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .code-fade {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 2;
    display: block;
    width: 24px;
    background: linear-gradient(90deg, transparent, var(--dims-paper));
    pointer-events: none;
  }

  :global(html[data-device='phone']) .issues {
    padding: 10px 12px;
  }

  :global(html[data-device='phone']) .preview-pane {
    height: auto;
    min-height: 0;
  }

  :global(html[data-device='phone']) .face-switch {
    display: block;
  }

  :global(html[data-device='phone']) .preview-stage {
    min-height: 221px;
  }

  :global(html[data-device='phone']) .version-notice {
    display: block;
  }
</style>
