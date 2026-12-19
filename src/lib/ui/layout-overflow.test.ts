import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => readFileSync(join(root, relative), 'utf8');

const noteList = read('notes/NoteList.svelte');
const noteFilters = read('notes/NoteFilters.svelte');
const noteCardList = read('notes/NoteCardList.svelte');
const bulkActionBar = read('notes/BulkActionBar.svelte');
const noteEditor = read('notes/NoteEditor.svelte');
const noteEditorMeta = read('notes/NoteEditorMeta.svelte');
const noteEditorDialogs = read('notes/NoteEditorDialogs.svelte');
const confirmDialog = read('components/ConfirmDialog.svelte');
const deckDeleteDialog = read('components/DeckDeleteDialog.svelte');
const noteDeleteDialog = read('components/NoteDeleteDialog.svelte');
const studyHelpDialog = read('components/StudyHelpDialog.svelte');
const tokenDialog = read('settings/TokenDialog.svelte');
const upgradeRequiredModal = read('components/UpgradeRequiredModal.svelte');
const tokensCss = read('styles/tokens.css');
const appNav = read('components/AppNav.svelte');
const tabs = read('components/Tabs.svelte');
const badge = read('components/Badge.svelte');
const statusPill = read('components/StatusPill.svelte');
const toast = read('components/Toast.svelte');
const htmlCssEditor = read('notetypes/HtmlCssEditor.svelte');
const baseCss = read('styles/base.css');
const settings = read('settings/SettingsScreen.svelte');
const selectComponent = read('components/Select.svelte');
const noteTypeEditor = read('notetypes/NoteTypeEditor.svelte');
const noteTypeFieldTable = read('notetypes/NoteTypeFieldTable.svelte');
const noteTypeList = read('notetypes/NoteTypeList.svelte');
const blockTemplateEditor = read('notetypes/BlockTemplateEditor.svelte');
const homePage = read('../../routes/(local)/+page.svelte');
const menuItem = read('components/MenuItem.svelte');
const button = read('components/Button.svelte');
const noteEditorHeader = read('notes/NoteEditorHeader.svelte');
const noteEditorFooter = read('notes/NoteEditorFooter.svelte');
const noteEditorLeftFooter = read('notes/NoteEditorLeftFooter.svelte');
const noteTypeEditorHeader = read('notetypes/NoteTypeEditorHeader.svelte');
const studyControls = read('components/StudyControls.svelte');
const ratingBar = read('components/RatingBar.svelte');
const generalSettingsSection = read('settings/GeneralSettingsSection.svelte');
const devicesSection = read('settings/DevicesSection.svelte');
const importScreen = read('import/ImportScreen.svelte');
const importSources = [
  importScreen,
  read('import/ImportFileStep.svelte'),
  read('import/ImportSettingsStep.svelte'),
  read('import/ImportSettingsNotices.svelte'),
  read('import/ImportSettingsForm.svelte'),
  read('import/ImportMappingSection.svelte'),
  read('import/ImportPreviewStep.svelte'),
  read('import/ImportResultStep.svelte')
];
const importSourceText = importSources.join('\n');
const importRoute = read('../../routes/(online)/import/+page.svelte');
const onlineLayout = read('../../routes/(online)/+layout.svelte');
const onlineRequired = read('components/OnlineRequired.svelte');
const textField = read('components/TextField.svelte');
const deckDialog = read('components/DeckDialog.svelte');
const noteEditorToolbar = read('notes/NoteEditorToolbar.svelte');
const generalSettings = read('settings/GeneralSettingsSection.svelte');

function zIndex(source: string, selector: string): number {
  const match = source.match(
    new RegExp(`${selector.replace('.', '\\.')}\\s*\\{[^}]*z-index:\\s*(\\d+)`, 's')
  );
  if (!match) throw new Error(`z-index not found for ${selector}`);
  return Number(match[1]);
}

