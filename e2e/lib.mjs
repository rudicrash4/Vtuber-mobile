// Utilitas bersama uji browser: PNG sintetis dan penanaman proyek contoh ke IndexedDB (skema v4).
import zlib from 'node:zlib';

// PNG sungguhan 120x90 (abu-abu), dibuat tanpa dependensi.
export function pngBytes(w, h) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h, 160); for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Dijalankan di halaman: menanam proyek berisi 1 sheet, 3 bagian, rakitan 3 layer, rig 3 bone.
export const SEED = async ({ png }) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('vtuber-studio'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const pid = 'p-e2e', aid = 'a-e2e', mid = 'm-e2e';
  const part = (id, name, category, x) => ({ id, projectId: pid, assetId: aid, name, category, x, y: 0, w: 30, h: 30, order: 0, createdAt: 1 });
  const layer = (id, partId, x, y, extra = {}) => ({ id, partId, x, y, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 15, pivotY: 15, opacity: 1, visible: true, locked: false, groupId: null, ...extra });
  const bone = (id, name, role, parentId, x, y) => ({ id, name, role, parentId, x, y, rotation: 0, length: 40, limitOn: true, limitMin: -0.78, limitMax: 0.78 });
  const ab = new Uint8Array(png).buffer;
  const tx = db.transaction(['projects', 'assets', 'parts', 'models', 'model_assemblies', 'model_rigs', 'meta'], 'readwrite');
  tx.objectStore('projects').put({ id: pid, name: 'Proyek E2E', createdAt: 1, updatedAt: 1 });
  tx.objectStore('assets').put({ id: aid, projectId: pid, name: 'Sheet', mime: 'image/png', size: ab.byteLength, width: 120, height: 90, createdAt: 1, data: ab });
  for (const p of [part('pt-head', 'Kepala', 'head', 0), part('pt-eye', 'Mata', 'eyes', 30), part('pt-body', 'Badan', 'chest', 60)]) tx.objectStore('parts').put(p);
  tx.objectStore('models').put({ id: mid, projectId: pid, name: 'Model E2E', createdAt: 1, updatedAt: 1 });
  tx.objectStore('model_assemblies').put({ modelId: mid, projectId: pid, updatedAt: 1, groups: [], layers: [layer('ly-body', 'pt-body', 50, 200), layer('ly-head', 'pt-head', 50, 120, { rotation: 0.3, opacity: 0.7 }), layer('ly-eye', 'pt-eye', 60, 115, { visible: false })] });
  tx.objectStore('model_rigs').put({ modelId: mid, projectId: pid, template: 'standar', updatedAt: 1, bones: [bone('b-root', 'Root', 'waist', null, 50, 220), bone('b-chest', 'Dada', 'chest', 'b-root', 0, -40), bone('b-head', 'Kepala', 'head', 'b-chest', 0, -40)], bindings: [{ layerId: 'ly-body', boneId: 'b-chest' }, { layerId: 'ly-head', boneId: 'b-head' }, { layerId: 'ly-eye', boneId: 'b-head' }] });
  tx.objectStore('meta').put({ key: 'currentProjectId', value: pid });
  tx.objectStore('meta').put({ key: `model.active.${pid}`, value: mid });
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
  db.close();
};

