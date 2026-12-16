const TEXT_EXTENSIONS = new Set([
  'tex', 'bib', 'sty', 'cls', 'bst', 'bbx', 'cbx', 'cfg', 'def', 'clo', 'ltx',
  'txt', 'md', 'csv', 'tsv', 'dat', 'json', 'xml', 'py', 'm', 'r', 'js', 'ts',
  'c', 'cpp', 'h', 'java', 'sql', 'yml', 'yaml', 'gitignore', 'latexmkrc',
]);

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

export function extOf(path: string): string {
  const base = basename(path);
  const i = base.lastIndexOf('.');
  return i === -1 ? base.toLowerCase() : base.slice(i + 1).toLowerCase();
}

export function isTextPath(path: string): boolean {
  return TEXT_EXTENSIONS.has(extOf(path));
}

export function imageMime(path: string): string | undefined {
  return IMAGE_MIME[extOf(path)];
}

export function basename(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** Normaliza una ruta escrita por el usuario: quita barras sobrantes, "./" y espacios. */
export function normalizePath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.')
    .join('/');
}

export function isValidPath(path: string): boolean {
  return path.length > 0 && !path.split('/').some((s) => s === '..');
}

/** Todas las carpetas padre de una ruta: "a/b/c.tex" -> ["a", "a/b"]. */
export function parentFolders(path: string): string[] {
  const parts = path.split('/');
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
  return out;
}
