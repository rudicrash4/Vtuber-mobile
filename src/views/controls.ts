// Kontrol formulir kecil yang dipakai panel pengaturan (slider, kotak centang, tombol segmen, baris status).

import { h } from '../dom';

export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const sec = (v: number) => `${v.toFixed(2)} dtk`;

export function slider(label: string, value: number, min: number, max: number, step: number, onSet: (v: number) => void, fmt: (v: number) => string = (v) => v.toFixed(2)): HTMLElement {
  const input = h('input', { type: 'range', min, max, step, 'aria-label': label }) as HTMLInputElement;
  input.value = String(value);
  const out = h('output', {}, fmt(value));
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    onSet(v);
  });
  return h('label', { class: 'field' }, h('span', { class: 'row between' }, h('span', {}, label), out), input);
}

export function check(label: string, value: boolean, onSet: (v: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', 'aria-label': label }) as HTMLInputElement;
  input.checked = value;
  input.addEventListener('change', () => onSet(input.checked));
  return h('label', { class: 'trk-check' }, input, h('span', {}, label));
}

export function seg<T extends string>(label: string, options: ReadonlyArray<{ value: T; text: string }>, current: T, onPick: (v: T) => void): HTMLElement {
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': label },
    ...options.map((o) => h('button', { type: 'button', class: `seg-btn${o.value === current ? ' on' : ''}`, 'aria-pressed': String(o.value === current), onclick: () => onPick(o.value) }, o.text)),
  );
}

export function selectField<T extends string>(label: string, options: ReadonlyArray<{ value: T; text: string }>, current: T, onPick: (v: T) => void): HTMLElement {
  const sel = h('select', { 'aria-label': label }, ...options.map((o) => h('option', { value: o.value }, o.text))) as HTMLSelectElement;
  sel.value = current;
  sel.addEventListener('change', () => onPick(sel.value as T));
  return h('label', { class: 'field' }, h('span', {}, label), sel);
}

export function statRow(label: string, value: string, tone?: 'ok' | 'warn' | 'err'): HTMLElement {
  return h('div', { class: 'trk-row' }, h('span', {}, label), h('strong', { class: tone ? `tone-${tone}` : '' }, value));
}
