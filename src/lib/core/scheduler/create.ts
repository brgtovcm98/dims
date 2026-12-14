/**
 * ts-fsrs 6 declarative scheduler (C 2절, I 3절).
 *
 * The definition (model + chrono + middleware) is created once per process.
 * `createScheduler` builds an independent instance for a settings row; callers
 * should cache it by `settings.updated_at`.
 */
import {
  dateChrono,
  defineScheduler,
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
  type StepUnit
} from 'ts-fsrs';
import { FSRS7_DEFAULT_WEIGHTS, FSRS7Model } from 'ts-fsrs/models/fsrs-7';
import { parseSteps } from '../time/steps.js';

export interface SchedulerSettings {
  desiredRetention: number;
  learningSteps: string;
  relearningSteps: string;
  maximumInterval: number;
  enableFuzz: boolean;
  weights?: readonly number[] | null;
}

const definition = defineScheduler({
  model: FSRS7Model,
  chrono: dateChrono
}).use(
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerStatsMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware
);

export type DimsScheduler = ReturnType<typeof definition.create>;

export function createScheduler(settings: SchedulerSettings): DimsScheduler {
  const config = {
    desiredRetention: settings.desiredRetention,
    learningSteps: parseSteps(settings.learningSteps) as StepUnit[],
    relearningSteps: parseSteps(settings.relearningSteps) as StepUnit[],
    enableShortTerm: true,
    maximumInterval: settings.maximumInterval,
    enableFuzz: settings.enableFuzz,
    fractionalDays: true,
    weights:
      settings.weights && settings.weights.length > 0 ? settings.weights : FSRS7_DEFAULT_WEIGHTS
  };

  return definition.create({ config });
}
