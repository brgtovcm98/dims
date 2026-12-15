/** Display formatting shared by home and study (H P02·P03, C 2절). */

export function formatInterval(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—';
  if (milliseconds < 60_000) return '<1분';
  const minutes = Math.round(milliseconds / 60_000);
  if (minutes < 60) return `${minutes}분`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}시간`;
  const days = Math.round(hours / 24);
  if (days < 31) return `${days}일`;
  const months = days / 30.4;
  if (months < 12) return `${months < 10 ? months.toFixed(1) : Math.round(months)}개월`;
  const years = days / 365;
  return `${years < 10 ? years.toFixed(1) : Math.round(years)}년`;
}

export function formatStudyTime(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60_000);
  if (minutes < 60) return `${minutes}분`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`;
}

export function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${Math.round(value * 100)}%`;
}

export function formatStudyDate(timestamp: number, timeZone: string, compact = false): string {
  const options: Intl.DateTimeFormatOptions = compact
    ? { timeZone, month: 'long', day: 'numeric', weekday: 'long' }
    : { timeZone, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' };
  return new Intl.DateTimeFormat('ko-KR', options).format(new Date(timestamp));
}

export function formatDateTime(timestamp: number | null): string {
  if (timestamp === null) return '—';
  return new Intl.DateTimeFormat('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(timestamp));
}

export function formatRelativeFuture(timestamp: number, now: number): string {
  return formatInterval(Math.max(0, timestamp - now));
}

/** Completion card duration: shows seconds like the Figma "3분 20초" value. */
export function formatStudyTimeDetailed(milliseconds: number): string {
  const totalSeconds = Math.round(Math.max(0, milliseconds) / 1000);
  if (totalSeconds < 60) return `${totalSeconds}초`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds === 0 ? `${minutes}분` : `${minutes}분 ${seconds}초`;
  return formatStudyTime(milliseconds);
}