describe('phone 360px layout guards (H 2절, P04 overflow fix)', () => {
  it('constrains P04 screen/list/select widths and gives the bottom nav room', () => {
    expect(noteList).toMatch(
      /\.notes-screen\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteList).toMatch(
      /\.body\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteFilters).toMatch(/\.filter-area\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(noteFilters).toMatch(/\.filters\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(noteFilters).toMatch(
      /input\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteFilters).toContain("import Select from '../components/Select.svelte';");
    expect(noteFilters).toMatch(
      /\.filter-chips\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*100%;[^}]*overflow-x:\s*auto;/s
    );
    expect(noteCardList).toMatch(/\.note-card\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(bulkActionBar).toMatch(
      /\.bulk\s*\{[^}]*max-width:\s*calc\(100vw - 32px\);[^}]*min-width:\s*0;/s
    );
    expect(bulkActionBar).toContain('bottom: calc(68px + env(safe-area-inset-bottom));');
    expect(noteList).toContain('padding-bottom: calc(84px + env(safe-area-inset-bottom));');
    expect(noteEditorMeta).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(baseCss).toContain('scroll-padding-bottom: calc(84px + env(safe-area-inset-bottom));');
  });

  it('keeps the shared P04/P05 dialog above the bottom nav and scrolls inside the phone sheet', () => {
    const dialogZ = zIndex(confirmDialog, '.overlay');
    const navZ = zIndex(appNav, '.bottom');
    expect(dialogZ).toBeGreaterThan(navZ);
    expect(confirmDialog).toMatch(
      /\.dialog\s*\{[^}]*width:\s*min\(var\(--dims-dialog-width\),\s*100%\);[^}]*max-height:\s*min\(80vh,\s*640px\);[^}]*overflow:\s*auto;/s
    );
    expect(confirmDialog).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.overlay\s*\{[^}]*place-items:\s*end center;/
    );
    expect(confirmDialog).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.dialog\s*\{[^}]*width:\s*100%;[^}]*max-height:\s*88vh;[^}]*border-radius:\s*var\(--dims-dialog-radius\) var\(--dims-dialog-radius\) 0 0;/s
    );
    expect(noteList).toContain("import ConfirmDialog from '../components/ConfirmDialog.svelte';");
    expect(noteEditorDialogs).toContain(
      "import ConfirmDialog from '../components/ConfirmDialog.svelte';"
    );
    expect(noteEditor).toContain('<NoteEditorDialogs');
    expect(noteList).not.toContain('./ConfirmDialog.svelte');
    expect(noteEditorDialogs).not.toContain('./ConfirmDialog.svelte');
    expect(() => read('notes/ConfirmDialog.svelte')).toThrow();
  });

  it('uses the Figma dialog shell tokens for shell structure and widths', () => {
    expect(tokensCss).toContain('--dims-dialog-width: 528px;');
    expect(tokensCss).toContain('--dims-dialog-width-help: 520px;');
    expect(tokensCss).toContain('--dims-dialog-width-narrow: 480px;');
    expect(tokensCss).toContain('--dims-dialog-radius: 16px;');
    expect(tokensCss).toContain('--dims-dialog-title-size: 22px;');
    expect(tokensCss).toContain('--dims-dialog-title-size-help: 20px;');
    expect(tokensCss).toContain('--dims-dialog-section-radius: 12px;');
    expect(tokensCss).toContain('--dims-shadow-dialog: 0 16px 36px rgb(0 0 0 / 16%);');
    expect(tokensCss).toContain('--dims-dialog-scrim: rgb(0 0 0 / 24%);');
    expect(tokensCss).toContain('--dims-dialog-scrim-help: rgb(0 0 0 / 45%);');

    expect(confirmDialog).toMatch(/\.overlay\s*\{[^}]*background:\s*var\(--dims-dialog-scrim\);/s);
    expect(confirmDialog).toMatch(
      /\.overlay\.help\s*\{[^}]*background:\s*var\(--dims-dialog-scrim-help\);/s
    );
    expect(confirmDialog).toMatch(
      /\.dialog\s*\{[^}]*padding:\s*0;[^}]*border:\s*1px solid var\(--dims-line\);[^}]*border-radius:\s*var\(--dims-dialog-radius\);[^}]*box-shadow:\s*var\(--dims-shadow-dialog\);/s
    );
    expect(confirmDialog).toMatch(
      /\.dialog\.help\s*\{[^}]*width:\s*min\(var\(--dims-dialog-width-help\),\s*100%\);[^}]*padding:\s*28px;[^}]*gap:\s*var\(--dims-space-2\);/s
    );
    expect(confirmDialog).toMatch(
      /\.head\s*\{[^}]*padding:\s*var\(--dims-dialog-header-padding-top\) var\(--dims-dialog-header-padding-right\) 0\s+var\(--dims-dialog-padding-x\);/s
    );
    expect(confirmDialog).toMatch(
      /\.head\.has-close\s*\{[^}]*padding-top:\s*var\(--dims-dialog-header-padding-top-close\);/s
    );
    expect(confirmDialog).toMatch(
      /\.head h2\s*\{[^}]*font-size:\s*var\(--dims-dialog-title-size\);[^}]*line-height:\s*var\(--dims-dialog-title-line-height\);[^}]*font-weight:\s*700;/s
    );
    expect(confirmDialog).toMatch(
      /\.body\s*\{[^}]*gap:\s*var\(--dims-dialog-body-gap\);[^}]*padding:\s*0 var\(--dims-dialog-padding-x\) var\(--dims-space-3\);/s
    );
    expect(confirmDialog).toMatch(
      /\.actions\s*\{[^}]*padding:\s*var\(--dims-dialog-footer-padding-y\) var\(--dims-dialog-padding-x\);[^}]*border-top:\s*1px solid var\(--dims-line\);/s
    );
    expect(confirmDialog).toMatch(
      /\.help \.head h2\s*\{[^}]*font-size:\s*var\(--dims-dialog-title-size-help\);/s
    );
    expect(confirmDialog).toMatch(/\.help \.actions\s*\{[^}]*border-top:\s*0;/s);

    expect(studyHelpDialog).toContain('variant="help"');
    expect(deckDeleteDialog).toMatch(
      /\.stats\s*\{[^}]*min-height:\s*80px;[^}]*background:\s*var\(--dims-canvas\);[^}]*border-radius:\s*var\(--dims-dialog-section-radius\);/s
    );
    expect(noteDeleteDialog).toMatch(
      /\.stats\s*\{[^}]*min-height:\s*80px;[^}]*background:\s*var\(--dims-canvas\);[^}]*border-radius:\s*var\(--dims-dialog-section-radius\);/s
    );
    expect(tokenDialog).toMatch(
      /\.dialog\s*\{[^}]*width:\s*min\(var\(--dims-dialog-width-help\),\s*100%\);[^}]*border:\s*1px solid var\(--dims-line\);[^}]*border-radius:\s*var\(--dims-dialog-radius\);[^}]*box-shadow:\s*var\(--dims-shadow-dialog\);/s
    );
    expect(tokenDialog).toMatch(/\.overlay\s*\{[^}]*background:\s*var\(--dims-dialog-scrim\);/s);
    expect(upgradeRequiredModal).toMatch(
      /\.dialog\s*\{[^}]*width:\s*min\(var\(--dims-dialog-width-narrow\),\s*100%\);[^}]*border:\s*1px solid var\(--dims-line\);[^}]*border-radius:\s*var\(--dims-dialog-radius\);[^}]*box-shadow:\s*var\(--dims-shadow-dialog\);/s
    );
    expect(upgradeRequiredModal).toMatch(
      /\.overlay\s*\{[^}]*background:\s*var\(--dims-dialog-scrim\);/s
    );
  });

  it('keeps select/form widths constrained in the P04 panel, P07 and P09', () => {
    expect(noteEditor).toMatch(/\.editor\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(noteEditorMeta).toMatch(
      /\.form-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(200px,\s*100%\),\s*1fr\)\);/s
    );
    expect(noteEditor).toMatch(
      /input,\s*textarea\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteEditorMeta).toContain("import Select from '../components/Select.svelte';");
    expect(selectComponent).toMatch(
      /\.select-field\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(selectComponent).toMatch(
      /select\s*\{[^}]*width:\s*calc\(100% \+ var\(--dims-select-chevron-size\)\);[^}]*min-width:\s*0;[^}]*max-width:\s*calc\(100% \+ var\(--dims-select-chevron-size\)\);/s
    );
    expect(settings).toContain(
      "import GeneralSettingsSection from './GeneralSettingsSection.svelte';"
    );
    expect(settings).toContain("import McpTokensSection from './McpTokensSection.svelte';");
    expect(noteTypeEditor).toMatch(
      /\.editor-page\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteTypeFieldTable).toMatch(
      /\.field-table-wrap\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(noteTypeFieldTable).toMatch(/table\s*\{[^}]*table-layout:\s*fixed;/s);
    expect(noteTypeEditor).toMatch(
      /\.templates-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
  });

  it('guards the P06 import screen against phone overflow and keeps CardView as the only html sink', () => {
    expect(importScreen).toMatch(
      /\.import-screen\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*min-width:\s*0;/s
    );
    expect(importScreen).toMatch(
      /\.import-screen\s*\{[^}]*max-width:\s*calc\(var\(--dims-page-w\) \+ var\(--dims-page-pad-x\) \* 2\);/s
    );
    expect(selectComponent).toMatch(
      /\.select-field\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s
    );
    expect(selectComponent).toMatch(
      /select\s*\{[^}]*width:\s*calc\(100% \+ var\(--dims-select-chevron-size\)\);[^}]*min-width:\s*0;[^}]*max-width:\s*calc\(100% \+ var\(--dims-select-chevron-size\)\);/s
    );
    expect(importSourceText).toContain("import Select from '../components/Select.svelte';");
    expect(importSourceText).toMatch(
      /\.table-scroll\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*100%;[^}]*overflow-x:\s*auto;/s
    );
    expect(importScreen).toContain('padding-bottom: calc(84px + env(safe-area-inset-bottom));');
    expect(importSourceText).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.mapping-table tr\.mapping-row\s*\{[^}]*flex-direction:\s*column;/s
    );
    for (const source of importSources) {
      expect(source).not.toContain('CardView');
      expect(source).not.toContain('{@html');
    }
    expect(importRoute).not.toContain('{@html');
  });

  it('renders C7 online-required guidance in the (online) layout', () => {
    expect(onlineLayout).toContain('{#if !app.online}');
    expect(onlineLayout).toContain('<OnlineRequired />');
    expect(onlineRequired).toContain('오프라인 · 온라인 전용');
    expect(onlineRequired).toContain('인터넷에 연결되면 사용할 수 있습니다');
    expect(onlineRequired).toContain("href={resolve('/(local)')}>홈으로</a>");
    expect(onlineRequired).toContain('연결 다시 확인');
  });

  it('guards the 768~1023px tablet intermediate layout without changing desktop or phone', () => {
    expect(homePage).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*\.home-page\s*\{[^}]*padding:\s*var\(--dims-space-4\) var\(--dims-space-3\)/s
    );
    expect(homePage).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*\.today-card\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s
    );
    expect(noteTypeList).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*\.types-page\s*\{[^}]*padding:\s*32px var\(--dims-space-3\)/s
    );
    expect(noteTypeList).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*\.builtin-row\s*\{[^}]*grid-template-areas:/s
    );
    expect(noteTypeEditor).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*\.editor-page\s*\{[^}]*padding:\s*32px var\(--dims-space-3\)/s
    );
    expect(blockTemplateEditor).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*\.blocks-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s
    );
  });

  it('applies phone body rules by device kind (html[data-device=phone]) as well as width', () => {
    expect(baseCss).toMatch(/html\[data-device='phone'\]\s*\{[^}]*scroll-padding-bottom:/s);
    expect(menuItem).toMatch(
      /:global\(html\[data-device='phone'\]\) \.menu-item\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    expect(button).toMatch(
      /:global\(html\[data-device='phone'\]\) \.btn\s*\{[^}]*min-height:\s*44px;/s
    );
    expect(confirmDialog).toMatch(
      /:global\(html\[data-device='phone'\]\) \.overlay\s*\{[^}]*place-items:\s*end center;/s
    );
    expect(settings).toContain("import Tabs from '../components/Tabs.svelte';");
    expect(tabs).toMatch(
      /:global\(html\[data-device='phone'\]\) \.underline\.sm button\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    expect(homePage).toMatch(
      /@media \(orientation: landscape\) and \(max-height: 500px\)[\s\S]*:global\(html\[data-device='phone'\]\) \.home-page\s*\{[^}]*grid-template-columns:\s*240px minmax\(0,\s*1fr\);/s
    );
  });

  it('keeps phone touch targets at 44px with hit-area expansion', () => {
    expect(bulkActionBar).toContain('.bulk .bulk-actions > button::after');
    expect(bulkActionBar).toContain('height: max(100%, var(--dims-field-h));');
    expect(noteFilters).toMatch(
      /\.filter-chips button::after\s*\{[^}]*width:\s*max\(100%,\s*var\(--dims-field-h\)\);/s
    );
    expect(noteFilters).toMatch(/\.select-chip\s*\{[^}]*padding:\s*9px 0;/s);
    expect(noteFilters).toMatch(
      /\.filter-chips :global\(\.chip-select select\)\s*\{[^}]*height:\s*26px;[^}]*padding:\s*4px 8px;[^}]*border-radius:\s*999px;/s
    );
    expect(noteFilters).toMatch(
      /\.filter-chips button\s*\{[^}]*height:\s*26px;[^}]*min-height:\s*26px;[^}]*padding:\s*4px 8px;[^}]*border:\s*1px solid var\(--dims-line\);[^}]*border-radius:\s*999px;[^}]*background:\s*var\(--dims-soft\);[^}]*font-size:\s*11px;[^}]*font-weight:\s*500;[^}]*line-height:\s*1\.45;/s
    );
    expect(noteFilters).toMatch(
      /\.filter-panel \.check\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    const noteTable = read('notes/NoteTable.svelte');
    expect(noteTable).toMatch(
      /:global\(\.table-wrap \.row-menu \.menu-trigger::after\)\s*\{[^}]*height:\s*max\(100%,\s*var\(--dims-field-h\)\);/s
    );
    expect(noteTable).not.toMatch(/td\.deck\s*\{[^}]*display:\s*-webkit-box;/s);
    expect(noteTable).toMatch(
      /\.deck-label\s*\{[^}]*display:\s*-webkit-box;[^}]*line-clamp:\s*2;/s
    );
    const noteTypeList = read('notetypes/NoteTypeList.svelte');
    expect(noteTypeList).toMatch(
      /:global\(\.types-page \.more-menu \.menu-trigger::after\)\s*\{[^}]*height:\s*max\(100%,\s*var\(--dims-field-h\)\);/s
    );
    expect(noteTypeList).toMatch(
      /\.secondary-link\s*\{[^}]*flex:\s*0 0 auto;[^}]*white-space:\s*nowrap;/s
    );
    expect(noteTypeList).toContain('empty-link-phone');
    expect(settings).toContain('<Tabs');
    expect(tabs).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.underline\.sm button\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
  });

  it('scopes shared PopupMenu trigger and menu :global rules to their caller', () => {
    const callers = [
      { name: 'GroupMenu', source: read('components/GroupMenu.svelte'), prefix: '.group-menu' },
      { name: 'DeckTable', source: read('components/DeckTable.svelte'), prefix: '.deck-menu' },
      {
        name: 'NoteTypeFieldTable',
        source: noteTypeFieldTable,
        prefix: '.field-menu'
      },
      {
        name: 'NoteTable',
        source: read('notes/NoteTable.svelte'),
        prefix: '.table-wrap .row-menu'
      },
      {
        name: 'NoteList',
        source: noteList,
        prefix: '.notes-screen .notes-more-menu'
      },
      {
        name: 'NoteTypeList',
        source: noteTypeList,
        prefix: '.types-page .more-menu'
      },
      {
        name: 'StudyHeader',
        source: read('components/StudyHeader.svelte'),
        prefix: '.study-header .more'
      },
      {
        name: 'BlockTemplateEditor',
        source: blockTemplateEditor,
        prefix: '.block-template-editor .block-menu'
      },
      {
        name: 'BlockTemplateToolbar',
        source: read('notetypes/BlockTemplateToolbar.svelte'),
        prefix: '.template-toolbar .template-menu'
      },
      {
        name: 'HtmlCssEditor',
        source: htmlCssEditor,
        prefix: '.html-css-editor .code-menu'
      }
    ];
    for (const caller of callers) {
      const selectors = [
        ...caller.source.matchAll(/:global\(([^)]*(?:\.menu-trigger|\.menu-pop)[^)]*)\)/g)
      ].map((match) => match[1]);
      expect(selectors.length, caller.name).toBeGreaterThan(0);
      for (const selector of selectors) {
        expect(selector, `${caller.name}: ${selector}`).toContain(caller.prefix);
      }
    }
    expect(noteList).toContain('class="notes-more-menu"');
    expect(noteList).not.toContain('class="more-menu notes-more-menu"');
  });

  it('uses the Figma shared button spec and removes phone-size exceptions', () => {
    expect(tokensCss).toContain('--dims-button-radius: 8px;');
    expect(tokensCss).toContain('--dims-button-pad-x: 16px;');
    expect(tokensCss).toContain('--dims-button-pad-y: 8px;');
    expect(tokensCss).toContain('--dims-button-font-size: 14px;');
    expect(tokensCss).toContain('--dims-button-font-weight: 500;');
    expect(tokensCss).toContain('--dims-button-font-weight-bold: 700;');
    expect(tokensCss).toContain('--dims-button-line-height: 1.5;');
    expect(tokensCss).toContain('--dims-button-letter-spacing: -0.07px;');
    expect(tokensCss).toContain('--dims-button-reveal-h: 48px;');

    expect(button).toContain("'soft-danger'");
    expect(button).toMatch(
      /\.btn\s*\{[^}]*min-height:\s*var\(--dims-button-h\);[^}]*padding:\s*0 var\(--dims-button-pad-x\);[^}]*border-radius:\s*var\(--dims-button-radius\);[^}]*border:\s*1px solid transparent;[^}]*font-size:\s*var\(--dims-button-font-size\);[^}]*font-weight:\s*var\(--dims-button-font-weight\);[^}]*line-height:\s*var\(--dims-button-line-height\);[^}]*letter-spacing:\s*var\(--dims-button-letter-spacing\);/s
    );
    expect(button).toMatch(
      /\.primary\s*\{[^}]*background:\s*var\(--dims-ink\);[^}]*color:\s*var\(--dims-on-primary\);/s
    );
    expect(button).toMatch(
      /\.secondary\s*\{[^}]*background:\s*var\(--dims-paper\);[^}]*border-color:\s*var\(--dims-border\);[^}]*color:\s*var\(--dims-ink\);/s
    );
    expect(button).toMatch(
      /\.danger\s*\{[^}]*background:\s*var\(--dims-danger\);[^}]*color:\s*var\(--dims-on-danger\);/s
    );
    expect(button).toMatch(
      /\.reject\s*\{[^}]*background:\s*var\(--dims-paper\);[^}]*border-color:\s*var\(--dims-border\);[^}]*color:\s*var\(--dims-danger\);/s
    );
    expect(button).toMatch(
      /\.soft-danger\s*\{[^}]*background:\s*var\(--dims-surface-alert\);[^}]*border-color:\s*var\(--dims-border-danger\);[^}]*color:\s*var\(--dims-danger\);[^}]*padding:\s*var\(--dims-button-pad-y\) var\(--dims-button-pad-x\);/s
    );
    expect(button).toMatch(
      /@media \(max-width: 767px\)\s*\{[^}]*\.btn\s*\{[^}]*min-height:\s*44px;/s
    );
    expect(button).toMatch(
      /:global\(html\[data-device='phone'\]\) \.btn\s*\{[^}]*min-height:\s*44px;/s
    );

    expect(generalSettingsSection).toContain('variant="soft-danger"');
    expect(generalSettingsSection).not.toContain('variant="reject"');
    expect(devicesSection).toContain('variant="soft-danger"');
    expect(devicesSection).not.toContain('variant="reject"');

    expect(noteEditorHeader).not.toContain('--dims-field-compact-h');
    expect(noteEditorHeader).not.toMatch(/\.study-head-save\s*\{[^}]*min-height:\s*36px/);
    expect(noteEditorHeader).toMatch(
      /\.editor-header \.btn\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    expect(noteEditorFooter).toMatch(
      /\.btn\s*\{[^}]*letter-spacing:\s*var\(--dims-button-letter-spacing\);/s
    );
    expect(noteEditorLeftFooter).toMatch(
      /\.btn\s*\{[^}]*letter-spacing:\s*var\(--dims-button-letter-spacing\);/s
    );

    expect(noteTypeEditorHeader).toMatch(
      /\.primary,\s*\.secondary\s*\{[^}]*border:\s*1px solid transparent;[^}]*border-radius:\s*var\(--dims-button-radius\);[^}]*font-size:\s*var\(--dims-button-font-size\);/s
    );
    expect(noteTypeEditorHeader).not.toMatch(/\.save\s*\{[^}]*min-height:\s*36px/);
    expect(noteTypeEditorHeader).toMatch(
      /:global\(html\[data-device='phone'\]\) \.save\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );

    expect(noteTypeList).not.toMatch(/\.copy-action\s*\{[^}]*min-height:\s*32px/);
    expect(noteTypeList).toMatch(
      /:global\(html\[data-device='phone'\]\) \.copy-action\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    expect(noteTypeEditor).toMatch(
      /\.secondary\s*\{[^}]*border-radius:\s*var\(--dims-button-radius\);[^}]*letter-spacing:\s*var\(--dims-button-letter-spacing\);/s
    );

    expect(studyControls).toMatch(
      /\.reveal-button\s*\{[^}]*min-height:\s*var\(--dims-button-reveal-h\);[^}]*border-radius:\s*var\(--dims-button-radius\);[^}]*font-size:\s*var\(--dims-button-font-size\);[^}]*font-weight:\s*var\(--dims-button-font-weight-bold\);[^}]*line-height:\s*var\(--dims-button-line-height\);[^}]*letter-spacing:\s*var\(--dims-button-letter-spacing\);/s
    );
    expect(studyControls).not.toContain('min-height: 52px');
    expect(studyControls).not.toContain('min-height: 60px');
    expect(ratingBar).toMatch(
      /\.label\s*\{[^}]*font-size:\s*var\(--dims-button-font-size\);[^}]*font-weight:\s*var\(--dims-button-font-weight\);[^}]*line-height:\s*var\(--dims-button-line-height\);[^}]*letter-spacing:\s*var\(--dims-button-letter-spacing\);/s
    );
  });
});

