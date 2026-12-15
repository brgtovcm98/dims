/**
 * C7 "연결 다시 확인" behavior: re-read the browser network flag and reload
 * only when the connection is available (H C7).
 */
export interface RecheckOnlineDeps {
  readOnline?: () => boolean;
  reload?: () => void;
  setOnline?: (online: boolean) => void;
}

export function recheckOnline(deps: RecheckOnlineDeps = {}): boolean {
  const readOnline =
    deps.readOnline ?? (() => (typeof navigator === 'undefined' ? false : navigator.onLine));
  const online = readOnline();
  deps.setOnline?.(online);
  if (online) {
    (deps.reload ?? (() => window.location.reload()))();
  }
  return online;
}
