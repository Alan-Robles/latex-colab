import { getDocument } from 'pdfjs-dist';
import { compileSource } from './compiler';
import type { BuildResult } from './elements';
import type { Engine } from './types';

// Vista previa "real" de un elemento: se compila un documento mínimo con el motor,
// se dibuja la primera página y se recorta al contenido.

export interface PreviewResult {
  image?: string; // data URL PNG
  error?: string;
}

export function previewSource(b: Pick<BuildResult, 'latex' | 'packages' | 'preamble'>): string {
  const top = b.packages.filter((p) => p.options).map((p) => `\\PassOptionsToPackage{${p.options}}{${p.name}}`);
  const pkgs = [...new Set(['amsmath', 'amssymb', ...b.packages.map((p) => p.name)])].map((n) => `\\usepackage{${n}}`);
  return [
    ...top,
    '\\documentclass[11pt]{article}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[spanish,es-noshorthands]{babel}',
    ...pkgs,
    ...b.preamble,
    '\\pagestyle{empty}',
    '\\begin{document}',
    b.latex,
    '\\end{document}',
  ].join('\n');
}

export async function renderPreview(b: Pick<BuildResult, 'latex' | 'packages' | 'preamble'>, engine: Engine = 'pdflatex'): Promise<PreviewResult> {
  const { pdf, log } = await compileSource(previewSource(b), engine);
  if (!pdf) return { error: firstError(log) };
  const task = getDocument({ data: pdf.slice() });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 2.2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return { image: crop(canvas) };
  } finally {
    void task.destroy();
  }
}

/** Recorta el lienzo a lo que no es blanco, con un margen. */
function crop(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let top = height;
  let left = width;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) {
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
  }
  if (right < left) return canvas.toDataURL('image/png');
  const pad = 24;
  const x0 = Math.max(0, left - pad);
  const y0 = Math.max(0, top - pad);
  const w = Math.min(width, right + pad) - x0;
  const h = Math.min(height, bottom + pad) - y0;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const o = out.getContext('2d')!;
  o.fillStyle = '#fff';
  o.fillRect(0, 0, w, h);
  o.drawImage(canvas, x0, y0, w, h, 0, 0, w, h);
  return out.toDataURL('image/png');
}

function firstError(log: string): string {
  const lines = log.split('\n');
  const i = lines.findIndex((l) => l.startsWith('! '));
  if (i === -1) return 'No se pudo compilar la vista previa.';
  const ctx = lines.slice(i + 1, i + 8).find((l) => /^l\.\d+/.test(l));
  return `${lines[i].slice(2)}${ctx ? ` (${ctx.replace(/^l\.\d+\s*/, '').trim()})` : ''}`;
}

/** Reduce una imagen (data URL) a un ancho máximo para guardarla como miniatura. */
export function shrink(dataUrl: string, maxWidth = 420): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/webp', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
