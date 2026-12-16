/**
 * Testable side-effect helpers for P07 (J 8절 settings, F 6절).
 */
import { resolve } from '$app/paths';
import { clearPendingDeviceChange } from '#lib/client/index.js';

export interface LogoutDeps {
  db: { delete(): Promise<void> };
  online: boolean;
  logout: () => Promise<void>;
  navigate: (path: string) => void;
  stop?: () => void;
}

/**
 * J 8절: if online, delete the server session first, then delete the local
 * IndexedDB database and go to /login. Offline skips only the server call.
 */
export async function finishLogout(deps: LogoutDeps): Promise<void> {
  if (deps.online) {
    await deps.logout();
  }
  deps.stop?.();
  clearPendingDeviceChange();
  await deps.db.delete();
  deps.navigate(resolve('/login'));
}
