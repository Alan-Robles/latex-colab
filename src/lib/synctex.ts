// Lector de SyncTeX: relaciona posiciones del PDF con líneas del código y viceversa.
//
// El motor genera `main.synctex.gz` al compilar. Cada registro dice de qué archivo
// (tag) y línea viene un trozo del PDF y dónde está (en scaled points, origen arriba
// a la izquierda de la página). Agrupamos los registros por "renglón" del PDF (la caja
// horizontal más externa dentro de una caja vertical) para resaltar renglones completos.

export interface Rect {
  page: number; // 1-based
  x: number; // en puntos PDF (bp), desde la izquierda
  y: number; // en bp, desde arriba
  w: number;
  h: number;
}

interface LineBox extends Rect {
  /** Registros dentro del renglón: [x en bp, tag, línea], ordenados por x. */
  marks: [number, number, number][];
}

interface Frame {
  kind: '[' | '(';
  lineBox: LineBox | null;
}

const RECORD = /^([[(hvxkg$r])(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/;

export class SyncTex {
  /** tag → ruta del archivo dentro del proyecto (solo archivos del proyecto). */
  private tags = new Map<number, string>();
  private boxes: LineBox[] = [];
  /** "tag:línea" → renglones donde aparece. */
  private byLine = new Map<string, Set<LineBox>>();

  /** Archivos del proyecto que aparecen en el PDF. */
  readonly files = new Set<string>();

  static async fromBytes(bytes: Uint8Array, projectFiles: string[]): Promise<SyncTex | null> {
    try {
      const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
      const text = gz
        ? await new Response(new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
        : new TextDecoder().decode(bytes);
      return new SyncTex(text, projectFiles);
    } catch {
      return null;
    }
  }

  private constructor(text: string, projectFiles: string[]) {
    let unit = 1;
    let mag = 1000;
    let xOff = 0;
    let yOff = 0;
    let page = 0;
    const stack: Frame[] = [];
    const factor = () => ((unit / 65536) * (72 / 72.27) * mag) / 1000;

    for (const line of text.split('\n')) {
      const c = line[0];
      if (c === 'I' && line.startsWith('Input:')) {
        const m = /^Input:(\d+):(.*)$/.exec(line);
        if (m) {
          const path = matchProjectFile(m[2], projectFiles);
          if (path) {
            this.tags.set(Number(m[1]), path);
            this.files.add(path);
          }
        }
        continue;
      }
      if (c === 'U' && line.startsWith('Unit:')) unit = Number(line.slice(5)) || 1;
      else if (c === 'M' && line.startsWith('Magnification:')) mag = Number(line.slice(14)) || 1000;
      else if (c === 'X' && line.startsWith('X Offset:')) xOff = Number(line.slice(9)) || 0;
      else if (c === 'Y' && line.startsWith('Y Offset:')) yOff = Number(line.slice(9)) || 0;
      else if (c === '{') {
        page = Number(line.slice(1));
        stack.length = 0;
      } else if (c === '}') stack.length = 0;
      else if (c === ']' || c === ')') stack.pop();
      else {
        const m = RECORD.exec(line);
        if (!m || !page) continue;
        const kind = m[1];
        const tag = Number(m[2]);
        const ln = Number(m[3]);
        const f = factor();
        const x = (Number(m[4]) + xOff) * f;
        const y = (Number(m[5]) + yOff) * f;
        const W = m[6] !== undefined ? Number(m[6]) * f : 0;
        const H = m[7] !== undefined ? Number(m[7]) * f : 0;
        const D = m[8] !== undefined ? Number(m[8]) * f : 0;
        const parent = stack[stack.length - 1];

        let box = parent?.lineBox ?? null;
        if (kind === '(' && (!parent || parent.kind === '[')) {
          // Un renglón nuevo: caja horizontal directamente dentro de una vertical.
          box = { page, x, y: y - H, w: Math.max(W, 1), h: Math.max(H + D, 1), marks: [] };
          this.boxes.push(box);
        }
        if (kind === '[' || kind === '(') stack.push({ kind, lineBox: kind === '[' ? null : box });

        const isMark = kind !== '[' && box;
        if (isMark && this.tags.has(tag)) {
          box!.marks.push([x, tag, ln]);
          const key = `${tag}:${ln}`;
          let set = this.byLine.get(key);
          if (!set) this.byLine.set(key, (set = new Set()));
          set.add(box!);
        }
      }
    }
    for (const b of this.boxes) b.marks.sort((a, b) => a[0] - b[0]);
  }

  /** Código → PDF: renglones generados por esa línea (o las más cercanas, si no hay). */
  forward(path: string, line: number): Rect[] {
    const tags = [...this.tags].filter(([, p]) => p === path).map(([t]) => t);
    if (tags.length === 0) return [];
    for (const delta of [0, 1, -1, 2, -2, 3, -3]) {
      const found: LineBox[] = [];
      for (const t of tags) this.byLine.get(`${t}:${line + delta}`)?.forEach((b) => found.push(b));
      if (found.length) {
        const uniq = [...new Set(found)].sort((a, b) => a.page - b.page || a.y - b.y);
        return uniq.map(({ page, x, y, w, h }) => ({ page, x, y, w, h }));
      }
    }
    return [];
  }

  /** PDF → código: el archivo y la línea del texto en (x, y) de esa página. */
  reverse(page: number, x: number, y: number): { path: string; line: number } | null {
    const onPage = this.boxes.filter((b) => b.page === page && b.marks.length > 0);
    if (onPage.length === 0) return null;
    const dist = (b: LineBox) => {
      const dy = y < b.y ? b.y - y : y > b.y + b.h ? y - (b.y + b.h) : 0;
      const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - (b.x + b.w) : 0;
      return dy * 4 + dx;
    };
    // Si varias cajas contienen el punto, la más chica (la más específica).
    const best = onPage.reduce((a, b) => {
      const da = dist(a);
      const db = dist(b);
      return db < da || (db === da && b.w * b.h < a.w * a.h) ? b : a;
    });
    let mark = best.marks[0];
    for (const m of best.marks) if (m[0] <= x) mark = m;
    const path = this.tags.get(mark[1]);
    return path ? { path, line: mark[2] } : null;
  }
}

/** "/home/web_user/project_dir/./secciones/intro.tex" → "secciones/intro.tex" si existe. */
function matchProjectFile(raw: string, projectFiles: string[]): string | null {
  const i = raw.indexOf('project_dir/');
  if (i === -1) return null;
  const rel = raw
    .slice(i + 'project_dir/'.length)
    .split('/')
    .filter((s) => s && s !== '.')
    .join('/');
  if (projectFiles.includes(rel)) return rel;
  // Documento principal dentro de una carpeta: las rutas pueden venir relativas a ella.
  return projectFiles.find((p) => p.endsWith(`/${rel}`) || rel.endsWith(`/${p}`)) ?? null;
}
