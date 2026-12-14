/**
 * Typed-answer diff (docs/D 3절).
 *
 * Compares the trimmed answer and input character by character (longest common
 * subsequence) and marks matches, mistakes and missed characters. The result is
 * advisory only: the learner still chooses Again/Hard/Good/Easy.
 */
import { escapeHtml } from './escape.js';

export type TypeDiffKind = 'good' | 'bad' | 'missed';

export interface TypeDiffResult {
  html: string;
  good: number;
  bad: number;
  missed: number;
}

interface DiffRun {
  kind: TypeDiffKind;
  text: string;
}

/** Above this many code points the DP table is skipped to bound memory use. */
const MAX_DP_LENGTH = 1000;

export interface TypeDiffRun {
  kind: TypeDiffKind;
  text: string;
}

/** Run list for UI rendering without re-parsing the HTML string. */
export function typedDiffRuns(typed: string, answer: string): TypeDiffRun[] {
  const typedChars = Array.from(typed.trim());
  const answerChars = Array.from(answer.trim());
  const runs =
    typedChars.length > MAX_DP_LENGTH || answerChars.length > MAX_DP_LENGTH
      ? linearRuns(typedChars, answerChars)
      : lcsRuns(typedChars, answerChars);
  return runs.map((run) => ({ kind: run.kind, text: run.text }));
}

export function diffTypedAnswer(typed: string, answer: string): TypeDiffResult {
  const typedChars = Array.from(typed.trim());
  const answerChars = Array.from(answer.trim());

  const runs =
    typedChars.length > MAX_DP_LENGTH || answerChars.length > MAX_DP_LENGTH
      ? linearRuns(typedChars, answerChars)
      : lcsRuns(typedChars, answerChars);

  let good = 0;
  let bad = 0;
  let missed = 0;
  for (const run of runs) {
    if (run.kind === 'good') good += run.text.length;
    else if (run.kind === 'bad') bad += run.text.length;
    else missed += run.text.length;
  }

  const html = runs
    .map((run) => `<span class="${CLASS_NAMES[run.kind]}">${escapeHtml(run.text)}</span>`)
    .join('');

  return { html, good, bad, missed };
}

const CLASS_NAMES: Record<TypeDiffKind, string> = {
  good: 'typeGood',
  bad: 'typeBad',
  missed: 'typeMissed'
};

function lcsRuns(typed: readonly string[], answer: readonly string[]): DiffRun[] {
  const rows = typed.length + 1;
  const columns = answer.length + 1;
  /** `table[i][j]` = LCS length of typed[i:] and answer[j:]. */
  const table: Int32Array[] = Array.from({ length: rows }, () => new Int32Array(columns));

  for (let i = typed.length - 1; i >= 0; i -= 1) {
    for (let j = answer.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        typed[i] === answer[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const runs: DiffRun[] = [];
  let i = 0;
  let j = 0;

  while (i < typed.length || j < answer.length) {
    if (i < typed.length && j < answer.length && typed[i] === answer[j]) {
      pushRun(runs, 'good', answer[j]);
      i += 1;
      j += 1;
    } else if (i < typed.length && (j === answer.length || table[i + 1][j] >= table[i][j + 1])) {
      pushRun(runs, 'bad', typed[i]);
      i += 1;
    } else {
      pushRun(runs, 'missed', answer[j]);
      j += 1;
    }
  }

  return runs;
}

function linearRuns(typed: readonly string[], answer: readonly string[]): DiffRun[] {
  const runs: DiffRun[] = [];
  const length = Math.max(typed.length, answer.length);

  for (let index = 0; index < length; index += 1) {
    const typedChar = typed[index];
    const answerChar = answer[index];
    if (typedChar === answerChar) {
      if (typedChar !== undefined) pushRun(runs, 'good', typedChar);
    } else {
      if (typedChar !== undefined) pushRun(runs, 'bad', typedChar);
      if (answerChar !== undefined) pushRun(runs, 'missed', answerChar);
    }
  }

  return runs;
}

function pushRun(runs: DiffRun[], kind: TypeDiffKind, char: string): void {
  const last = runs[runs.length - 1];
  if (last && last.kind === kind) {
    last.text += char;
    return;
  }
  runs.push({ kind, text: char });
}
