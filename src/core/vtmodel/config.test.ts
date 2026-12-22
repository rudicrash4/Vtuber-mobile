import { describe, expect, it } from 'vitest';
import { defaultSettings as defaultAnim } from '../animation/settings';
import { defaultLipSync } from '../audio/lipSync';
import type { Layer, Part } from '../model';
import { makeBone } from '../rig';
import { defaultSettings as defaultTrack } from '../tracking/settings';
import { applyConfig, extractConfig, sanitizeModelConfig } from './config';
import { FORMAT_VERSION, buildPackage, parsePackage, type ModelSource } from './format';
import { crc32, unzip, zipStore } from './zip';

const LIM = { maxEntries: 100, maxEntryBytes: 1 << 20, maxTotalBytes: 1 << 22 };
const png = (w: number, h: number): Uint8Array => {
  const d = new Uint8Array(64).fill(3);
  d.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  new DataView(d.buffer).setUint32(16, w);
  new DataView(d.buffer).setUint32(20, h);
  return d;
};
const L = (id: string, partId: string): Layer => ({ id, partId, x: 1, y: 2, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0, opacity: 1, visible: true, locked: false, groupId: null });
const P = (id: string, name: string, category: string): Part => ({ id, projectId: 'P', assetId: 'A', name, category: category as Part['category'], x: 0, y: 0, w: 10, h: 10, order: 0, createdAt: 1 });

function cfg() {
  const t = defaultTrack();
  t.rig.eyes.gazeResponse = 0.9;
  t.rig.eyes.pupil.max = 1.6;
  t.rig.brows.independent = false;
  t.rig.head.yawMax = 20;
  t.mouthMap = { sedih: 'l-mouth-sad', a: 'l-mouth-a', senyum: 'hilang' };
  t.stability = 0.8;
  const a = defaultAnim();
  a.physics.groups.depan = 1.5;
  a.physics.intensity = 0.7;
  a.physics.bones = { 'b-hair': false, 'b-tidak-ada': true };
  a.blink.speed = 1.4;
  a.expression.manual = 'senang';
  const lip = { sensitivity: 2, threshold: 0.3, response: 0.8 };
  return extractConfig(t, a, lip);
}
function source(withConfig = true): ModelSource {
  return {
    name: 'Karakter',
    assets: [{ asset: { id: 'A', name: 'S', mime: 'image/png', size: 64, width: 40, height: 40, createdAt: 1, data: new ArrayBuffer(0) }, data: png(40, 40) }],
    parts: [P('p1', 'Kepala', 'head'), P('p2', 'mulut sedih', 'mouth'), P('p3', 'Mulut A', 'mouth')],
    assembly: { layers: [L('l-head', 'p1'), L('l-mouth-sad', 'p2'), L('l-mouth-a', 'p3')], groups: [] },
    rig: { template: null, bones: [makeBone({ id: 'b-root', name: 'Root', role: 'waist', x: 0, y: 0, length: 10 }), makeBone({ id: 'b-hair', name: 'poni depan', role: 'hair', parentId: 'b-root', x: 0, y: -5, length: 10 })], bindings: [] },
    config: withConfig ? cfg() : null,
  };
}

