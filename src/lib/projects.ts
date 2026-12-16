import JSZip from 'jszip';
import { isTextPath, parentFolders } from './paths';
import type { Project, ProjectFile } from './types';

export function newId(): string {
  return crypto.randomUUID();
}

export function blankProject(name: string): Project {
  return {
    id: newId(),
    name,
    mainFile: 'main.tex',
    engine: 'pdflatex',
    folders: ['figuras'],
    updatedAt: Date.now(),
    files: {
      'main.tex': {
        kind: 'text',
        content: String.raw`\documentclass[12pt]{article}
\usepackage[spanish]{babel}
\usepackage{graphicx}
\usepackage{amsmath}

\title{${name}}
\author{Equipo}
\date{\today}

\begin{document}
\maketitle

\section{Introducción}
Escribe aquí.

\end{document}
`,
      },
      'referencias.bib': { kind: 'text', content: '' },
    },
  };
}

/** Genera una gráfica PNG de ejemplo para la carpeta figuras/. */
async function samplePng(): Promise<Uint8Array> {
  const w = 640;
  const h = 360;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#999';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(50, 20);
  ctx.lineTo(50, h - 40);
  ctx.lineTo(w - 20, h - 40);
  ctx.stroke();
  const series: [string, (x: number) => number][] = [
    ['#2a6fdb', (x) => Math.sin(x)],
    ['#e07a1f', (x) => Math.cos(x) * 0.6],
  ];
  for (const [color, f] of series) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let px = 0; px <= w - 70; px++) {
      const x = (px / (w - 70)) * Math.PI * 4;
      const y = (h - 60) / 2 + 10 - f(x) * ((h - 80) / 2);
      if (px === 0) ctx.moveTo(50 + px, y);
      else ctx.lineTo(50 + px, y);
    }
    ctx.stroke();
  }
  const blob: Blob = await new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo generar la imagen'))), 'image/png'),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

const PREAMBLE = String.raw`\documentclass[12pt]{article}
\usepackage[spanish]{babel}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{geometry}
\geometry{margin=2.5cm}
\usepackage{graphicx}
\graphicspath{{figuras/}}
\usepackage{amsmath}
\usepackage{booktabs}
\usepackage[hidelinks]{hyperref}
`;

