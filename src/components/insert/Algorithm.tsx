import { useRef } from 'react';
import { escapeTex, type BuildResult } from '../../lib/elements';
import type { BuilderDef, BuilderProps } from './types';
import { useCaret } from './useCaret';

// Algoritmos: pseudocódigo en español con sangrías (como Python) que se convierte a
// algorithm + algpseudocode con palabras clave en español.

export interface AlgorithmData {
  title: string;
  input: string;
  output: string;
  code: string;
}

const SNIPPETS: [string, string][] = [
  ['x ← valor', '| ← '],
  ['si … entonces', 'si |:\n    '],
  ['si no', 'si no:\n    |'],
  ['mientras …', 'mientras |:\n    '],
  ['para i ← 1 hasta n', 'para i ← 1 hasta |:\n    '],
  ['para cada x en A', 'para cada | en :\n    '],
  ['repetir … hasta que', 'repetir:\n    |\nhasta que '],
  ['función f(x)', 'función |():\n    '],
  ['devolver', 'devolver |'],
  ['// comentario', '// |'],
];

function Editor({ data, onChange }: BuilderProps<AlgorithmData>) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const setCaret = useCaret(ta, data.code);
  const set = (patch: Partial<AlgorithmData>) => onChange({ ...data, ...patch });
  const insert = (snippet: string) => {
    const el = ta.current;
    const at = el?.selectionStart ?? data.code.length;
    // Respeta la sangría de la línea actual.
    const lineStart = data.code.lastIndexOf('\n', at - 1) + 1;
    const indent = /^\s*/.exec(data.code.slice(lineStart))![0];
    const text = snippet.replace(/\n/g, `\n${indent}`);
    const caret = text.indexOf('|');
    const clean = text.replace('|', '');
    const code = data.code.slice(0, at) + clean + data.code.slice(el?.selectionEnd ?? at);
    set({ code });
    setCaret(at + caret);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.key === 'Tab') {
      e.preventDefault();
      const at = el.selectionStart;
      set({ code: `${data.code.slice(0, at)}    ${data.code.slice(el.selectionEnd)}` });
      setCaret(at + 4);
    } else if (e.key === 'Enter') {
      // Nueva línea con la misma sangría; una más si la línea termina en ":".
      e.preventDefault();
      const at = el.selectionStart;
      const lineStart = data.code.lastIndexOf('\n', at - 1) + 1;
      const line = data.code.slice(lineStart, at);
      const indent = /^\s*/.exec(line)![0] + (line.trimEnd().endsWith(':') ? '    ' : '');
      set({ code: `${data.code.slice(0, at)}\n${indent}${data.code.slice(el.selectionEnd)}` });
      setCaret(at + 1 + indent.length);
    }
  };
  return (
    <div className="alg-editor">
      <label className="field-label">
        Nombre del algoritmo
        <input className="text-input" value={data.title} onChange={(e) => set({ title: e.target.value })} placeholder="Búsqueda binaria" />
      </label>
      <div className="two-col">
        <label className="field-label">
          Entrada
          <input className="text-input" value={data.input} onChange={(e) => set({ input: e.target.value })} placeholder="lista ordenada A, valor x" />
        </label>
        <label className="field-label">
          Salida
          <input className="text-input" value={data.output} onChange={(e) => set({ output: e.target.value })} placeholder="posición de x, o -1" />
        </label>
      </div>
      <div className="field-label">Agregar</div>
      <div className="chip-row">
        {SNIPPETS.map(([label, snip]) => (
          <button key={label} className="chip" onClick={() => insert(snip)}>
            {label}
          </button>
        ))}
      </div>
      <label className="field-label" htmlFor="alg-code">
        Pasos <span className="muted">(la sangría marca qué va dentro de cada si / mientras / para)</span>
      </label>
      <textarea id="alg-code" ref={ta} className="code-input" rows={12} value={data.code} onChange={(e) => set({ code: e.target.value })} onKeyDown={onKeyDown} spellCheck={false} />
    </div>
  );
}

/** Texto del pseudocódigo → LaTeX: escapa y convierte ←, ≤, ≥, ≠… a matemáticas. */
function text(s: string): string {
  const sym = s
    .replace(/<-/g, '←')
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/!=/g, '≠');
  return escapeTex(sym)
    .replace(/←/g, '$\\gets$')
    .replace(/≤/g, '$\\leq$')
    .replace(/≥/g, '$\\geq$')
    .replace(/≠/g, '$\\neq$')
    .replace(/×/g, '$\\times$')
    .replace(/÷/g, '$\\div$')
    .replace(/→/g, '$\\to$')
    .replace(/∞/g, '$\\infty$');
}

type Block = { kind: 'If' | 'While' | 'For' | 'ForAll' | 'Function' | 'Repeat'; level: number };

