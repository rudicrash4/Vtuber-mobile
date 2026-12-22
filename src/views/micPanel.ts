// Panel lip sync mikrofon (UI). Izin mikrofon baru diminta saat pengguna menekan "Aktifkan mikrofon" atau "Tes mikrofon".
// Hanya level suara yang dibaca secara lokal; tidak ada perekaman, penyimpanan, atau pengiriman audio.
import { MicTester, defaultLipSync, type LipSyncSettings, type MicTestResult } from '../core/audio/lipSync';
import type { MicManager } from '../core/audio/mic';
import { h } from '../dom';
import { pct, slider } from './controls';
import { panelTitle, tbtn, setPressed } from '../ui';

const TEST_MS = 3000;

export interface MicPanelOptions {
  mic: MicManager;
  settings: LipSyncSettings;
  onSettings: (s: LipSyncSettings) => void;
  /** keadaan terbaru dari runtime untuk indikator (level terskala + bukaan mulut) */
  read: () => { level: number; open: number };
  /** mulut dikunci manual: mikrofon tidak dipakai */
  manualLocked: () => boolean;
}

export interface MicPanel {
  el: HTMLElement;
  /** memperbarui indikator (aman dipanggil per frame; dibatasi ~10 Hz) */
  tick(now: number): void;
  dispose(): void;
}

