export interface AppStatus {
  online: boolean;
  /** Service Worker aktif dan aset aplikasi sudah di-precache. */
  offlineReady: boolean;
  swError: string | null;
}

let state: AppStatus = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  offlineReady: false,
  swError: null,
};

const listeners = new Set<(s: AppStatus) => void>();

export function getStatus(): AppStatus {
  return state;
}

export function setStatus(patch: Partial<AppStatus>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export function subscribeStatus(listener: (s: AppStatus) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
