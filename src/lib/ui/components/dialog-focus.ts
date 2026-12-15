/**
 * Shared modal/dialog focus rules (H 2절 접근성, J 9절):
 * initial focus, Tab trapping and restoring the previous focus on close.
 */
export const DIALOG_FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function dialogFocusableElements(root: HTMLElement | null | undefined): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR)].filter((element) => {
    if (element.getAttribute('aria-hidden') === 'true') return false;
    if (element.getAttribute('type') === 'hidden') return false;
    if (element.hasAttribute('hidden')) return false;
    if (element.closest('[inert], [hidden]')) return false;
    return !(element as HTMLButtonElement).disabled;
  });
}

export function trapDialogTab(event: KeyboardEvent, root: HTMLElement | null | undefined): void {
  if (event.key !== 'Tab' || !root) return;
  const focusable = dialogFocusableElements(root);
  if (focusable.length === 0) {
    event.preventDefault();
    root.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = typeof document === 'undefined' ? null : document.activeElement;
  if (!active || !root.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (active === root) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

export interface DialogFocusOptions {
  initialFocus?: (dialog: HTMLElement) => HTMLElement | null | undefined;
  onEscape?: () => void;
}

/**
 * Svelte action for `{#if open}` dialogs. Captures the focused element on
 * mount, moves focus inside, traps Tab and restores focus on destroy.
 */
export function dialogFocus(node: HTMLElement, options: DialogFocusOptions = {}) {
  let current = options;
  const previous =
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);

  function onKeydown(event: KeyboardEvent): void {
    if (!node.isConnected) return;
    if (event.key === 'Escape') {
      if (current.onEscape) {
        event.preventDefault();
        current.onEscape();
      }
      return;
    }
    if (event.key === 'Tab') trapDialogTab(event, node);
  }

  window.addEventListener('keydown', onKeydown);
  queueMicrotask(() => {
    if (!node.isConnected) return;
    const target = current.initialFocus?.(node) ?? dialogFocusableElements(node)[0] ?? node;
    if (target === node && !node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
    if (typeof target.focus === 'function') target.focus();
  });

  return {
    update(next: DialogFocusOptions) {
      current = next;
    },
    destroy() {
      window.removeEventListener('keydown', onKeydown);
      if (previous && typeof previous.focus === 'function') previous.focus();
    }
  };
}
