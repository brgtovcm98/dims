import type { Rating } from 'ts-fsrs';

export interface RatingInterval {
  rating: Rating;
  intervalMs: number;
}

export interface ToastAction {
  label: string;
  run: () => void;
}
