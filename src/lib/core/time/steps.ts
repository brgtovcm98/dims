/**
 * Parses the settings learning-step strings ("1m 10m") into ts-fsrs StepUnit
 * values (C 2절, I 1절 time/steps.ts).
 */

const STEP_PATTERN = /^\d+(?:\.\d+)?(?:m|h|d)$/;

export function parseSteps(input: string): string[] {
  const steps = input
    .trim()
    .split(/\s+/)
    .filter((step) => step.length > 0);

  for (const step of steps) {
    if (!STEP_PATTERN.test(step)) {
      throw new Error(`invalid learning step: ${step}`);
    }
  }

  return steps;
}