export function createMicPanel(o: MicPanelOptions): MicPanel {
  let settings = o.settings;
  const mic = o.mic;
  let testing = false;
  let testTimer: number | undefined;
  let result: MicTestResult | null = null;
  let lastTick = 0;

  const status = h('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
  const levelBar = h('div', { class: 'meter-fill' });
  const levelWrap = h('div', { class: 'meter', role: 'meter', 'aria-label': 'Level suara', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0 }, levelBar);
  const thr = h('div', { class: 'meter-mark', 'aria-hidden': 'true' });
  levelWrap.append(thr);
  const openBar = h('div', { class: 'meter-fill alt' });
  const openWrap = h('div', { class: 'meter', role: 'meter', 'aria-label': 'Bukaan mulut', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0 }, openBar);
  const toggle = tbtn('mic', 'Aktifkan mikrofon', () => void onToggle());
  const testBtn = tbtn('activity', 'Tes mikrofon', () => void onTest());
  const resultEl = h('p', { class: 'hint', role: 'status' });
  const sliders = h('div', {});

  function renderSliders() {
    const set = (patch: Partial<LipSyncSettings>) => {
      settings = { ...settings, ...patch };
      o.onSettings(settings);
      paintMarks();
    };
    sliders.replaceChildren(
      slider('Sensitivitas', settings.sensitivity, 0.3, 3, 0.05, (v) => set({ sensitivity: v }), (v) => `${v.toFixed(2)}x`),
      slider('Ambang derau', settings.threshold, 0, 0.6, 0.01, (v) => set({ threshold: v }), pct),
      slider('Respons (halus)', settings.response, 0, 1, 0.05, (v) => set({ response: v }), pct),
      h('button', { type: 'button', class: 'btn', onclick: () => { settings = defaultLipSync(); o.onSettings(settings); renderSliders(); paintMarks(); } }, 'Atur ulang lip sync'),
    );
  }
  function paintMarks() {
    thr.style.left = `${Math.round(settings.threshold * 100)}%`;
  }
  function paintStatus() {
    const active = mic.active;
    toggle.querySelector('span')!.textContent = active ? 'Matikan mikrofon' : mic.status === 'meminta' ? 'Menunggu izin…' : 'Aktifkan mikrofon';
    setPressed(toggle, active);
    (toggle as HTMLButtonElement).disabled = testing || !mic.supported;
    (testBtn as HTMLButtonElement).disabled = testing || mic.status === 'meminta' || !mic.supported;
    testBtn.querySelector('span')!.textContent = testing ? 'Mengukur… bicaralah' : 'Tes mikrofon';
    status.className = mic.status === 'galat' ? 'hint tone-err' : 'hint';
    status.textContent = !mic.supported
      ? 'Browser ini tidak mendukung mikrofon. Mulut tetap bisa dikendalikan manual atau lewat tracking.'
      : mic.status === 'galat'
        ? (mic.error?.message ?? 'Mikrofon gagal dibuka.')
        : mic.status === 'meminta'
          ? 'Menunggu izin mikrofon dari browser…'
          : active
            ? o.manualLocked()
              ? 'Mikrofon aktif, tetapi bentuk mulut dikunci manual sehingga mikrofon tidak dipakai.'
              : 'Mikrofon aktif. Bicara untuk menggerakkan mulut. Audio tidak direkam atau dikirim.'
            : 'Mikrofon mati. Izin baru diminta saat Anda mengaktifkannya.';
  }
  const unsub = mic.onChange(paintStatus);

  async function onToggle() {
    if (mic.active) mic.stop();
    else await mic.start();
    paintStatus();
  }

  async function onTest() {
    if (testing) return;
    const wasOn = mic.active;
    if (!wasOn && !(await mic.start())) {
      resultEl.textContent = mic.error?.message ?? 'Tes gagal: mikrofon tidak dapat dibuka.';
      return;
    }
    testing = true;
    result = null;
    resultEl.textContent = 'Mengukur selama 3 detik… bicaralah seperti biasa.';
    paintStatus();
    const tester = new MicTester();
    const started = Date.now();
    testTimer = window.setInterval(() => {
      tester.add(mic.read());
      if (Date.now() - started >= TEST_MS) finishTest(tester, wasOn);
    }, 50);
  }
  function finishTest(tester: MicTester, wasOn: boolean) {
    window.clearInterval(testTimer);
    testTimer = undefined;
    testing = false;
    result = tester.result();
    if (!wasOn) mic.stop(); // dimatikan lagi bila tes yang menyalakannya
    resultEl.replaceChildren(
      h('span', {}, `${result.message} Puncak ${Math.round(result.peak * 100)}%, lantai derau ${Math.round(result.noiseFloor * 100)}%. `),
      h(
        'button',
        {
          type: 'button',
          class: 'btn',
          onclick: () => {
            settings = { ...settings, threshold: result!.suggestedThreshold };
            o.onSettings(settings);
            renderSliders();
            paintMarks();
          },
        },
        `Pakai ambang ${Math.round(result.suggestedThreshold * 100)}%`,
      ),
    );
    paintStatus();
  }

  const el = h(
    'div',
    { class: 'mic-panel' },
    panelTitle('Lip sync mikrofon'),
    h('p', { class: 'hint' }, 'Mulut mengikuti keras-pelannya suara Anda. Tanpa pengenalan ucapan, tanpa AI atau layanan luar; audio diproses di perangkat ini dan tidak direkam.'),
    h('div', { class: 'row wrap' }, toggle, testBtn),
    status,
    h('label', { class: 'field' }, h('span', {}, 'Level suara (garis = ambang derau)'), levelWrap),
    h('label', { class: 'field' }, h('span', {}, 'Bukaan mulut'), openWrap),
    resultEl,
    sliders,
  );
  renderSliders();
  paintMarks();
  paintStatus();

  return {
    el,
    tick(now) {
      if (now - lastTick < 100) return;
      lastTick = now;
      const r = mic.active ? o.read() : { level: 0, open: 0 };
      levelBar.style.width = `${Math.round(r.level * 100)}%`;
      openBar.style.width = `${Math.round(r.open * 100)}%`;
      levelWrap.setAttribute('aria-valuenow', String(Math.round(r.level * 100)));
      openWrap.setAttribute('aria-valuenow', String(Math.round(r.open * 100)));
    },
    dispose() {
      window.clearInterval(testTimer);
      unsub();
      mic.dispose();
    },
  };
}
