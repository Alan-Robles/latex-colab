import { snippetCompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { COMMANDS, ENVIRONMENTS, PACKAGES } from './latexCommands';

// Sugerencias al escribir LaTeX:
// - "\" → comandos por popularidad, solo los que empiezan con lo escrito (\text → \textbf, \textit…).
// - \begin{ / \end{ → entornos.   \ref{ \eqref{ … → etiquetas del proyecto.
// - \cite{ \parencite{ … → claves de los .bib.   \includegraphics{ → imágenes.   \input{ → .tex.
// - \usepackage{ → paquetes comunes.   Los comandos de \newcommand del proyecto también aparecen.

export interface ProjectInfo {
  labels: { name: string; file: string }[];
  bibKeys: { key: string; title: string }[];
  files: string[];
  userCommands: { name: string; args: number; file: string }[];
}

const COMMAND_OPTIONS: Completion[] = COMMANDS.map(([label, template, detail]) =>
  snippetCompletion(template, { label, detail, type: label.startsWith('\\begin{') ? 'class' : 'keyword' }),
);

const IMAGE_EXT = /\.(png|jpe?g|pdf|eps|svg)$/i;

/** Lee etiquetas, claves de bibliografía y comandos propios de los textos del proyecto. */
export function scanProject(texts: { path: string; text: string }[]): ProjectInfo {
  const labels: ProjectInfo['labels'] = [];
  const bibKeys: ProjectInfo['bibKeys'] = [];
  const userCommands: ProjectInfo['userCommands'] = [];
  for (const { path, text } of texts) {
    if (path.endsWith('.bib')) {
      const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g;
      for (let m = re.exec(text); m; m = re.exec(text)) {
        if (/^(string|comment|preamble)$/i.test(m[1])) continue;
        // title = {The {\TeX}book}, → The TeXbook (la línea completa, sin llaves ni comandos).
        const t = /\btitle\s*=\s*(.+)/i.exec(m[3]);
        const title = t
          ? t[1].trim().replace(/,\s*$/, '').replace(/^["{]|["}]$/g, '').replace(/\\[a-zA-Z]+\s*/g, (c) => c.slice(1).trim()).replace(/[{}"]/g, '').trim()
          : m[1];
        bibKeys.push({ key: m[2], title });
      }
      continue;
    }
    const clean = text.replace(/(^|[^\\])%.*$/gm, '$1');
    for (const m of clean.matchAll(/\\label\{([^}]+)\}/g)) labels.push({ name: m[1], file: path });
    for (const m of clean.matchAll(/\\(?:re)?newcommand\*?\s*\{?\\([a-zA-Z@]+)\}?\s*(?:\[(\d)\])?/g)) {
      userCommands.push({ name: m[1], args: Number(m[2] ?? 0), file: path });
    }
    for (const m of clean.matchAll(/\\DeclareMathOperator\*?\s*\{\\([a-zA-Z]+)\}/g)) userCommands.push({ name: m[1], args: 0, file: path });
  }
  return { labels, bibKeys, files: texts.map((t) => t.path), userCommands };
}

export function latexCompletion(getInfo: () => { info: ProjectInfo; allFiles: string[] }): CompletionSource {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const nextChar = ctx.state.sliceDoc(ctx.pos, ctx.pos + 1);
    // Si el editor ya cerró la llave, la sugerencia la reemplaza.
    const to = nextChar === '}' ? ctx.pos + 1 : ctx.pos;

    // ---- Argumentos: \cmd{lo que va aquí ----
    const arg = /\\([a-zA-Z]+)\*?(?:\[[^\]]*\])*\{([^{}]*)$/.exec(before);
    if (arg) {
      const cmd = arg[1];
      const typed = arg[2];
      const start = ctx.pos - typed.length;
      const close = (text: string) => (nextChar === '}' ? text : `${text}}`);
      const { info, allFiles } = getInfo();

      if (cmd === 'begin' || cmd === 'end') {
        const options: Completion[] = ENVIRONMENTS.map(([name, body, detail]) =>
          cmd === 'begin'
            ? snippetCompletion(`${name}}\n\t${body}\n\\end{${name}}`, { label: name, detail, type: 'class' })
            : { label: name, detail, type: 'class', apply: close(name) },
        );
        return { from: start, to, options, validFor: /^[\w*]*$/ };
      }
      if (/^(ref|eqref|autoref|cref|Cref|pageref|nameref|vref)$/.test(cmd)) {
        return { from: start, to, options: info.labels.map((l) => ({ label: l.name, detail: l.file, type: 'variable', apply: close(l.name) })), validFor: /^[^}]*$/ };
      }
      if (/cite/i.test(cmd)) {
        // Varias claves: \cite{a, b} → se completa solo la última.
        const lastComma = typed.lastIndexOf(',');
        const from = start + lastComma + 1 + (/^\s*/.exec(typed.slice(lastComma + 1))?.[0].length ?? 0);
        return {
          from,
          to: ctx.pos,
          // Cierra la llave si el editor no la había cerrado ya.
          options: info.bibKeys.map((b) => ({ label: b.key, detail: b.title, type: 'text', apply: /^[\s]*[,}]/.test(ctx.state.sliceDoc(ctx.pos, ctx.pos + 3)) ? b.key : `${b.key}}` })),
          validFor: /^[^,}\s]*$/,
        };
      }
      if (cmd === 'includegraphics') {
        const imgs = allFiles.filter((f) => IMAGE_EXT.test(f));
        return { from: start, to, options: imgs.map((f) => ({ label: f, type: 'text', apply: close(f) })), validFor: /^[^}]*$/ };
      }
      if (cmd === 'input' || cmd === 'include' || cmd === 'subfile') {
        const tex = allFiles.filter((f) => f.endsWith('.tex')).map((f) => f.replace(/\.tex$/, ''));
        return { from: start, to, options: tex.map((f) => ({ label: f, type: 'text', apply: close(f) })), validFor: /^[^}]*$/ };
      }
      if (cmd === 'bibliography' || cmd === 'addbibresource') {
        const bibs = allFiles.filter((f) => f.endsWith('.bib')).map((f) => (cmd === 'bibliography' ? f.replace(/\.bib$/, '') : f));
        return { from: start, to, options: bibs.map((f) => ({ label: f, type: 'text', apply: close(f) })), validFor: /^[^}]*$/ };
      }
      if (cmd === 'usepackage' || cmd === 'RequirePackage') {
        const lastComma = typed.lastIndexOf(',');
        return { from: start + lastComma + 1, to: ctx.pos, options: PACKAGES.map((p) => ({ label: p, type: 'namespace' })), validFor: /^[\w-]*$/ };
      }
      return null;
    }

    // ---- Comandos: \loquesea ----
    const word = ctx.matchBefore(/\\[a-zA-Z@]*\*?$/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    const typed = word.text.toLowerCase();
    const exact = word.text;
    const { info } = getInfo();
    const own: Completion[] = info.userCommands.map((c) =>
      snippetCompletion(`\\${c.name}${'{${}}'.repeat(c.args)}`, { label: `\\${c.name}`, detail: `tu comando · ${c.file}`, type: 'function' }),
    );
    const all = [...own, ...COMMAND_OPTIONS];
    // Primero los que empiezan exactamente igual (respeta mayúsculas), luego sin distinguirlas.
    const seen = new Set<string>();
    const options: Completion[] = [];
    for (const pass of [(l: string) => l.startsWith(exact), (l: string) => l.toLowerCase().startsWith(typed)]) {
      for (const o of all) {
        if (!seen.has(o.label) && pass(o.label)) {
          seen.add(o.label);
          options.push(o);
        }
      }
    }
    if (!options.length) return null;
    // filter: false → se muestran en este orden (popularidad), sin reordenar.
    return { from: word.from, options, filter: false, getMatch: () => [0, word.text.length] };
  };
}