describe('Figma typography scale and input specs (H 2절, J 10절)', () => {
  it('defines the typography and input tokens', () => {
    expect(tokensCss).toContain('--dims-text-14: 14px;');
    expect(tokensCss).toContain('--dims-text-16: 16px;');
    expect(tokensCss).toContain('--dims-text-20: 20px;');
    expect(tokensCss).toContain('--dims-text-22: 22px;');
    expect(tokensCss).toContain('--dims-text-26: 26px;');
    expect(tokensCss).toContain('--dims-text-28: 28px;');
    expect(tokensCss).toContain('--dims-leading-tight: 1.25;');
    expect(tokensCss).toContain('--dims-leading-snug: 1.35;');
    expect(tokensCss).toContain('--dims-leading-normal: 1.5;');
    expect(tokensCss).toContain('--dims-font-weight-regular: 400;');
    expect(tokensCss).toContain('--dims-font-weight-medium: 500;');
    expect(tokensCss).toContain('--dims-font-weight-semibold: 600;');
    expect(tokensCss).toContain('--dims-font-weight-bold: 700;');
    expect(tokensCss).toContain('--dims-field-h: 44px;');
    expect(tokensCss).toContain('--dims-field-filter-h: 42px;');
    expect(tokensCss).toContain('--dims-field-inline-h: 38px;');
    expect(tokensCss).toContain('--dims-field-pad-x: 12px;');
    expect(tokensCss).toContain('--dims-field-box-radius: 12px;');
    expect(tokensCss).toContain('--dims-field-box-header-h: 48px;');
    expect(tokensCss).toContain('--dims-border-control: #d4d4d8;');
    expect(tokensCss).toMatch(/:root\[data-theme='dark'\][\s\S]*--dims-border-control:\s*#3f3f46;/);
  });

  it('uses the Figma page-title scale on base h1 and phone rules', () => {
    expect(baseCss).toMatch(
      /h1\s*\{[^}]*font-size:\s*var\(--dims-text-26\);[^}]*line-height:\s*var\(--dims-leading-tight\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(baseCss).toMatch(
      /@media \(max-width: 767px\)[\s\S]*h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
    expect(baseCss).toMatch(
      /html\[data-device='phone'\] h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );

    expect(homePage).toMatch(
      /\.today-head h1\s*\{[^}]*font-size:\s*var\(--dims-text-26\);[^}]*line-height:\s*var\(--dims-leading-tight\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(homePage).toMatch(
      /\.section-head h2\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(homePage).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.today-head h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
    expect(homePage).toMatch(
      /:global\(html\[data-device='phone'\]\) \.today-head h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );

    expect(noteList).toMatch(
      /h1\s*\{[^}]*font-size:\s*var\(--dims-text-26\);[^}]*line-height:\s*var\(--dims-leading-tight\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteList).toMatch(
      /@media \(max-width: 767px\)[\s\S]*h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
    expect(noteList).toMatch(
      /:global\(html\[data-device='phone'\]\) h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );

    expect(noteEditorHeader).toMatch(
      /h1\s*\{[^}]*font-size:\s*var\(--dims-text-26\);[^}]*line-height:\s*var\(--dims-leading-tight\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteEditorHeader).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.editor-header\.page h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
    expect(noteEditorHeader).toMatch(
      /:global\(html\[data-device='phone'\]\) \.editor-header\.page h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );

    expect(settings).toMatch(
      /\.head h1\s*\{[^}]*font-size:\s*var\(--dims-text-28\);[^}]*line-height:\s*var\(--dims-leading-tight\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(settings).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.head h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
    expect(settings).toMatch(
      /:global\(html\[data-device='phone'\]\) \.head h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );

    expect(noteTypeList).toMatch(
      /h1\s*\{[^}]*font-size:\s*var\(--dims-text-26\);[^}]*line-height:\s*var\(--dims-leading-tight\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteTypeList).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.mobile-title\s*\{[^}]*font-size:\s*var\(--dims-text-16\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteTypeList).toMatch(
      /:global\(html\[data-device='phone'\]\) \.mobile-title\s*\{[^}]*font-size:\s*var\(--dims-text-16\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteTypeEditorHeader).toMatch(
      /\.title-wrap h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteTypeEditorHeader).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.title-wrap h1\s*\{[^}]*font-size:\s*var\(--dims-text-16\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteTypeEditorHeader).toMatch(
      /:global\(html\[data-device='phone'\]\) \.title-wrap h1\s*\{[^}]*font-size:\s*var\(--dims-text-16\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
  });

  it('keeps the shared TextField and dialog input label/hint scale', () => {
    expect(textField).toMatch(
      /\.control\s*\{[^}]*height:\s*var\(--dims-field-h\);[^}]*border:\s*1px solid var\(--dims-border-control\);[^}]*border-radius:\s*var\(--dims-radius\);[^}]*padding:\s*0 var\(--dims-field-pad-x\);/s
    );
    expect(textField).toMatch(/\.control\.multiline\s*\{[^}]*height:\s*auto;/s);
    expect(textField).toMatch(
      /label\s*\{[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);[^}]*line-height:\s*var\(--dims-leading-normal\);[^}]*color:\s*var\(--dims-ink\);/s
    );
    expect(textField).toMatch(
      /\.label-suffix\s*\{[^}]*font-size:\s*var\(--dims-text-sm\);[^}]*font-weight:\s*var\(--dims-font-weight-regular\);[^}]*color:\s*var\(--dims-ink-muted\);/s
    );
    expect(textField).toMatch(
      /input\s*\{[^}]*padding:\s*0;[^}]*height:\s*100%;[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);[^}]*line-height:\s*var\(--dims-leading-normal\);/s
    );
    expect(textField).toMatch(
      /\.filter \.control\s*\{[^}]*height:\s*var\(--dims-field-filter-h\);/s
    );
    expect(textField).toMatch(
      /\.compact \.control\s*\{[^}]*height:\s*var\(--dims-field-compact-h\);/s
    );
    expect(textField).toMatch(
      /textarea\s*\{[^}]*padding:\s*12px 0;[^}]*line-height:\s*var\(--dims-leading-normal\);[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
    expect(textField).toMatch(
      /\.note\s*\{[^}]*font-size:\s*var\(--dims-text-sm\);[^}]*font-weight:\s*var\(--dims-font-weight-regular\);[^}]*line-height:\s*var\(--dims-leading-normal\);[^}]*color:\s*var\(--dims-ink-muted\);/s
    );

    expect(deckDialog).toMatch(
      /label\s*\{[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);[^}]*line-height:\s*var\(--dims-leading-normal\);[^}]*color:\s*var\(--dims-ink\);/s
    );
    expect(deckDialog).toMatch(
      /\.label-suffix\s*\{[^}]*font-size:\s*var\(--dims-text-sm\);[^}]*font-weight:\s*var\(--dims-font-weight-regular\);[^}]*color:\s*var\(--dims-ink-muted\);/s
    );
    expect(deckDialog).toMatch(
      /\.note\s*\{[^}]*font-size:\s*var\(--dims-text-sm\);[^}]*font-weight:\s*var\(--dims-font-weight-regular\);[^}]*line-height:\s*var\(--dims-leading-normal\);[^}]*color:\s*var\(--dims-ink-muted\);/s
    );
    expect(deckDialog).toMatch(
      /\.group-control\s*\{[^}]*border:\s*1px solid var\(--dims-border-control\);/s
    );
  });

  it('keeps search, settings and note editor input specs without phone touch regressions', () => {
    expect(noteFilters).toMatch(
      /input\s*\{[^}]*min-height:\s*var\(--dims-field-filter-h\);[^}]*padding:\s*0 var\(--dims-field-pad-x\);[^}]*border:\s*1px solid var\(--dims-border-control\);[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);[^}]*line-height:\s*var\(--dims-leading-normal\);/s
    );
    expect(noteFilters).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.search input\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    expect(noteFilters).toMatch(
      /:global\(html\[data-device='phone'\]\) \.search input\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );

    expect(generalSettings).toMatch(
      /\.inline-field input,\s*\.compact-input\s*\{[^}]*height:\s*var\(--dims-field-inline-h\);[^}]*min-height:\s*var\(--dims-field-inline-h\);[^}]*padding:\s*0 var\(--dims-field-pad-x\);[^}]*border:\s*1px solid var\(--dims-border-control\);[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);[^}]*line-height:\s*var\(--dims-leading-normal\);/s
    );

    expect(noteEditor).toMatch(
      /\.field-box\s*\{[^}]*border:\s*1px solid var\(--dims-border-control\);[^}]*border-radius:\s*var\(--dims-field-box-radius\);/s
    );
    expect(noteEditorToolbar).toMatch(
      /\.format-toolbar\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*height:\s*var\(--dims-field-box-header-h\);[^}]*overflow-x:\s*auto;[^}]*border-radius:\s*var\(--dims-field-box-radius\) var\(--dims-field-box-radius\) 0 0;/s
    );
    expect(noteEditor).toMatch(
      /textarea\s*\{[^}]*padding:\s*8px 0;[^}]*line-height:\s*var\(--dims-leading-normal\);[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
    expect(noteEditor).toMatch(/\.field\.block textarea\s*\{[^}]*min-height:\s*0;/s);
    expect(noteEditor).toMatch(
      /\.field\.compact textarea\s*\{[^}]*min-height:\s*0;[^}]*padding:\s*8px 0;[^}]*line-height:\s*var\(--dims-leading-normal\);[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
    expect(noteEditor).toMatch(
      /:global\(html\[data-device='phone'\]\) \.editor textarea,[\s\S]*?\{[^}]*min-height:\s*0;[^}]*padding:\s*10px 12px;[^}]*border:\s*1px solid var\(--dims-border-control\);[^}]*border-radius:\s*var\(--dims-field-box-radius\);/s
    );
  });

  it('matches the P05 field density and P06 mapping/preview table specs (H 2절, H P05·P06)', () => {
    expect(noteEditorHeader).toMatch(/h1\s*\{[^}]*color:\s*var\(--dims-ink\);/s);
    expect(noteEditor).toMatch(/\.field\s*\{[^}]*padding:\s*10px 18px 12px;/s);
    expect(noteEditor).toMatch(
      /\.field\.compact\s*\{[^}]*grid-template-columns:\s*107px minmax\(0,\s*1fr\);[^}]*gap:\s*0;[^}]*min-height:\s*50px;[^}]*padding:\s*0 18px;/s
    );
    expect(noteEditor).toMatch(
      /\.field \+ \.field\s*\{[^}]*margin-top:\s*0;[^}]*border-top:\s*1px solid var\(--dims-line\);/s
    );
    expect(noteEditor).toMatch(
      /@media \(max-width: 767px\)[\s\S]*?\.editor \.field-box,[\s\S]*?\.editor\.study \.field-box\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/s
    );
    expect(noteEditor).toMatch(
      /@media \(max-width: 767px\)[\s\S]*?\.editor \.field-label,\s*\.editor\.study \.field-label\s*\{[^}]*font-size:\s*var\(--dims-text-xs\);[^}]*font-weight:\s*700;[^}]*line-height:\s*1\.45;/s
    );
    const notePreview = read('notes/NoteEditorPreview.svelte');
    expect(notePreview).toContain('aria-label="템플릿 방향"');
    expect(notePreview).toContain('<Select');
    expect(notePreview).toMatch(/\.template-select\s*\{[^}]*width:\s*144px;/s);

    const mapping = read('import/ImportMappingSection.svelte');
    expect(mapping).toMatch(/tbody tr\.mapping-row\s*\{[^}]*height:\s*44px;/s);
    expect(mapping).toMatch(
      /\.mapping-select-wrap :global\(\.select-field\)\s*\{[^}]*flex:\s*0 1 256px;[^}]*max-width:\s*256px;/s
    );
    expect(mapping).toMatch(/\.mapping-column-inner strong\s*\{[^}]*white-space:\s*nowrap;/s);
    expect(mapping).toMatch(/\.mapping-sample\s*\{[^}]*white-space:\s*nowrap;/s);
    expect(mapping).toMatch(/\.mapping-select-wrap\s*\{[^}]*flex-direction:\s*row;/s);
    expect(mapping).toContain('<div class="mapping-target-row">');

    const preview = read('import/ImportPreviewStep.svelte');
    expect(preview).toContain('class="preview-table custom-preview-table"');
    expect(preview).toContain('더 보기');
    expect(preview).toContain('aria-expanded=');
    expect(preview).toContain('preview-detail-row');
    expect(preview).toMatch(/\.custom-preview-table thead th\s*\{[^}]*height:\s*44px;/s);
    expect(preview).toMatch(
      /\.custom-preview-table tbody tr\.preview-row,\s*\.custom-preview-table tbody tr\.preview-row td\s*\{[^}]*height:\s*68px;/s
    );
    expect(preview).toMatch(/\.custom-preview-table \.col-row\s*\{[^}]*width:\s*10%;/s);
  });

  it('uses shared page width, card radius and table tokens (H 2절, J 10절)', () => {
    const deckTable = read('components/DeckTable.svelte');
    const noteTable = read('notes/NoteTable.svelte');
    const notePreview = read('notes/NoteEditorPreview.svelte');
    const virtual = read('notes/virtual.ts');

    expect(tokensCss).toContain('--dims-radius-card: 12px;');
    expect(tokensCss).toContain('--dims-page-w: 936px;');
    expect(tokensCss).toContain('--dims-page-pad-x: 60px;');
    expect(tokensCss).toContain('--dims-table-header-h: 48px;');
    expect(tokensCss).toContain('--dims-table-header-h-compact: 44px;');
    expect(tokensCss).toContain('--dims-table-row-h: 64px;');
    expect(tokensCss).toContain('--dims-table-row-h-compact: 56px;');
    expect(tokensCss).toContain('--dims-table-row-h-note: 84px;');
    expect(tokensCss).toContain('--dims-table-cell-pad-x: 12px;');
    expect(tokensCss).toContain('--dims-table-cell-pad-y: 8px;');
    expect(tokensCss).toContain('--dims-table-header-font-size: 13px;');
    expect(tokensCss).toContain('--dims-table-header-font-weight: 500;');
    expect(tokensCss).toContain('--dims-table-header-line-height: 1.45;');

    expect(baseCss).toMatch(
      /\.dims-page\s*\{[^}]*max-width:\s*calc\(var\(--dims-page-w\) \+ var\(--dims-page-pad-x\) \* 2\);[^}]*\}/s
    );
    expect(baseCss).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*\.dims-page\s*\{[^}]*padding:\s*32px var\(--dims-space-3\) var\(--dims-space-4\);/s
    );
    expect(baseCss).toMatch(/\.dims-card\s*\{[^}]*border-radius:\s*var\(--dims-radius-card\);/s);
    for (const source of [
      homePage,
      noteList,
      noteTypeList,
      importScreen,
      noteEditor,
      noteTypeEditor
    ]) {
      expect(source).toContain('var(--dims-page-pad-x)');
    }
    expect(settings).toContain('class="dims-page settings-page"');
    expect(homePage).toMatch(
      /\.home-page\s*\{[^}]*max-width:\s*calc\(var\(--dims-page-w\) \+ var\(--dims-page-pad-x\) \* 2\);/s
    );
    expect(homePage).toMatch(
      /\.today-card\s*\{[^}]*border-radius:\s*var\(--dims-radius-summary\);/s
    );
    expect(noteList).toMatch(
      /\.notes-screen\s*\{[^}]*width:\s*min\(100%,\s*calc\(var\(--dims-page-w\) \+ var\(--dims-page-pad-x\) \* 2\)\);/s
    );
    expect(importScreen).toContain('var(--dims-page-pad-x)');
    expect(noteTypeList).toContain('var(--dims-page-pad-x)');
    expect(noteEditor).toMatch(
      /\.editor:not\(\.panel\)\s*\{[^}]*max-width:\s*calc\(var\(--dims-page-w\) \+ var\(--dims-page-pad-x\) \* 2\);/s
    );
    expect(noteTypeEditor).toMatch(
      /\.editor-page\s*\{[^}]*max-width:\s*calc\(var\(--dims-page-w\) \+ var\(--dims-page-pad-x\) \* 2\);/s
    );

    expect(deckTable).toMatch(/\.deck-table\s*\{[^}]*border-radius:\s*var\(--dims-radius-card\);/s);
    expect(deckTable).toMatch(
      /\.deck-table thead th\s*\{[^}]*height:\s*var\(--dims-table-header-h\);[^}]*font-size:\s*var\(--dims-table-header-font-size\);[^}]*font-weight:\s*var\(--dims-table-header-font-weight\);[^}]*background:\s*var\(--dims-table-header-bg\);[^}]*border-bottom:\s*var\(--dims-table-divider-width\) solid var\(--dims-table-divider-color\);/s
    );
    expect(deckTable).toMatch(/\.deck-row > \*\s*\{[^}]*height:\s*var\(--dims-table-row-h\);/s);

    expect(noteTable).toMatch(/\.table-wrap\s*\{[^}]*border-radius:\s*var\(--dims-radius-card\);/s);
    expect(noteTable).toMatch(/table\s*\{[^}]*min-width:\s*936px;/s);
    expect(noteTable).toMatch(
      /thead th\s*\{[^}]*height:\s*var\(--dims-table-header-h\);[^}]*background:\s*var\(--dims-table-header-bg\);[^}]*font-size:\s*var\(--dims-table-header-font-size\);[^}]*font-weight:\s*var\(--dims-table-header-font-weight\);/s
    );
    expect(noteTable).toMatch(
      /tbody tr\[data-note-row\]\s*\{[^}]*height:\s*var\(--note-row-height,\s*var\(--dims-table-row-h-note\)\);/s
    );
    expect(noteTable).toMatch(
      /th,\s*td\s*\{[^}]*padding:\s*var\(--dims-table-cell-pad-y\) var\(--dims-table-cell-pad-x\);[^}]*border-bottom:\s*var\(--dims-table-divider-width\) solid var\(--dims-table-divider-color\);/s
    );
    expect(virtual).toContain('export const NOTE_TABLE_ROW_HEIGHT = 84;');

    expect(noteTypeFieldTable).toMatch(
      /th\s*\{[^}]*height:\s*var\(--dims-table-header-h-compact\);[^}]*background:\s*var\(--dims-table-header-bg\);[^}]*font-size:\s*var\(--dims-table-header-font-size\);/s
    );
    expect(noteTypeFieldTable).toMatch(
      /@media \(min-width: 768px\)[\s\S]*tbody tr\s*\{[^}]*height:\s*var\(--dims-table-row-h-compact\);/s
    );
    expect(noteTypeFieldTable).toContain('<div class="field-table-wrap dims-card">');

    expect(noteTypeList).toMatch(
      /\.type-icon\s*\{[^}]*border-radius:\s*var\(--dims-radius-card\);/s
    );
    expect(generalSettings).toMatch(/\.card\s*\{[^}]*border-radius:\s*var\(--dims-radius-card\);/s);
    expect(notePreview).toMatch(
      /\.preview-card\s*\{[^}]*border-radius:\s*var\(--dims-radius-card\);/s
    );
    expect(notePreview).toMatch(
      /\.generated-panel\s*\{[^}]*border-radius:\s*var\(--dims-radius-card\);/s
    );
    expect(notePreview).toMatch(
      /\.preview-panel\s*\{[^}]*border-radius:\s*var\(--dims-radius-lg\);/s
    );
  });
});
describe('Figma tabs, badges, toast and navigation (H 2절, J 10절)', () => {
  it('defines the shared tabs, badge and toast tokens', () => {
    expect(tokensCss).toContain('--dims-tabs-underline-h: 46px;');
    expect(tokensCss).toContain('--dims-tabs-underline-h-compact: 39px;');
    expect(tokensCss).toContain('--dims-tabs-underline-h-code: 36px;');
    expect(tokensCss).toContain('--dims-tabs-underline-h-phone: 40px;');
    expect(tokensCss).toContain('--dims-tabs-underline-indicator: 3px;');
    expect(tokensCss).toContain('--dims-tabs-underline-indicator-compact: 2px;');
    expect(tokensCss).toContain('--dims-tabs-segmented-h: 34px;');
    expect(tokensCss).toContain('--dims-tabs-segmented-pad: 4px;');
    expect(tokensCss).toContain('--dims-tabs-segmented-item-h: 26px;');
    expect(tokensCss).toContain('--dims-badge-h: 22px;');
    expect(tokensCss).toContain('--dims-badge-radius: 4px;');
    expect(tokensCss).toContain('--dims-badge-sm-size: 18px;');
    expect(tokensCss).toContain('--dims-status-pill-h: 24px;');
    expect(tokensCss).toContain('--dims-status-pill-radius: 999px;');
    expect(tokensCss).toContain('--dims-toast-radius: 8px;');
    expect(tokensCss).toContain('--dims-toast-pad-x: 16px;');
    expect(tokensCss).toContain('--dims-toast-pad-y: 12px;');
    expect(tokensCss).toContain('--dims-toast-font-size: 13px;');
  });

  it('uses the shared Tabs component across settings, notes, editors and code tabs', () => {
    expect(settings).toContain("import Tabs from '../components/Tabs.svelte';");
    expect(settings).toContain('<Tabs');
    expect(noteList).toContain("import Tabs from '../components/Tabs.svelte';");
    expect(noteList).toContain('<Tabs');
    expect(noteTypeEditor).toContain("import Tabs from '../components/Tabs.svelte';");
    expect(noteTypeEditor).toContain('<Tabs');
    expect(htmlCssEditor).toContain("import Tabs from '../components/Tabs.svelte';");
    expect(htmlCssEditor).toContain('<Tabs');
    expect(noteEditor).toContain("import Tabs from '../components/Tabs.svelte';");
    expect(noteEditor).toContain('<Tabs');
    expect(noteEditorHeader).toContain("import Tabs from '../components/Tabs.svelte';");
    expect(noteEditorHeader).toContain('<Tabs');
    expect(tabs).toContain("role={semantics === 'tabs' ? 'tablist' : undefined}");
    expect(tabs).toContain("role={semantics === 'tabs' ? 'tab' : undefined}");
    expect(tabs).toContain('aria-selected=');
    expect(tabs).toContain('aria-pressed=');
    expect(tabs).toContain(
      "aria-current={semantics === 'page' ? (selected ? 'page' : undefined) : undefined}"
    );
    expect(tabs).toContain('ArrowRight');
    expect(tabs).toContain('ArrowLeft');
    expect(tabs).toContain('Home');
    expect(tabs).toContain('End');
    expect(tabs).toMatch(
      /\.underline\.code button\s*\{[^}]*border-bottom-width:\s*var\(--dims-tabs-underline-indicator-compact\);/s
    );
    expect(tabs).toMatch(/\.underline\s*\{[^}]*border-bottom:\s*1px solid var\(--dims-line\);/s);
    expect(tabs).toMatch(/\.segmented\s*\{[^}]*background:\s*var\(--dims-soft\);/s);
    expect(tabs).toMatch(
      /\.segmented button\.active\s*\{[^}]*background:\s*var\(--dims-paper\);[^}]*box-shadow:\s*var\(--dims-shadow-control\);/s
    );
    expect(noteList).toContain('semantics="pressed"');
    expect(noteTypeEditor).toContain('semantics="page"');
    expect(htmlCssEditor).toContain('size="code"');
    expect(htmlCssEditor).toContain('ariaLabel="템플릿 코드 종류"');
    expect(noteList).not.toContain('aria-pressed={filters.tab');
  });

  it('uses shared badges and StatusPill for counts and status chips', () => {
    expect(badge).toMatch(
      /\.badge\s*\{[^}]*height:\s*var\(--dims-badge-h\);[^}]*border-radius:\s*var\(--dims-badge-radius\);/s
    );
    expect(badge).toMatch(/\.small\s*\{[^}]*height:\s*var\(--dims-badge-sm-size\);/s);
    expect(badge).toMatch(/\.round\s*\{[^}]*border-radius:\s*999px;/s);
    expect(appNav).toContain("import Badge from './Badge.svelte';");
    expect(appNav).toContain('<Badge label={badgeText} tone="active" small />');
    expect(noteCardList).toContain("import StatusPill from '../components/StatusPill.svelte';");
    expect(noteCardList).toContain('<StatusPill');
    expect(statusPill).toMatch(
      /\.pill\s*\{[^}]*height:\s*var\(--dims-status-pill-h\);[^}]*padding:\s*0 var\(--dims-status-pill-pad-x\);[^}]*border-radius:\s*var\(--dims-status-pill-radius\);/s
    );
    expect(importScreen).toContain('<Badge label="온라인 전용" />');
    expect(read('import/ImportMappingSection.svelte')).toContain('class="auto-badge"');
    expect(noteTypeList).toContain('<Badge label="보관됨" />');
  });

  it('pins the toast bottom-right and keeps phone clear of the bottom tabs', () => {
    expect(toast).toMatch(
      /\.toasts\s*\{[^}]*right:\s*24px;[^}]*bottom:\s*20px;[^}]*max-width:\s*calc\(100vw - 48px\);/s
    );
    expect(toast).toMatch(
      /\.toast\s*\{[^}]*padding:\s*var\(--dims-toast-pad-y\) var\(--dims-toast-pad-x\);[^}]*border-radius:\s*var\(--dims-toast-radius\);[^}]*background:\s*var\(--dims-ink\);[^}]*box-shadow:\s*var\(--dims-shadow-popover\);/s
    );
    expect(toast).toContain('aria-label="알림 닫기"');
    expect(toast).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.toasts\s*\{[^}]*right:\s*16px;[^}]*bottom:\s*calc\(76px \+ env\(safe-area-inset-bottom\)\);/s
    );
    expect(toast).toMatch(
      /:global\(html\[data-device='phone'\]\) \.toasts\s*\{[^}]*bottom:\s*calc\(76px \+ env\(safe-area-inset-bottom\)\);/s
    );
  });

  it('uses --dims-line for navigation dividers and aligns sidebar/bottom tab metrics', () => {
    expect(appNav).toMatch(
      /\.sidebar\s*\{[^}]*padding:\s*var\(--dims-space-2\) 14px;[^}]*border-right:\s*1px solid var\(--dims-line\);/s
    );
    expect(appNav).toMatch(/\.status-block\s*\{[^}]*border-top:\s*1px solid var\(--dims-line\);/s);
    expect(appNav).toMatch(/\.bottom\s*\{[^}]*border-top:\s*1px solid var\(--dims-line\);/s);
    expect(appNav).toMatch(
      /\.links a\s*\{[^}]*min-height:\s*42px;[^}]*border-radius:\s*var\(--dims-radius\);/s
    );
    expect(appNav).toMatch(
      /\.tabs a\.active\s*\{[^}]*color:\s*var\(--dims-ink\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(appNav).not.toContain('border-top: 1px solid var(--dims-border)');
    expect(appNav).not.toContain('border-right: 1px solid var(--dims-border)');
    expect(importScreen).not.toContain('background: var(--dims-border)');
  });
});

