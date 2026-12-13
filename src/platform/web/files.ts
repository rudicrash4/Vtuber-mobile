// FilePort versi web: pemilih berkas lewat <input type=file> dan unduhan lewat tautan sementara.
// Catatan: kontrak ini siap untuk ekspor/impor proyek (Fase 7); impor sprite sheet di Pustaka masih memakai
// <input type=file> langsung dan belum dimigrasikan ke port ini.
import type { FilePort, PickedFile } from '../ports';

export const webFiles: FilePort = {
  pickFiles({ accept, multiple }) {
    return new Promise<PickedFile[]>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.multiple = !!multiple;
      input.addEventListener('change', () => resolve(Array.from(input.files ?? [])), { once: true });
      input.addEventListener('cancel', () => resolve([]), { once: true });
      input.click();
    });
  },
  async saveFile(name, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: mime });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
  },
};
