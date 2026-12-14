/**
 * Study keyboard mapping (G 1절, H P03, J 8절).
 *
 * Pure so the 300 ms reveal guard and the typed-input exception are testable
 * without a DOM.
 */
export type StudyAction =
  | 'reveal'
  | 'again'
  | 'hard'
  | 'good'
  | 'easy'
  | 'undo'
  | 'edit'
  | 'bury-card'
  | 'bury-note'
  | 'suspend';

export interface StudyKeyState {
  revealed: boolean;
  /** The typed-answer input owns focus. */
  inputFocused: boolean;
  /** Time since the answer was revealed. */
  msSinceReveal: number;
  dialogOpen?: boolean;
}

export const REVEAL_INPUT_GUARD_MS = 300;

export function resolveStudyKey(
  event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    isComposing?: boolean;
    repeat?: boolean;
  },
  state: StudyKeyState
): StudyAction | null {
  if (event.isComposing || event.altKey || state.dialogOpen) return null;

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    // Leave native text undo alone while a text input has focus.
    return state.inputFocused ? null : 'undo';
  }
  if (event.ctrlKey || event.metaKey) return null;

  if (event.key === 'Enter') {
    return state.revealed ? null : 'reveal';
  }
  if (event.key === ' ') {
    if (state.inputFocused) return null;
    return state.revealed ? 'good' : 'reveal';
  }

  if (state.inputFocused) return null;

  if (event.key === 'e' || event.key === 'E') return 'edit';
  if (event.key === '-') return 'bury-card';
  if (event.key === '=') return 'bury-note';
  if (event.key === '@') return 'suspend';

  if (!state.revealed) return null;
  if (state.msSinceReveal < REVEAL_INPUT_GUARD_MS) return null;

  switch (event.key) {
    case '1':
      return 'again';
    case '2':
      return 'hard';
    case '3':
      return 'good';
    case '4':
      return 'easy';
    default:
      return null;
  }
}
