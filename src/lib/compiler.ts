import {
  BusyTexRunner,
  LuaLatex,
  PdfLatex,
  XeLatex,
  type CompileResult,
  type DownloadProgress,
  type FileInput,
} from 'texlyre-busytex';
import { basename, dirname, joinPath } from './paths';
import type { Project } from './types';

// El motor (TeX Live 2026 compilado a WebAssembly) corre en un Web Worker dentro
// del navegador de cada usuario: no hay servidor de compilación.
const BASE_PATH = `${import.meta.env.BASE_URL}core/busytex`.replace(/\/+$/, '');
// "recommended" (~200 MB) se descarga al inicio. "extra" (~340 MB: biblatex, csquotes,
// y muchos paquetes más) solo se descarga la primera vez que un documento lo necesita.
const DATA_PACKAGE = `${BASE_PATH}/texlive-recommended.js`;
const EXTRA_DATA_PACKAGE = `${BASE_PATH}/texlive-extra.js`;

export type EngineStatus =
  | { state: 'idle' }
  | { state: 'loading'; percent: number | null }
  | { state: 'ready' }
  | { state: 'error'; message: string };

type Listener = (s: EngineStatus) => void;

let runner: BusyTexRunner | null = null;
let initPromise: Promise<BusyTexRunner> | null = null;
let status: EngineStatus = { state: 'idle' };
const listeners = new Set<Listener>();

function setStatus(s: EngineStatus) {
  status = s;
  listeners.forEach((l) => l(s));
}

export function subscribeEngine(l: Listener): () => void {
  listeners.add(l);
  l(status);
  return () => listeners.delete(l);
}

export function initEngine(): Promise<BusyTexRunner> {
  if (initPromise) return initPromise;
  setStatus({ state: 'loading', percent: null });
  const r = new BusyTexRunner({
    busytexBasePath: BASE_PATH,
    preloadDataPackages: [DATA_PACKAGE],
    catalogDataPackages: [EXTRA_DATA_PACKAGE],
    onDownloadProgress: (p: DownloadProgress) =>
      setStatus({ state: 'loading', percent: p.total > 0 ? p.percent : null }),
  });
  initPromise = r
    .initialize(true)
    .then(() => {
      runner = r;
      setStatus({ state: 'ready' });
      return r;
    })
    .catch((err: unknown) => {
      initPromise = null;
      runner = null;
      setStatus({ state: 'error', message: err instanceof Error ? err.message : String(err) });
      throw err;
    });
  return initPromise;
}

/** Sigue \input, \include y \subfile para saber qué archivos usa el documento principal. */
function collectSources(project: Project): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    const f = project.files[path];
    if (!f || f.kind !== 'text') return;
    const src = stripComments(f.content);
    out.push(src);
    const re = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const raw = m[1].trim();
      const candidates = [raw, `${raw}.tex`, joinPath(dirname(path), raw), joinPath(dirname(path), `${raw}.tex`)];
      const hit = candidates.find((c) => project.files[c]);
      if (hit) visit(hit);
    }
  };
  visit(project.mainFile);
  return out;
}

function stripComments(src: string): string {
  return src.replace(/(^|[^\\])%.*$/gm, '$1');
}

// Paquetes que no trae ningún bundle del motor (babel-spanish, biblatex-apa, apacite…).
// Ojo: deben ser compatibles con TeX Live 2026 (el núcleo de LaTeX del motor). Se agregan con `npm run add-tex-packages <paquete>`.
const EXTRA_BASE = `${import.meta.env.BASE_URL}core/texmf-extra`.replace(/\/+$/, '');
let extraFilesPromise: Promise<FileInput[]> | null = null;
function loadExtraFiles(): Promise<FileInput[]> {
  extraFilesPromise ??= (async () => {
    const res = await fetch(`${EXTRA_BASE}/manifest.json`);
    if (!res.ok) return [];
    const { files } = (await res.json()) as { files: string[] };
    return Promise.all(
      files.map(async (name) => ({
        path: name,
        content: new Uint8Array(await (await fetch(`${EXTRA_BASE}/${encodeURIComponent(name)}`)).arrayBuffer()),
      })),
    );
  })().catch((err) => {
    extraFilesPromise = null;
    console.warn('No se pudieron cargar los paquetes extra', err);
    return [];
  });
  return extraFilesPromise;
}

