// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import type { NoteTypeField } from '../../shared/types.js';
import HtmlCssEditor from './HtmlCssEditor.svelte';

const fields: NoteTypeField[] = [
  { id: 'f1', name: '단어', kind: 'markdown', required: true },
  { id: 'f2', name: '뜻', kind: 'markdown', required: true },
  { id: 'f3', name: '메모', kind: 'markdown', required: false }
];

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

function render(props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(HtmlCssEditor, { target, props: { fields, ...props } }));
  return target;
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function fieldButton(root: ParentNode, name: string): HTMLButtonElement {
  const button = [...root.querySelectorAll<HTMLButtonElement>('.field-button')].find((candidate) =>
    candidate.textContent?.includes(name)
  );
  if (!button) throw new Error(`field button not found: ${name}`);
  return button;
}

function textarea(root: ParentNode, label: string): HTMLTextAreaElement {
  const element = root.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
  if (!element) throw new Error(`textarea not found: ${label}`);
  return element;
}

function typeInto(element: HTMLTextAreaElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('HtmlCssEditor', () => {
  it('switches front/back/CSS tabs and marks CSS as type-wide', async () => {
    const target = render({
      frontHtml: '<div>{{단어}}</div>',
      backHtml: '<div>{{뜻}}</div>',
      css: '.card { color: red; }'
    });
    await flush();

    expect(textarea(target, '앞면 HTML').value).toBe('<div>{{단어}}</div>');
    expect(target.textContent).toContain('문법 도움말');
    expect(target.textContent).toContain('{{#필드}}');
    expect(target.querySelector('.editor-shell .editor-tabbar')).not.toBeNull();
    expect(target.querySelector('.editor-shell .issues')).not.toBeNull();
    const codeMenuTrigger = target.querySelector<HTMLButtonElement>(
      '.code-menu button[aria-haspopup="menu"]'
    )!;
    expect(codeMenuTrigger.getAttribute('aria-label')).toBe('코드 메뉴');
    expect(target.querySelector('.code-menu [role="menu"]')).toBeNull();
    codeMenuTrigger.click();
    await flush();
    expect(target.querySelector('.code-menu [role="menu"]')).not.toBeNull();
    expect(
      [...target.querySelectorAll('.code-menu [role^="menuitem"]')].map((item) =>
        item.textContent?.replace(/\s+/g, ' ').trim()
      )
    ).toEqual(['시작 코드로 되돌리기', '문법 도움말']);
    codeMenuTrigger.click();
    await flush();
    expect(target.querySelector('.code-menu [role="menu"]')).toBeNull();
    expect(target.querySelector('.version-notice')?.textContent).toContain(
      'CSS는 이 유형의 모든 HTML 템플릿에 적용됩니다. 스크립트는 실행하지 않습니다.'
    );

    buttonByText(target, '뒷면 HTML').click();
    await flush();
    expect(textarea(target, '뒷면 HTML').value).toBe('<div>{{뜻}}</div>');

    buttonByText(target, 'CSS').click();
    await flush();
    expect(textarea(target, '유형 CSS').value).toBe('.card { color: red; }');
    expect(target.textContent).toContain('이 유형의 모든 HTML 템플릿에 적용됩니다');
    // Left insertion pane stays visible in the 3-column layout, but the existing
    // rule keeps field insertion disabled on the type-wide CSS tab.
    expect(target.querySelector('.palette-pane')).not.toBeNull();
    expect(fieldButton(target, '단어').disabled).toBe(true);
    expect(target.textContent).toContain('CSS 탭에서는 필드를 삽입할 수 없습니다');
  });

  it('renders the field palette, code editor and preview as separate columns', async () => {
    const target = render({
      frontHtml: '<div>{{단어}}</div>',
      backHtml: '<div>{{뜻}}</div>',
      css: ''
    });
    await flush();

    const workspace = target.querySelector('.workspace')!;
    const columns = [...workspace.children].map((element) => element.getAttribute('aria-label'));
    expect(columns).toEqual(['필드 삽입', '코드 편집', '미리보기']);
    expect(target.querySelector('.palette-pane .field-list')).not.toBeNull();
    expect(target.querySelector('.editor-pane .tabs')).not.toBeNull();
    expect(target.querySelector('.preview-pane .card-host')).not.toBeNull();
  });

  it('inserts {{필드}} at the cursor and reports changes', async () => {
    const changes: string[] = [];
    const target = render({
      frontHtml: '<div>\n</div>',
      backHtml: '{{뜻}}',
      css: '',
      onchange: (code: { frontHtml: string }) => changes.push(code.frontHtml)
    });
    await flush();

    const area = textarea(target, '앞면 HTML');
    area.focus();
    area.setSelectionRange(5, 5);
    fieldButton(target, '단어').click();
    await flush();

    expect(textarea(target, '앞면 HTML').value).toBe('<div>{{단어}}\n</div>');
    expect(changes.at(-1)).toContain('{{단어}}');
    const updated = textarea(target, '앞면 HTML');
    expect(updated.selectionStart).toBe(5 + '{{단어}}'.length);
  });

  it('shows line-numbered errors/warnings and refreshes after typing stops', async () => {
    const target = render({
      frontHtml: 'line 1\n{{없는필드}}',
      backHtml: '{{단어}}',
      css: ''
    });
    await flush();

    expect(target.querySelector('.gutter')?.textContent).toContain('1');
    expect(target.querySelector('.gutter')?.textContent).toContain('2');
    expect(target.querySelector('.gutter')?.querySelectorAll('span')).toHaveLength(2);
    const issueText = target.querySelector('.issues')?.textContent ?? '';
    expect(issueText).toContain('앞면 HTML 2행');
    expect(issueText).toContain('오류');
    expect(issueText).toContain('알 수 없는 필드 참조');
    expect(target.querySelector('.issues-summary')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      `오류 ${target.querySelectorAll('.issues li.error').length} · 경고 0`
    );
    expect(target.querySelectorAll('.issues li.error').length).toBeGreaterThan(0);
    expect(
      target.querySelector('.issues .issue-message')?.textContent?.trim().length
    ).toBeGreaterThan(0);

    typeInto(textarea(target, '앞면 HTML'), '{{단어}}');
    await new Promise((resolve) => setTimeout(resolve, 200));
    await flush();
    expect(target.querySelector('.issues')?.textContent ?? '').toContain('오류나 경고가 없습니다');
  });

  it('shows CSS sanitizing warnings with line numbers in Korean', async () => {
    const target = render({
      frontHtml: '{{단어}}',
      backHtml: '{{뜻}}',
      css: '.ok { color: red; }\n@import url(https://evil.test/a.css);'
    });
    await flush();

    const issueText = target.querySelector('.issues')?.textContent ?? '';
    expect(issueText).toContain('CSS 2행');
    expect(issueText).toContain('경고');
    expect(issueText).toContain('@import 규칙은 제거됩니다');
    expect(issueText).not.toContain('is removed from card CSS');
    expect(
      target.querySelector('.issues-summary')?.textContent?.replace(/\s+/g, ' ').trim()
    ).toMatch(/^오류 0 · 경고 \d+$/);
    expect(target.querySelectorAll('.issues li.error')).toHaveLength(0);
    expect(target.querySelectorAll('.issues li.warning').length).toBeGreaterThan(0);
  });

  it('shows Korean style-attribute warning at the reported line', async () => {
    const target = render({
      frontHtml: '<div style="color: red">{{단어}}</div>',
      backHtml: '{{뜻}}',
      css: ''
    });
    await flush();

    const issue = target.querySelector('.issues li.warning');
    expect(issue?.querySelector('.issue-location')?.textContent).toContain('앞면 HTML 1행');
    expect(issue?.querySelector('.issue-message')?.textContent?.trim()).toBe(
      'style 속성은 제거됩니다'
    );
  });

  it('renders the actual sample values through CardView only', async () => {
    const target = render({
      frontHtml: '<div class="q">{{단어}}</div>',
      backHtml: '<div class="a">{{뜻}}</div>',
      css: '.q { color: red; }',
      sampleValues: { f1: '실제 단어', f2: '실제 뜻' }
    });
    await flush();

    const previewPane = target.querySelector<HTMLElement>('.preview-pane')!;
    let hosts = [...previewPane.querySelectorAll<HTMLElement>('.card-host')];
    expect(hosts).toHaveLength(1);
    expect(hosts[0]!.dataset.cardMode).toBe('html');
    expect(previewPane.querySelector('.preview-face')?.textContent?.trim()).toBe('앞면');
    const host = hosts[0]!;
    // Preview output exists only inside CardView's Shadow DOM host.
    expect(host.shadowRoot).not.toBeNull();
    expect(host.shadowRoot?.querySelector('.card')).not.toBeNull();
    expect(host.textContent).toBe('');
    expect(host.querySelector('.card')).toBeNull();
    expect(host.shadowRoot?.textContent).toContain('실제 단어');
    expect(host.shadowRoot?.textContent).not.toContain('실제 뜻');
    expect(previewPane.querySelector('.card')).toBeNull();
    expect(previewPane.textContent ?? '').not.toContain('실제 단어');
    expect(previewPane.textContent ?? '').not.toContain('실제 뜻');
    expect(previewPane.querySelector('.preview-face-toggle')).toBeNull();
    expect(previewPane.querySelector('.status')).toBeNull();

    buttonByText(target, '뒷면 HTML').click();
    await flush();
    hosts = [...previewPane.querySelectorAll<HTMLElement>('.card-host')];
    expect(hosts).toHaveLength(1);
    expect(hosts[0]!.dataset.cardFace).toBe('back');
    expect(previewPane.querySelector('.preview-face')?.textContent?.trim()).toBe('뒷면');
    expect(hosts[0]!.shadowRoot?.textContent).toContain('실제 뜻');
    expect(hosts[0]!.shadowRoot?.textContent).not.toContain('실제 단어');
  });

  it('supports ARIA tablist keyboard navigation, roving tabindex and existing panels', async () => {
    const target = render({
      frontHtml: '<div>{{단어}}</div>',
      backHtml: '<div>{{뜻}}</div>',
      css: '.card { color: red; }'
    });
    await flush();

    const tabs = [...target.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) {
      const panelId = tab.getAttribute('aria-controls');
      expect(panelId).toBeTruthy();
      const panel = target.querySelector(`#${panelId}`);
      expect(panel).not.toBeNull();
      expect(panel?.getAttribute('role')).toBe('tabpanel');
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
    }
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(target.querySelector('#html-css-panel-front')?.hasAttribute('hidden')).toBe(false);
    expect(target.querySelector('#html-css-panel-back')?.hasAttribute('hidden')).toBe(true);
    expect(target.querySelector('#html-css-panel-css')?.hasAttribute('hidden')).toBe(true);

    const press = async (index: number, key: string): Promise<void> => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      tabs[index]!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await flush();
    };

    tabs[0]!.focus();
    await press(0, 'ArrowRight');
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false'
    ]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
    expect(document.activeElement).toBe(tabs[1]);
    expect(target.querySelector('#html-css-panel-back')?.hasAttribute('hidden')).toBe(false);

    await press(1, 'ArrowRight');
    expect(document.activeElement).toBe(tabs[2]);
    expect(target.querySelector('#html-css-panel-css')?.hasAttribute('hidden')).toBe(false);

    await press(2, 'Home');
    expect(document.activeElement).toBe(tabs[0]);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');

    await press(0, 'End');
    expect(document.activeElement).toBe(tabs[2]);
    expect(tabs[2]?.getAttribute('aria-selected')).toBe('true');

    await press(2, 'ArrowLeft');
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('resets to the supplied starter code or delegates to onresetstarter', async () => {
    const changes: string[] = [];
    const target = render({
      frontHtml: 'custom',
      backHtml: 'custom back',
      css: 'old',
      starter: { frontHtml: '<p>{{단어}}</p>', backHtml: '<p>{{뜻}}</p>', css: '.starter {}' },
      onchange: (code: { frontHtml: string }) => changes.push(code.frontHtml)
    });
    await flush();

    buttonByText(target, '시작 코드로 되돌리기').click();
    await flush();
    expect(textarea(target, '앞면 HTML').value).toBe('<p>{{단어}}</p>');
    buttonByText(target, '뒷면 HTML').click();
    await flush();
    expect(textarea(target, '뒷면 HTML').value).toBe('<p>{{뜻}}</p>');
    buttonByText(target, 'CSS').click();
    await flush();
    expect(textarea(target, '유형 CSS').value).toBe('.starter {}');
    expect(changes.at(-1)).toBe('<p>{{단어}}</p>');

    let delegated = 0;
    const delegatedTarget = render({
      frontHtml: 'keep',
      backHtml: 'keep back',
      css: '',
      onresetstarter: () => (delegated += 1)
    });
    await flush();
    buttonByText(delegatedTarget, '시작 코드로 되돌리기').click();
    await flush();
    expect(delegated).toBe(1);
    expect(textarea(delegatedTarget, '앞면 HTML').value).toBe('keep');
  });

  it('toggles mobile edit/preview panes', async () => {
    const target = render({ frontHtml: '{{단어}}', backHtml: '{{뜻}}' });
    await flush();

    expect(target.querySelector('.editor-pane')?.classList.contains('mobile-hidden')).toBe(false);
    expect(target.querySelector('.preview-pane')?.classList.contains('mobile-hidden')).toBe(true);
    buttonByText(target, '미리보기').click();
    await flush();
    expect(target.querySelector('.editor-pane')?.classList.contains('mobile-hidden')).toBe(true);
    expect(target.querySelector('.preview-pane')?.classList.contains('mobile-hidden')).toBe(false);
    buttonByText(target, '편집').click();
    await flush();
    expect(target.querySelector('.editor-pane')?.classList.contains('mobile-hidden')).toBe(false);
  });

  it('inserts two spaces on Tab, lets Escape+Tab move focus, and disables wrapping', async () => {
    const target = render({ frontHtml: 'ab', backHtml: '{{뜻}}' });
    await flush();
    const area = textarea(target, '앞면 HTML');
    expect(area.getAttribute('wrap')).toBe('off');
    area.focus();
    area.setSelectionRange(1, 1);

    const firstTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    area.dispatchEvent(firstTab);
    expect(firstTab.defaultPrevented).toBe(true);
    await flush();
    expect(textarea(target, '앞면 HTML').value).toBe('a  b');

    const updated = textarea(target, '앞면 HTML');
    updated.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    const escapedTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true
    });
    updated.dispatchEvent(escapedTab);
    expect(escapedTab.defaultPrevented).toBe(false);
  });
});