describe('design final B: detail, import, settings, note types and phone fixes (H 2절, J 10절)', () => {
  it('defines the shared tint surface token and Select filter variant', () => {
    expect(tokensCss).toContain('--dims-surface-tint: #f9f9fa;');
    expect(tokensCss).toMatch(/:root\[data-theme='dark'\][\s\S]*--dims-surface-tint:\s*#18181b;/);
    const select = read('components/Select.svelte');
    expect(select).toContain("type SelectSize = 'compact' | 'standard' | 'filter';");
    expect(select).toMatch(
      /\.filter select\s*\{[^}]*height:\s*var\(--dims-field-filter-h\);[^}]*padding:\s*0 var\(--dims-select-standard-pad-x\);[^}]*font-size:\s*var\(--dims-select-standard-font-size\);/s
    );
    expect(select).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.filter select\s*\{[^}]*height:\s*var\(--dims-field-h\);/s
    );
    expect(select).toMatch(
      /:global\(html\[data-device='phone'\]\) \.filter select\s*\{[^}]*height:\s*var\(--dims-field-h\);/s
    );
    expect(read('notetypes/BlockTemplateToolbar.svelte')).toMatch(
      /<Select[\s\S]*?size="filter"[\s\S]*?aria-label="템플릿 선택"/
    );
  });

  it('aligns detail, editor, panel titles and field labels', () => {
    expect(noteEditorHeader).toMatch(
      /\.editor-header\.panel h1\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
    expect(noteEditor).toMatch(
      /\.field-label\s*\{[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);[^}]*line-height:\s*var\(--dims-leading-normal\);/s
    );
    expect(read('notes/NoteEditorPreview.svelte')).toMatch(
      /\.panel-title\s*\{[^}]*font-size:\s*var\(--dims-text-md\);[^}]*font-weight:\s*700;[^}]*line-height:\s*1\.45;/s
    );
  });

  it('matches the P06 import bands, dropzone and result title sizes', () => {
    expect(importScreen).toMatch(
      /\.steps\s*\{[^}]*height:\s*70px;[^}]*background:\s*var\(--dims-surface-tint\);/s
    );
    expect(importScreen).toMatch(/\.steps li\s*\{[^}]*font-size:\s*var\(--dims-text-14\);/s);
    expect(read('import/ImportFileStep.svelte')).toMatch(
      /\.dropzone\s*\{[^}]*min-height:\s*284px;[^}]*background:\s*var\(--dims-surface-tint\);/s
    );
    for (const file of ['import/ImportPreviewStep.svelte', 'import/ImportResultStep.svelte']) {
      expect(read(file)).toMatch(
        /\.totals\s*\{[^}]*height:\s*92px;[^}]*background:\s*var\(--dims-surface-tint\);/s
      );
    }
    expect(read('import/ImportResultStep.svelte')).toMatch(
      /\.result-hero h2\s*\{[^}]*font-size:\s*var\(--dims-text-22\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
  });

  it('aligns P07 section titles, row labels and the devices summary tint', () => {
    expect(generalSettingsSection).toMatch(
      /\.section-intro h2\s*\{[^}]*font-size:\s*var\(--dims-text-16\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(generalSettingsSection).toMatch(
      /\.row-desc strong\s*\{[^}]*font-size:\s*var\(--dims-text-14\);/s
    );
    expect(devicesSection).toMatch(
      /\.section-intro h2\s*\{[^}]*font-size:\s*var\(--dims-text-16\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(devicesSection).toMatch(
      /\.device-summary\s*\{[^}]*background:\s*var\(--dims-surface-tint\);/s
    );
  });

  it('keeps P09 card, field table usage and template select specs', () => {
    expect(noteTypeList).toMatch(
      /\.type-card\s*\{[^}]*min-height:\s*104px;[^}]*padding:\s*var\(--dims-space-2\);/s
    );
    expect(noteTypeList).toMatch(
      /\.title-line h3\s*\{[^}]*font-size:\s*var\(--dims-text-16\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(noteTypeFieldTable).toMatch(
      /<div class="name-cell">[\s\S]*?\{#if usage\}<span class="field-usage[^>]*>[\s\S]*?<\/div>\s*<\/td>/s
    );
    expect(noteTypeFieldTable).toMatch(
      /@media \(min-width: 768px\) and \(max-width: 1023px\)[\s\S]*th:nth-child\(3\),[\s\S]*width:\s*104px;/s
    );
  });

  it('keeps phone touch targets and deck table row height honest', () => {
    expect(homePage).toMatch(
      /@media \(max-width: 767px\)[\s\S]*\.section-head :global\(\.btn\)\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    expect(homePage).toMatch(
      /:global\(html\[data-device='phone'\]\) \.section-head :global\(\.btn\)\s*\{[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
    const deckTable = read('components/DeckTable.svelte');
    expect(deckTable).toMatch(
      /\.deck-table \.group-row > \*,\s*\.deck-table \.deck-row > \*\s*\{[^}]*height:\s*50px;[^}]*padding-top:\s*0;[^}]*padding-bottom:\s*0;/s
    );
    expect(noteEditorHeader).toMatch(
      /\.study-head-cancel\s*\{[^}]*min-width:\s*var\(--dims-field-h\);[^}]*min-height:\s*var\(--dims-field-h\);/s
    );
  });
});

describe('Figma design final A (H 2절, J 10절)', () => {
  const appNavSource = appNav;
  const emptyState = read('components/EmptyState.svelte');
  const mobileHeader = read('components/MobileHeader.svelte');
  const loginPage = read('../../routes/login/+page.svelte');
  const layout = read('../../routes/+layout.svelte');
  const studyHeader = read('components/StudyHeader.svelte');
  const studyScreen = read('components/StudyScreen.svelte');
  const studyCard = read('components/StudyCard.svelte');
  const studyCompletion = read('components/StudyCompletion.svelte');

  it('defines the summary radius, metric leading and Medium table header tokens', () => {
    expect(tokensCss).toContain('--dims-radius-summary: 16px;');
    expect(tokensCss).toContain('--dims-leading-metric: 1.2;');
    expect(tokensCss).toContain('--dims-table-header-font-weight: 500;');
    expect(deckTableSource()).toContain('font-weight: var(--dims-table-header-font-weight);');
  });

  function deckTableSource(): string {
    return read('components/DeckTable.svelte');
  }

  it('inverts sidebar/body surfaces and keeps phone header/tab paper', () => {
    expect(baseCss).toMatch(/body\s*\{[^}]*background:\s*var\(--dims-paper\);/s);
    expect(layout).toMatch(/\.app\s*\{[^}]*background:\s*var\(--dims-paper\);/s);
    expect(mobileHeader).toMatch(/\.mobile-header\s*\{[^}]*background:\s*var\(--dims-paper\);/s);
    expect(appNavSource).toMatch(/\.sidebar\s*\{[^}]*background:\s*var\(--dims-canvas\);/s);
    expect(appNavSource).toMatch(/\.bottom\s*\{[^}]*background:\s*var\(--dims-paper\);/s);
    expect(loginPage).toMatch(/\.login-shell\s*\{[^}]*background:\s*var\(--dims-canvas\);/s);
    expect(studyScreen).toMatch(/\.study-shell\s*\{[^}]*background:\s*var\(--dims-canvas\);/s);
    expect(studyHeader).toMatch(/\.study-header\s*\{[^}]*background:\s*var\(--dims-paper\);/s);
  });

  it('aligns sidebar, status block and note badges with Figma', () => {
    expect(appNavSource).toMatch(
      /\.sidebar\s*\{[^}]*padding:\s*var\(--dims-space-2\) 14px;[^}]*border-right:\s*1px solid var\(--dims-line\);[^}]*background:\s*var\(--dims-canvas\);/s
    );
    expect(appNavSource).toMatch(
      /\.cta\s*\{[^}]*justify-content:\s*center;[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(appNavSource).toMatch(/\.links\s*\{[^}]*gap:\s*6px;/s);
    expect(appNavSource).toMatch(
      /\.links a\s*\{[^}]*min-height:\s*42px;[^}]*border-radius:\s*var\(--dims-radius\);[^}]*color:\s*var\(--dims-body\);[^}]*font-size:\s*var\(--dims-text-md\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
    expect(appNavSource).toMatch(
      /\.links a\.active\s*\{[^}]*background:\s*var\(--dims-active\);[^}]*color:\s*var\(--dims-ink\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(appNavSource).toMatch(
      /:global\(\.sidebar \.links \.badge\)\s*\{[^}]*min-width:\s*24px;[^}]*height:\s*22px;[^}]*border-radius:\s*var\(--dims-radius\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(appNavSource).toMatch(
      /:global\(\.bottom \.tabs \.badge\)\s*\{[^}]*min-width:\s*17px;[^}]*height:\s*17px;[^}]*border-radius:\s*var\(--dims-radius\);/s
    );
    expect(appNavSource).toMatch(
      /\.tabs a\.active\s*\{[^}]*color:\s*var\(--dims-ink\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(appNavSource).toContain('<Icon name={item.icon} size={21} />');
    expect(appNavSource).toMatch(
      /\.status-block\s*\{[^}]*height:\s*76px;[^}]*margin:\s*0 7px 0 8px;[^}]*border-top:\s*1px solid var\(--dims-line\);/s
    );
    const statusBar = read('components/StatusBar.svelte');
    expect(statusBar).toMatch(
      /\.sidebar \.title\s*\{[^}]*font-size:\s*var\(--dims-text-sm\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
    expect(statusBar).toMatch(
      /\.meta\s*\{[^}]*font-size:\s*var\(--dims-text-xs\);[^}]*font-weight:\s*var\(--dims-font-weight-regular\);/s
    );
  });

  it('aligns home summary, empty state and login card with Figma', () => {
    expect(homePage).toMatch(
      /\.today-card\s*\{[^}]*border-radius:\s*var\(--dims-radius-summary\);/s
    );
    expect(homePage).toMatch(
      /\.today-date\s*\{[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-regular\);/s
    );
    expect(homePage).toMatch(
      /\.metric::before\s*\{[^}]*top:\s*33px;[^}]*width:\s*1px;[^}]*height:\s*62px;[^}]*background:\s*var\(--dims-border-control\);/s
    );
    expect(homePage).toMatch(
      /\.metric-label\s*\{[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
    expect(homePage).toMatch(
      /\.metric-value strong\s*\{[^}]*font-size:\s*var\(--dims-text-28\);[^}]*line-height:\s*var\(--dims-leading-metric\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(homePage).toMatch(
      /\.unit\s*\{[^}]*font-size:\s*var\(--dims-text-md\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
    expect(emptyState).toMatch(/\.empty\s*\{[^}]*padding:\s*64px var\(--dims-space-2\);/s);
    expect(emptyState).toMatch(
      /h3\s*\{[^}]*font-size:\s*var\(--dims-text-lg\);[^}]*line-height:\s*var\(--dims-leading-snug\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);/s
    );
    expect(emptyState).toMatch(
      /p\s*\{[^}]*font-size:\s*var\(--dims-text-14\);[^}]*line-height:\s*var\(--dims-leading-normal\);/s
    );
    expect(emptyState).toMatch(
      /\.action\s*\{[^}]*gap:\s*10px;[^}]*margin-top:\s*var\(--dims-space-2\);/s
    );
    expect(homePage).toMatch(
      /:global\(\.empty-card \.action \.btn\)\s*\{[^}]*min-width:\s*102px;/s
    );
    expect(homePage).toMatch(/\.empty-card \.secondary-link\s*\{[^}]*min-width:\s*105px;/s);
    expect(loginPage).toMatch(/\.login-card\s*\{[^}]*padding:\s*40px 36px 36px;/s);
    expect(loginPage).toMatch(/\.brand-desktop\s*\{[^}]*gap:\s*12px;/s);
    expect(loginPage).toMatch(/\.brand-sub\s*\{[^}]*font-size:\s*var\(--dims-text-14\);/s);
  });

  it('aligns study header/area/card and completion title with Figma', () => {
    expect(studyHeader).toMatch(/\.study-header\s*\{[^}]*background:\s*var\(--dims-paper\);/s);
    expect(studyScreen).toMatch(/\.study-main\s*\{[^}]*padding:\s*74px 0 2rem;/s);
    expect(studyCard).toMatch(/\.card-area\s*\{[^}]*min-height:\s*480px;/s);
    expect(studyCompletion).toMatch(
      /h1\s*\{[^}]*font-size:\s*var\(--dims-text-26\);[^}]*font-weight:\s*var\(--dims-font-weight-bold\);[^}]*line-height:\s*var\(--dims-leading-snug\);/s
    );
  });

  it('uses shared Button/Select filter specs on the note list', () => {
    expect(noteList).toMatch(/<a class="primary" href=\{resolve\('\/\(local\)\/notes\/new'\)\}>/);
    expect(noteList).toMatch(/\.head-actions \.primary\s*\{[^}]*min-width:\s*116px;/s);
    expect(noteList).toMatch(
      /\.primary\s*\{[^}]*min-height:\s*var\(--dims-button-h\);[^}]*padding:\s*0 var\(--dims-button-pad-x\);[^}]*border-radius:\s*var\(--dims-button-radius\);[^}]*font-size:\s*var\(--dims-button-font-size\);[^}]*font-weight:\s*var\(--dims-button-font-weight\);[^}]*line-height:\s*var\(--dims-button-line-height\);[^}]*letter-spacing:\s*var\(--dims-button-letter-spacing\);/s
    );
    expect(noteFilters).toMatch(/class="chip-select"\s*size="filter"/);
    expect(noteFilters.match(/size="filter"/g)?.length).toBe(3);
    expect(selectComponent).toMatch(
      /\.filter select\s*\{[^}]*height:\s*var\(--dims-field-filter-h\);/s
    );
    expect(noteFilters).toMatch(
      /\.filter-button\s*\{[^}]*min-width:\s*127px;[^}]*font-size:\s*var\(--dims-text-14\);[^}]*font-weight:\s*var\(--dims-font-weight-medium\);/s
    );
  });
});