describe('.vtmodel v2: konfigurasi karakter', () => {
  it('versi format 2; ekspor memuat config.json dan impor memulihkan nilai yang sama', async () => {
    expect(FORMAT_VERSION).toBe(2);
    const { bytes } = buildPackage(source(), '0.6.5', 1);
    const names = (await unzip(bytes, LIM)).map((e) => e.path);
    expect(names).toContain('config.json');
    const out = await parsePackage(bytes);
    const c = out.config!;
    expect(c.tracking.rig.eyes.gazeResponse).toBeCloseTo(0.9);
    expect(c.tracking.rig.eyes.pupil.max).toBeCloseTo(1.6);
    expect(c.tracking.rig.brows.independent).toBe(false);
    expect(c.tracking.rig.head.yawMax).toBe(20);
    expect(c.tracking.stability).toBeCloseTo(0.8);
    expect(c.animation.physics.groups.depan).toBeCloseTo(1.5);
    expect(c.animation.physics.intensity).toBeCloseTo(0.7);
    expect(c.animation.blink.speed).toBeCloseTo(1.4);
    expect(c.animation.expression.manual).toBe('senang');
    expect(c.lipSync).toEqual({ sensitivity: 2, threshold: 0.3, response: 0.8 });
  });
  it('referensi ke layer/bone yang tidak ada dalam paket dibuang (tanpa id menggantung)', async () => {
    const c = (await parsePackage(buildPackage(source(), '0.6.5', 1).bytes)).config!;
    expect(c.tracking.mouthMap).toEqual({ sedih: 'l-mouth-sad', a: 'l-mouth-a' });
    expect(c.animation.physics.bones).toEqual({ 'b-hair': false });
  });
  it('round trip: ekspor -> impor -> ekspor menghasilkan konfigurasi yang identik', async () => {
    const first = await parsePackage(buildPackage(source(), '0.6.5', 1).bytes);
    const again = buildPackage({ ...source(false), config: first.config }, '0.6.5', 1);
    const second = await parsePackage(again.bytes);
    expect(second.config).toEqual(first.config);
  });
  it('tanpa konfigurasi: paket tetap sah dan config = null', async () => {
    const out = await parsePackage(buildPackage(source(false), '0.6.5', 1).bytes);
    expect(out.config).toBeNull();
    expect(out.layers.length).toBe(3);
  });
  it('nilai liar dalam config.json dibersihkan (dibatasi), bukan dipercaya', async () => {
    const bytes = buildPackage(source(), '0.6.5', 1).bytes;
    const files = new Map((await unzip(bytes, LIM)).map((e) => [e.path, e.data]));
    const evil = JSON.parse(new TextDecoder().decode(files.get('config.json')!));
    evil.tracking.rig.head.yawMax = 99999;
    evil.tracking.rig.eyes.pupil.min = -5;
    evil.lipSync = { sensitivity: 'x', threshold: 9 };
    evil.animation.physics.intensity = 1e9;
    files.set('config.json', new TextEncoder().encode(JSON.stringify(evil)));
    const man = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
    files.delete('manifest.json');
    man.files = Object.fromEntries([...files].map(([p, d]) => [p, { size: d.length, crc32: crc32(d) }]));
    const repacked = zipStore([{ path: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(man)) }, ...[...files].map(([path, data]) => ({ path, data }))]);
    const c = (await parsePackage(repacked)).config!;
    expect(c.tracking.rig.head.yawMax).toBeLessThanOrEqual(45);
    expect(c.tracking.rig.eyes.pupil.min).toBeGreaterThanOrEqual(0.3);
    expect(c.lipSync.threshold).toBeLessThanOrEqual(0.6);
    expect(c.animation.physics.intensity).toBeLessThanOrEqual(1.5);
  });
  it('config.json bukan JSON valid: paket ditolak dengan pesan jelas', async () => {
    const bytes = buildPackage(source(), '0.6.5', 1).bytes;
    const files = new Map((await unzip(bytes, LIM)).map((e) => [e.path, e.data]));
    files.set('config.json', new TextEncoder().encode('{rusak'));
    const man = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
    files.delete('manifest.json');
    man.files = Object.fromEntries([...files].map(([p, d]) => [p, { size: d.length, crc32: crc32(d) }]));
    const repacked = zipStore([{ path: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(man)) }, ...[...files].map(([path, data]) => ({ path, data }))]);
    await expect(parsePackage(repacked)).rejects.toThrow(/config\.json rusak/);
  });
});

describe('.vtmodel: kompatibilitas paket versi 1 (model lama)', () => {
  /** Paket v1 persis seperti yang dibuat 0.6.4: tanpa config.json, formatVersion 1. */
  async function asV1(): Promise<Uint8Array> {
    const bytes = buildPackage(source(false), '0.6.4', 1).bytes;
    const files = new Map((await unzip(bytes, LIM)).map((e) => [e.path, e.data]));
    const man = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
    files.delete('manifest.json');
    man.formatVersion = 1;
    man.files = Object.fromEntries([...files].map(([p, d]) => [p, { size: d.length, crc32: crc32(d) }]));
    return zipStore([{ path: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(man)) }, ...[...files].map(([path, data]) => ({ path, data }))]);
  }
  it('diimpor lewat migrasi: seluruh data model utuh, tanpa konfigurasi', async () => {
    const out = await parsePackage(await asV1());
    expect(out.manifest.formatVersion).toBe(1);
    expect(out.config).toBeNull();
    expect(out.layers.map((l) => l.id)).toEqual(['l-head', 'l-mouth-sad', 'l-mouth-a']);
    expect(out.rig.bones.map((b) => b.id)).toEqual(['b-root', 'b-hair']);
    expect(out.assets[0].data.length).toBe(64);
  });
  it('config.json yang diselipkan pada paket v1 diabaikan (bukan bagian format v1)', async () => {
    const v1 = await asV1();
    const files = new Map((await unzip(v1, LIM)).map((e) => [e.path, e.data]));
    files.set('config.json', new TextEncoder().encode(JSON.stringify(cfg())));
    const man = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
    files.delete('manifest.json');
    man.files = Object.fromEntries([...files].map(([p, d]) => [p, { size: d.length, crc32: crc32(d) }]));
    const out = await parsePackage(zipStore([{ path: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(man)) }, ...[...files].map(([path, data]) => ({ path, data }))]));
    expect(out.config).toBeNull();
  });
});

describe('applyConfig', () => {
  it('menerapkan rig/mulut/rambut/lip sync tanpa mengubah kamera, profil, kalibrasi', () => {
    const t = defaultTrack();
    t.deviceId = 'kamera-1';
    t.profile = 'quality';
    const a = defaultAnim();
    a.profile = 'performance';
    const c = sanitizeModelConfig(cfg(), new Set(['l-mouth-sad', 'l-mouth-a']), new Set(['b-hair']));
    const out = applyConfig(c, t, a);
    expect(out.tracking.deviceId).toBe('kamera-1');
    expect(out.tracking.profile).toBe('quality');
    expect(out.animation.profile).toBe('performance');
    expect(out.tracking.rig.head.yawMax).toBe(20);
    expect(out.tracking.mouthMap.sedih).toBe('l-mouth-sad');
    expect(out.animation.physics.groups.depan).toBeCloseTo(1.5);
    expect(out.lipSync.sensitivity).toBe(2);
    expect(defaultLipSync().sensitivity).toBe(1);
  });
});