export async function sampleProject(): Promise<Project> {
  const files: Record<string, ProjectFile> = {
    'entrega1.tex': {
      kind: 'text',
      content: String.raw`${PREAMBLE}
\title{Entrega 1: Planteamiento del problema}
\author{Equipo 3}
\date{\today}

\begin{document}
\maketitle

\input{secciones/introduccion}

\section{Metodología}
Usamos el modelo de la ecuación~\eqref{eq:modelo}:
\begin{equation}
  y(t) = A \sin(\omega t) + B \cos(\omega t)
  \label{eq:modelo}
\end{equation}

\begin{figure}[h]
  \centering
  \includegraphics[width=0.7\linewidth]{grafica-ejemplo}
  \caption{Gráfica de ejemplo guardada en la carpeta \texttt{figuras/}.}
  \label{fig:ejemplo}
\end{figure}

La figura~\ref{fig:ejemplo} muestra ambas componentes del modelo.

\begin{table}[h]
  \centering
  \begin{tabular}{lrr}
    \toprule
    Parámetro & Valor & Unidad \\
    \midrule
    $A$ & 1.0 & m \\
    $B$ & 0.6 & m \\
    \bottomrule
  \end{tabular}
  \caption{Parámetros del modelo.}
\end{table}

\bibliographystyle{plain}
\bibliography{referencias}

\end{document}
`,
    },
    'entrega2.tex': {
      kind: 'text',
      content: String.raw`${PREAMBLE}
\title{Entrega 2: Resultados preliminares}
\author{Equipo 3}
\date{\today}

\begin{document}
\maketitle

\input{secciones/introduccion}

\section{Resultados}
Aquí van los resultados de la segunda entrega, citando de nuevo
la misma bibliografía compartida~\cite{lamport1994}.

\bibliographystyle{plain}
\bibliography{referencias}

\end{document}
`,
    },
    'entrega_final.tex': {
      kind: 'text',
      content: String.raw`${PREAMBLE}
\title{Entrega final}
\author{Equipo 3}
\date{\today}

\begin{document}
\maketitle
\tableofcontents

\input{secciones/introduccion}

\section{Conclusiones}
Conclusiones del proyecto.

\bibliographystyle{plain}
\bibliography{referencias}

\end{document}
`,
    },
    'secciones/introduccion.tex': {
      kind: 'text',
      content: String.raw`\section{Introducción}
Este archivo vive en la carpeta \texttt{secciones/} y lo incluyen las tres
entregas con \verb|\input{secciones/introduccion}|. Si alguien lo edita,
cambia en todas.

Como referencia general usamos a \cite{knuth1984} y \cite{lamport1994}.
`,
    },
    'referencias.bib': {
      kind: 'text',
      content: `@book{knuth1984,
  author    = {Donald E. Knuth},
  title     = {The {\\TeX}book},
  publisher = {Addison-Wesley},
  year      = {1984}
}

@book{lamport1994,
  author    = {Leslie Lamport},
  title     = {{\\LaTeX}: A Document Preparation System},
  edition   = {2},
  publisher = {Addison-Wesley},
  year      = {1994}
}
`,
    },
    'figuras/grafica-ejemplo.png': { kind: 'binary', content: await samplePng() },
  };
  return {
    id: newId(),
    name: 'Proyecto de ejemplo',
    mainFile: 'entrega1.tex',
    engine: 'pdflatex',
    folders: ['figuras', 'secciones'],
    updatedAt: Date.now(),
    files,
  };
}

export async function exportZip(project: Project): Promise<Blob> {
  const zip = new JSZip();
  for (const folder of project.folders) zip.folder(folder);
  for (const [path, f] of Object.entries(project.files)) zip.file(path, f.content);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

/** Importa un .zip (por ejemplo, exportado de Overleaf o Prism). */
export async function importZip(file: File): Promise<Project> {
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter(
    (e) => !e.name.startsWith('__MACOSX/') && !e.name.split('/').some((s) => s === '.DS_Store'),
  );
  let paths = entries.map((e) => e.name);

  // Si todo viene dentro de una sola carpeta, la quitamos.
  const tops = new Set(paths.map((p) => p.split('/')[0]));
  const strip = tops.size === 1 && paths.every((p) => p.includes('/')) ? `${[...tops][0]}/` : '';
  paths = paths.map((p) => p.slice(strip.length));

  const files: Record<string, ProjectFile> = {};
  const folders = new Set<string>();
  await Promise.all(
    entries.map(async (e, i) => {
      const path = paths[i].replace(/\/$/, '');
      if (!path) return;
      if (e.dir) {
        folders.add(path);
        return;
      }
      parentFolders(path).forEach((f) => folders.add(f));
      files[path] = isTextPath(path)
        ? { kind: 'text', content: await e.async('string') }
        : { kind: 'binary', content: await e.async('uint8array') };
    }),
  );

  const texFiles = Object.keys(files).filter((p) => p.endsWith('.tex'));
  const withClass = texFiles.filter((p) => {
    const f = files[p];
    return f.kind === 'text' && /^[^%\n]*\\documentclass/m.test(f.content);
  });
  const mainFile =
    withClass.find((p) => p === 'main.tex') ?? withClass.sort((a, b) => a.length - b.length)[0] ?? texFiles[0] ?? 'main.tex';

  return {
    id: newId(),
    name: file.name.replace(/\.zip$/i, ''),
    mainFile,
    engine: 'pdflatex',
    folders: [...folders],
    updatedAt: Date.now(),
    files,
  };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