describe('Figma Alert Banner tones (H 2절, J 10절)', () => {
  const alertBanner = read('components/AlertBanner.svelte');
  const onlineRequired = read('components/OnlineRequired.svelte');
  const layout = read('../../routes/+layout.svelte');

  it('uses the banner tokens for geometry, typography and 3 tones without color-mix borders', () => {
    expect(alertBanner).not.toContain('color-mix');
    expect(onlineRequired).not.toContain('color-mix');
    expect(alertBanner).toMatch(
      /\.banner\s*\{[^}]*min-height:\s*var\(--dims-banner-min-h\);[^}]*padding:\s*var\(--dims-banner-pad-y\) var\(--dims-banner-pad-x\);[^}]*border-radius:\s*var\(--dims-banner-radius\);[^}]*font-size:\s*var\(--dims-banner-font-size\);[^}]*font-weight:\s*var\(--dims-banner-font-weight\);[^}]*line-height:\s*var\(--dims-banner-line-height\);/s
    );
    expect(alertBanner).toMatch(
      /\.banner\.warning,\s*\.banner\.alert\s*\{[^}]*background:\s*var\(--dims-banner-warning-bg\);[^}]*border-color:\s*var\(--dims-banner-warning-border\);[^}]*color:\s*var\(--dims-banner-warning-color\);/s
    );
    expect(alertBanner).toMatch(
      /\.banner\.neutral,\s*\.banner\.success\s*\{[^}]*background:\s*var\(--dims-banner-neutral-bg\);[^}]*border-color:\s*var\(--dims-banner-neutral-border\);[^}]*color:\s*var\(--dims-banner-neutral-color\);/s
    );
    expect(alertBanner).toMatch(
      /\.banner\.action\s*\{[^}]*background:\s*var\(--dims-banner-action-bg\);[^}]*border:\s*0;[^}]*color:\s*var\(--dims-banner-action-color\);/s
    );
    expect(alertBanner).toContain("role={tone === 'alert' ? 'alert' : 'status'}");
    expect(alertBanner).toMatch(
      /font-size:\s*var\(--dims-banner-action-font-size\);[^}]*font-weight:\s*var\(--dims-banner-action-font-weight\);[^}]*line-height:\s*var\(--dims-banner-action-line-height\);/s
    );
    expect(alertBanner).toContain('flex-wrap: wrap;');
    expect(alertBanner).toMatch(
      /:global\(html\[data-device='phone'\]\) \.banner-action :global\(button\)::after/s
    );
  });

  it('aligns the C7 mobile offline strip and layout banner actions with the warning tone', () => {
    expect(onlineRequired).toMatch(
      /\.offline-strip\s*\{[^}]*min-height:\s*var\(--dims-banner-min-h\);[^}]*padding:\s*var\(--dims-banner-pad-y\) var\(--dims-banner-pad-x\);[^}]*border:\s*1px solid var\(--dims-banner-warning-border\);[^}]*border-radius:\s*var\(--dims-banner-radius\);[^}]*background:\s*var\(--dims-banner-warning-bg\);[^}]*color:\s*var\(--dims-banner-warning-color\);[^}]*font-size:\s*var\(--dims-banner-font-size\);[^}]*font-weight:\s*var\(--dims-banner-font-weight\);[^}]*line-height:\s*var\(--dims-banner-line-height\);/s
    );
    expect(onlineRequired).toContain('role="status" aria-live="polite"');
    expect(layout).toMatch(
      /\.banner-link\s*\{[^}]*font-size:\s*var\(--dims-banner-action-font-size\);[^}]*font-weight:\s*var\(--dims-banner-action-font-weight\);[^}]*line-height:\s*var\(--dims-banner-action-line-height\);/s
    );
    expect(layout).toMatch(
      /\.banner-button\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*font-size:\s*var\(--dims-banner-action-font-size\);[^}]*font-weight:\s*var\(--dims-banner-action-font-weight\);[^}]*line-height:\s*var\(--dims-banner-action-line-height\);/s
    );
  });
});
