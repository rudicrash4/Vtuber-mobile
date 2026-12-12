// Kapabilitas runtime versi web (RuntimeCapabilities).
import type { RuntimeCapabilities, StorageEstimate } from '../ports';

export const webCapabilities: RuntimeCapabilities = {
  get secureContext() {
    return typeof window !== 'undefined' ? window.isSecureContext : true;
  },
  get hasCamera() {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  },
  get hasWasm() {
    return typeof WebAssembly !== 'undefined';
  },
  online: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
  async storageEstimate(): Promise<StorageEstimate | null> {
    if (!navigator.storage?.estimate) return null;
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  },
  async storagePersisted() {
    return navigator.storage?.persisted ? navigator.storage.persisted() : null;
  },
  async requestPersistentStorage() {
    return navigator.storage?.persist ? navigator.storage.persist() : null;
  },
};
