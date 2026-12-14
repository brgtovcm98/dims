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

function schedulerKey(settings: SchedulerSettings & { updatedAt?: number }): string {
  return [
    settings.updatedAt ?? 0,
    settings.desiredRetention,
    settings.learningSteps,
    settings.relearningSteps,
    settings.maximumInterval,
    settings.enableFuzz ? 1 : 0,
    settings.weights?.join(',') ?? 'default'
  ].join('|');
}

let cached: { key: string; scheduler: DimsScheduler } | undefined;

/** Reuses the scheduler instance until the settings row changes (C 2절). */
export function getScheduler(settings: SchedulerSettings & { updatedAt?: number }): DimsScheduler {
  const key = schedulerKey(settings);
  if (cached?.key === key) {
    return cached.scheduler;
  }

  const scheduler = createScheduler(settings);
  cached = { key, scheduler };
  return scheduler;
}

/** For tests only. */
export function clearSchedulerCacheForTest(): void {
  cached = undefined;
}

export function createScheduler(settings: SchedulerSettings): DimsScheduler {
  const config = {
    desiredRetention: settings.desiredRetention,
    learningSteps: parseSteps(settings.learningSteps) as StepUnit[],
    relearningSteps: parseSteps(settings.relearningSteps) as StepUnit[],
    enableShortTerm: true,
    maximumInterval: settings.maximumInterval,
    enableFuzz: settings.enableFuzz,
    fractionalDays: true,
    allowModelOverride: false,
    weights:
      settings.weights && settings.weights.length > 0 ? settings.weights : FSRS7_DEFAULT_WEIGHTS
  };

  return definition.create({ config });
}
