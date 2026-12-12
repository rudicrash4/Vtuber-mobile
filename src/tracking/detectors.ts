// Instans detektor tingkat aplikasi (satu untuk semua halaman). Implementasi web: MediaPipe.
import { DetectorManager } from './detectorManager';
import { mediapipeLoader } from './mediapipe';

export const appDetectors = new DetectorManager(mediapipeLoader);

if (typeof window !== 'undefined') window.addEventListener('pagehide', () => appDetectors.purge());