export interface CompileOutput {
  result: CompileResult;
  ms: number;
  /** El .log de TeX del archivo principal (el pipeline no siempre lo incluye en result.log). */
  texLog: string;
}

// El motor compila una cosa a la vez: el documento y las vistas previas de "Insertar" se turnan.
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

/** Compila un documento suelto (vista previa de un elemento). Devuelve el PDF o el log si falla. */
export function compileSource(source: string, engine: Project['engine'] = 'pdflatex'): Promise<{ pdf?: Uint8Array; log: string }> {
  return exclusive(async () => {
    const r = runner ?? (await initEngine());
    const extras = await loadExtraFiles();
    const Tool = engine === 'xelatex' ? XeLatex : engine === 'lualatex' ? LuaLatex : PdfLatex;
    const result = await new Tool(r).compile({ input: source, mainTexPath: 'preview.tex', additionalFiles: extras, rerun: false });
    let log = result.log;
    try {
      const out = await r.readProjectFiles();
      const f = out.find((x) => x.path === 'preview.log' || x.path.endsWith('/preview.log'));
      if (f) log = typeof f.content === 'string' ? f.content : new TextDecoder().decode(f.content);
    } catch {
      // Sin .log.
    }
    if (status.state === 'loading') setStatus({ state: 'ready' });
    // El motor a veces marca éxito aunque TeX se detuvo sin escribir el PDF.
    return { pdf: result.success && result.pdf?.length ? result.pdf : undefined, log };
  });
}

export function compileProject(project: Project): Promise<CompileOutput> {
  return exclusive(() => compileProjectNow(project));
}

async function compileProjectNow(project: Project): Promise<CompileOutput> {
  const main = project.files[project.mainFile];
  if (!main || main.kind !== 'text') {
    throw new Error(`No se encontró el archivo principal "${project.mainFile}".`);
  }
  const r = runner ?? (await initEngine());

  const sources = collectSources(project).join('\n');
  const usesBiblatex = /\\usepackage\s*(\[[^\]]*\])?\s*\{biblatex\}/.test(sources);
  const biblatexWithBibtex = /\\usepackage\s*\[[^\]]*backend\s*=\s*bibtex[^\]]*\]\s*\{biblatex\}/.test(sources);
  const biber = usesBiblatex && !biblatexWithBibtex;
  const bibtex = !biber && (/\\bibliography\s*\{/.test(sources) || biblatexWithBibtex);

  // El motor compila desde la carpeta del documento principal. Para que las rutas
  // (\input, \includegraphics, \bibliography) sean relativas a la RAÍZ del proyecto,
  // como en Overleaf, un documento dentro de una carpeta se compila a través de un
  // archivo envoltorio en la raíz que solo hace \input de él.
  const nested = dirname(project.mainFile) !== '';
  const mainTexPath = nested ? `latexcolab-${basename(project.mainFile)}` : project.mainFile;
  const input = nested ? `\\input{${project.mainFile}}\n` : main.content;

  const projectFiles: FileInput[] = Object.entries(project.files)
    .filter(([path]) => nested || path !== project.mainFile)
    .map(([path, f]) => ({ path, content: f.content }));
  // Los archivos del proyecto tienen prioridad sobre los paquetes extra.
  const extras = (await loadExtraFiles()).filter((f) => !(f.path in project.files));
  const additionalFiles = [...extras, ...projectFiles];

  const Tool = project.engine === 'xelatex' ? XeLatex : project.engine === 'lualatex' ? LuaLatex : PdfLatex;
  const t0 = performance.now();
  const result = await new Tool(r).compile({
    input,
    mainTexPath,
    additionalFiles,
    bibtex,
    biber,
    rerun: true,
  });
  let texLog = '';
  try {
    const logName = mainTexPath.replace(/\.tex$/, '.log');
    const out = await r.readProjectFiles();
    const log = out.find((f) => f.path === logName || f.path.endsWith(`/${logName}`));
    if (log) texLog = typeof log.content === 'string' ? log.content : new TextDecoder().decode(log.content);
  } catch {
    // Sin .log: nos quedamos con result.log.
  }

  // Si durante la compilación se descargó "extra", el motor vuelve a estar listo.
  if (status.state === 'loading') setStatus({ state: 'ready' });
  if (import.meta.env.DEV) Object.assign(globalThis, { __lastCompile: result, __runner: r });
  return { result, ms: performance.now() - t0, texLog };
}
