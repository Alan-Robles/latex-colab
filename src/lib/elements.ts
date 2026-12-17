// Elementos del botón "Insertar" (ecuaciones, tablas, gráficas…).
//
// Cada elemento se guarda en el proyecto (documento Yjs, mapa `elements`) con los datos
// de su editor visual, el código LaTeX generado y los paquetes que necesita. Al insertarlo,
// el código va entre dos comentarios marcadores para poder actualizarlo después:
//
//   % [latexcolab:ecuacion1] — edítalo con Insertar
//   \begin{equation} … \end{equation}
//   % [/latexcolab:ecuacion1]

export type ElementKind = 'equation' | 'table' | 'chart' | 'circuit' | 'tree' | 'molecule' | 'algorithm' | 'diagram';

export interface Pkg {
  name: string;
  options?: string;
}

export interface BuildResult {
  latex: string;
  packages: Pkg[];
  /** Líneas extra del preámbulo (\usetikzlibrary, \pgfplotsset…). Se agregan una sola vez. */
  preamble: string[];
  /** false = en línea (sin marcadores ni saltos de línea). */
  block: boolean;
}

export interface ElementRecord extends BuildResult {
  id: string;
  kind: ElementKind;
  name: string;
  data: unknown;
  /** Miniatura (data URL) para los que se previsualizan con el motor. */
  thumb?: string;
  updatedAt: number;
}

export const KINDS: { kind: ElementKind; label: string; prefix: string; description: string }[] = [
  { kind: 'table', label: 'Tabla', prefix: 'tabla', description: 'Filas y columnas, con colores y celdas unidas' },
  { kind: 'diagram', label: 'Diagrama', prefix: 'diagrama', description: 'Diagramas de flujo paso a paso' },
  { kind: 'chart', label: 'Gráfica', prefix: 'grafica', description: 'Funciones y datos, como en Excel' },
  { kind: 'circuit', label: 'Circuito', prefix: 'circuito', description: 'Circuitos eléctricos en serie y paralelo' },
  { kind: 'tree', label: 'Árbol', prefix: 'arbol', description: 'Árboles y jerarquías' },
  { kind: 'molecule', label: 'Molécula', prefix: 'molecula', description: 'Estructuras químicas' },
  { kind: 'algorithm', label: 'Algoritmo', prefix: 'algoritmo', description: 'Pseudocódigo numerado' },
  { kind: 'equation', label: 'Ecuación', prefix: 'ecuacion', description: 'Fórmulas, sistemas y matrices' },
];

export const kindInfo = (k: ElementKind) => KINDS.find((x) => x.kind === k)!;

/** ecuacion1, ecuacion2… el primer número libre. */
export function nextName(kind: ElementKind, taken: string[]): string {
  const prefix = kindInfo(kind).prefix;
  for (let i = 1; ; i++) if (!taken.includes(`${prefix}${i}`)) return `${prefix}${i}`;
}

const begin = (name: string) => `% [latexcolab:${name}] — edítalo con Insertar`;
const end = (name: string) => `% [/latexcolab:${name}]`;

/** El texto que se pega en el documento. */
export function wrapForInsert(rec: Pick<ElementRecord, 'name' | 'latex' | 'block'>): string {
  return rec.block ? `${begin(rec.name)}\n${rec.latex}\n${end(rec.name)}` : rec.latex;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Reemplaza el contenido de cada bloque marcado de `name`. Devuelve los cambios a aplicar. */
export function findBlocks(text: string, name: string): { from: number; to: number }[] {
  const re = new RegExp(`^% \\[latexcolab:${escapeRe(name)}\\][^\\n]*\\n([\\s\\S]*?)\\n% \\[/latexcolab:${escapeRe(name)}\\]`, 'gm');
  const out: { from: number; to: number }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const from = m.index + m[0].indexOf('\n') + 1;
    out.push({ from, to: from + m[1].length });
  }
  return out;
}

const PKG_RE = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;

function loadedPackages(head: string): Set<string> {
  const set = new Set<string>();
  for (let m = PKG_RE.exec(head); m; m = PKG_RE.exec(head)) m[1].split(',').forEach((n) => set.add(n.trim()));
  PKG_RE.lastIndex = 0;
  return set;
}

/**
 * Qué hay que agregar al preámbulo de un documento para estos paquetes y líneas.
 * Devuelve inserciones {pos, text} ordenadas de atrás hacia adelante (para aplicarlas en orden).
 */
export function planPreamble(doc: string, packages: Pkg[], preamble: string[]): { pos: number; text: string }[] {
  const bodyAt = doc.indexOf('\\begin{document}');
  if (bodyAt === -1) return [];
  const head = doc.slice(0, bodyAt);
  const loaded = loadedPackages(head);
  const lines: string[] = [];
  const top: string[] = [];
  for (const p of packages) {
    if (p.options && !head.includes(`\\PassOptionsToPackage{${p.options}}{${p.name}}`)) {
      // Antes de \documentclass: así no choca si el paquete ya se cargó sin opciones.
      top.push(`\\PassOptionsToPackage{${p.options}}{${p.name}}`);
    }
    if (!loaded.has(p.name)) {
      lines.push(`\\usepackage{${p.name}}`);
      loaded.add(p.name);
    }
  }
  for (const l of preamble) if (!head.includes(l.split('\n')[0])) lines.push(l);

  const out: { pos: number; text: string }[] = [];
  if (lines.length) {
    // Después del último \usepackage; si no hay, después de \documentclass.
    let pos = -1;
    for (let m = PKG_RE.exec(head); m; m = PKG_RE.exec(head)) pos = head.indexOf('\n', m.index + m[0].length);
    PKG_RE.lastIndex = 0;
    if (pos === -1) {
      const dc = head.search(/\\documentclass/);
      pos = dc === -1 ? 0 : head.indexOf('\n', dc);
    }
    if (pos === -1) pos = head.length;
    out.push({ pos, text: `\n${lines.join('\n')}` });
  }
  if (top.length) out.push({ pos: 0, text: `${top.join('\n')}\n` });
  return out.sort((a, b) => b.pos - a.pos);
}

/** Escapa texto normal para LaTeX, respetando los fragmentos entre $…$ (matemáticas). */
const ESC: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  '#': '\\#',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  $: '\\$',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

export function escapeTex(s: string): string {
  return s
    .split(/(\$[^$]+\$)/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/[\\&%#_{}$~^]/g, (c) => ESC[c])))
    .join('');
}
