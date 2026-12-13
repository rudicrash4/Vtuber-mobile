// Implementasi web untuk lingkungan waktu-jalan scheduler dan engine tracking (rAF, visibilitas tab, jam).
import type { SchedEnv } from '../../core/animation/scheduler';
import type { EngineEnv } from '../../core/tracking/engine';

export function browserSchedEnv(): SchedEnv {
  return {
    raf: (cb) => requestAnimationFrame(cb),
    caf: (id) => cancelAnimationFrame(id),
    now: () => performance.now(),
    hidden: () => document.hidden || document.visibilityState === 'hidden',
    onVisibility: (cb) => {
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
  };
}

export function browserEngineEnv(): EngineEnv {
  return {
    now: () => performance.now(),
    schedule(cb, video) {
      // video === null: tanpa kamera (mis. fase kembali ke netral), sehingga requestVideoFrameCallback tidak akan terpanggil
      const v = video as (HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number) => void) => number }) | null;
      if (v && typeof v.requestVideoFrameCallback === 'function') return v.requestVideoFrameCallback(() => cb(performance.now()));
      return requestAnimationFrame((t) => cb(t));
    },
    cancel(id, video) {
      const v = video as (HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void; requestVideoFrameCallback?: unknown }) | null;
      if (v && typeof v.requestVideoFrameCallback === 'function') v.cancelVideoFrameCallback?.(id);
      else cancelAnimationFrame(id);
    },
    isHidden: () => document.visibilityState === 'hidden',
    onVisibility(cb) {
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
  };
}