export function toAlgorithmic(code: string): string[] {
  const out: string[] = [];
  const stack: Block[] = [];
  const pad = (n: number) => '    '.repeat(n + 2);
  const close = (level: number, keep?: (b: Block) => boolean) => {
    while (stack.length && stack[stack.length - 1].level >= level) {
      const b = stack[stack.length - 1];
      if (keep?.(b) && b.level === level) return;
      stack.pop();
      if (b.kind !== 'Repeat') out.push(`${pad(b.level)}\\End${b.kind === 'ForAll' ? 'For' : b.kind}`);
    }
  };
  for (const raw of code.replace(/\t/g, '    ').split('\n')) {
    if (!raw.trim()) continue;
    const level = Math.floor(/^ */.exec(raw)![0].length / 4);
    const line = raw.trim().replace(/:$/, '').trim();
    const low = line.toLowerCase();
    const after = (n: number) => text(line.slice(n).trim());
    if (/^(si no si|sino si) /.test(low)) {
      close(level, (b) => b.kind === 'If');
      out.push(`${pad(level)}\\ElsIf{${after(low.indexOf(' si ') + 4)}}`);
    } else if (/^(si no|sino)$/.test(low)) {
      close(level, (b) => b.kind === 'If');
      out.push(`${pad(level)}\\Else`);
    } else if (/^hasta que /.test(low)) {
      close(level + 1);
      const b = stack[stack.length - 1];
      if (b?.kind === 'Repeat' && b.level === level) stack.pop();
      out.push(`${pad(level)}\\Until{${after(10)}}`);
    } else {
      close(level);
      const m = /^(si|mientras|para cada|para|función|funcion)\s+(.*)$/i.exec(line);
      if (m) {
        const k = m[1].toLowerCase();
        const rest = m[2].replace(/\s+(entonces|hacer)$/i, '');
        if (k === 'si') {
          out.push(`${pad(level)}\\If{${text(rest)}}`);
          stack.push({ kind: 'If', level });
        } else if (k === 'mientras') {
          out.push(`${pad(level)}\\While{${text(rest)}}`);
          stack.push({ kind: 'While', level });
        } else if (k === 'para cada') {
          out.push(`${pad(level)}\\ForAll{${text(rest)}}`);
          stack.push({ kind: 'ForAll', level });
        } else if (k === 'para') {
          out.push(`${pad(level)}\\For{${text(rest)}}`);
          stack.push({ kind: 'For', level });
        } else {
          const fm = /^([^(]+)\((.*)\)$/.exec(rest);
          out.push(`${pad(level)}\\Function{${text(fm ? fm[1].trim() : rest)}}{${fm ? text(fm[2]) : ''}}`);
          stack.push({ kind: 'Function', level });
        }
      } else if (low === 'repetir') {
        out.push(`${pad(level)}\\Repeat`);
        stack.push({ kind: 'Repeat', level });
      } else if (/^(devolver|regresar|retornar)\b/.test(low)) {
        out.push(`${pad(level)}\\State \\Return ${after(low.indexOf(' ') > 0 ? low.indexOf(' ') : line.length)}`);
      } else if (line.startsWith('//')) {
        out.push(`${pad(level)}\\State \\Comment{${text(line.slice(2).trim())}}`);
      } else {
        out.push(`${pad(level)}\\State ${text(line)}`);
      }
    }
  }
  close(0);
  return out;
}

const SPANISH = [
  '% LaTeX Colab: algoritmos en español',
  '\\floatname{algorithm}{Algoritmo}',
  '\\algrenewcommand\\algorithmicrequire{\\textbf{Entrada:}}',
  '\\algrenewcommand\\algorithmicensure{\\textbf{Salida:}}',
  '\\algrenewcommand\\algorithmicif{\\textbf{si}}',
  '\\algrenewcommand\\algorithmicthen{\\textbf{entonces}}',
  '\\algrenewcommand\\algorithmicelse{\\textbf{si no}}',
  '\\algrenewcommand\\algorithmicwhile{\\textbf{mientras}}',
  '\\algrenewcommand\\algorithmicdo{\\textbf{hacer}}',
  '\\algrenewcommand\\algorithmicfor{\\textbf{para}}',
  '\\algrenewcommand\\algorithmicforall{\\textbf{para cada}}',
  '\\algrenewcommand\\algorithmicrepeat{\\textbf{repetir}}',
  '\\algrenewcommand\\algorithmicuntil{\\textbf{hasta que}}',
  '\\algrenewcommand\\algorithmicreturn{\\textbf{devolver}}',
  '\\algrenewcommand\\algorithmicfunction{\\textbf{función}}',
  '\\algrenewcommand\\algorithmicend{\\textbf{fin}}',
].join('\n');

function build(d: AlgorithmData, name: string): BuildResult {
  const latex = [
    '\\begin{algorithm}[htbp]',
    `  \\caption{${escapeTex(d.title || 'Algoritmo')}}`,
    `  \\label{alg:${name}}`,
    '  \\begin{algorithmic}[1]',
    d.input && `    \\Require ${text(d.input)}`,
    d.output && `    \\Ensure ${text(d.output)}`,
    ...toAlgorithmic(d.code),
    '  \\end{algorithmic}',
    '\\end{algorithm}',
  ]
    .filter(Boolean)
    .join('\n');
  return { latex, packages: [{ name: 'algorithm' }, { name: 'algpseudocode' }], preamble: [SPANISH], block: true };
}

export const algorithmBuilder: BuilderDef<AlgorithmData> = {
  kind: 'algorithm',
  defaultData: () => ({
    title: 'Búsqueda binaria',
    input: 'lista ordenada A de n elementos, valor x',
    output: 'posición de x en A, o -1 si no está',
    code: 'izq ← 1; der ← n\nmientras izq ≤ der:\n    medio ← (izq + der) / 2\n    si A[medio] = x:\n        devolver medio\n    si no si A[medio] < x:\n        izq ← medio + 1\n    si no:\n        der ← medio - 1\ndevolver -1',
  }),
  build,
  Editor,
};
