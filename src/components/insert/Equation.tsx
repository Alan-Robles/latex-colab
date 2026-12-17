import katex from 'katex';
import 'katex/dist/katex.min.css';
import { useMemo, useRef, useState } from 'react';
import type { BuildResult } from '../../lib/elements';
import type { BuilderDef, BuilderProps } from './types';
import { useCaret } from './useCaret';

// Constructor de ecuaciones estilo Wolfram|Alpha: botones que insertan plantillas en el
// cursor del código (| marca dónde queda el cursor) y una vista previa al instante (KaTeX).

export interface EquationData {
  code: string;
  mode: 'equation' | 'equation*' | 'inline' | 'align';
}

type Btn = { label: string; insert: string; title?: string };

// `show` es lo que se dibuja en el botón (con □ como hueco), `insert` lo que se escribe.
const b = (show: string, insert: string, title?: string): Btn => ({ label: show, insert, title });

const PALETTE: { tab: string; items: Btn[] }[] = [
  {
    tab: 'Básico',
    items: [
      b('\\frac{□}{□}', '\\frac{|}{}', 'Fracción'),
      b('\\sqrt{□}', '\\sqrt{|}', 'Raíz cuadrada'),
      b('\\sqrt[n]{□}', '\\sqrt[|]{}', 'Raíz n-ésima'),
      b('□^{□}', '^{|}', 'Potencia'),
      b('□_{□}', '_{|}', 'Subíndice'),
      b('\\left( □ \\right)', '\\left( | \\right)', 'Paréntesis que crecen'),
      b('\\left[ □ \\right]', '\\left[ | \\right]', 'Corchetes que crecen'),
      b('\\left| □ \\right|', '\\left| | \\right|', 'Valor absoluto'),
      b('\\pm', '\\pm '),
      b('\\times', '\\times '),
      b('\\cdot', '\\cdot '),
      b('\\div', '\\div '),
      b('\\overline{□}', '\\overline{|}', 'Barra / promedio'),
      b('\\hat{□}', '\\hat{|}', 'Gorro'),
      b('\\vec{□}', '\\vec{|}', 'Vector'),
      b('\\dot{□}', '\\dot{|}', 'Derivada (punto)'),
      b('\\text{abc}', '\\text{|}', 'Texto normal'),
      b('\\infty', '\\infty '),
    ],
  },
  {
    tab: 'Cálculo',
    items: [
      b('\\int □ \\,dx', '\\int | \\, dx', 'Integral'),
      b('\\int_{a}^{b}', '\\int_{|}^{} \\, dx', 'Integral definida'),
      b('\\iint', '\\iint | \\, dA', 'Integral doble'),
      b('\\oint', '\\oint | \\, ds', 'Integral de línea'),
      b('\\sum_{i=1}^{n}', '\\sum_{i=1}^{n} |', 'Sumatoria'),
      b('\\prod_{i=1}^{n}', '\\prod_{i=1}^{n} |', 'Productoria'),
      b('\\lim_{x \\to a}', '\\lim_{x \\to |} ', 'Límite'),
      b('\\frac{d}{dx}', '\\frac{d}{dx} |', 'Derivada'),
      b('\\frac{d^2 y}{dx^2}', '\\frac{d^{2}|}{dx^{2}}', 'Segunda derivada'),
      b('\\frac{\\partial f}{\\partial x}', '\\frac{\\partial |}{\\partial x}', 'Derivada parcial'),
      b('\\nabla', '\\nabla '),
      b('\\Delta', '\\Delta '),
      b("f'(x)", "f'(|)"),
      b('e^{□}', 'e^{|}', 'Exponencial'),
      b('\\ln(□)', '\\ln\\left(|\\right)'),
      b('\\log_{□}', '\\log_{|}'),
    ],
  },
  {
    tab: 'Griego',
    items: 'alpha beta gamma delta epsilon varepsilon zeta eta theta lambda mu nu xi pi rho sigma tau phi varphi chi psi omega Gamma Delta Theta Lambda Pi Sigma Phi Psi Omega'
      .split(' ')
      .map((g) => b(`\\${g}`, `\\${g} `)),
  },
  {
    tab: 'Relaciones',
    items: [
      ['=', '= '],
      ['\\neq', '\\neq '],
      ['\\approx', '\\approx '],
      ['\\equiv', '\\equiv '],
      ['<', '< '],
      ['>', '> '],
      ['\\leq', '\\leq '],
      ['\\geq', '\\geq '],
      ['\\propto', '\\propto '],
      ['\\sim', '\\sim '],
      ['\\to', '\\to '],
      ['\\Rightarrow', '\\Rightarrow '],
      ['\\Leftrightarrow', '\\Leftrightarrow '],
      ['\\mapsto', '\\mapsto '],
    ].map(([s, i]) => b(s, i)),
  },
  {
    tab: 'Conjuntos',
    items: [
      ['\\in', '\\in '],
      ['\\notin', '\\notin '],
      ['\\subset', '\\subset '],
      ['\\subseteq', '\\subseteq '],
      ['\\cup', '\\cup '],
      ['\\cap', '\\cap '],
      ['\\emptyset', '\\emptyset '],
      ['\\forall', '\\forall '],
      ['\\exists', '\\exists '],
      ['\\neg', '\\neg '],
      ['\\land', '\\land '],
      ['\\lor', '\\lor '],
      ['\\mathbb{R}', '\\mathbb{R}'],
      ['\\mathbb{N}', '\\mathbb{N}'],
      ['\\mathbb{Z}', '\\mathbb{Z}'],
      ['\\mathbb{C}', '\\mathbb{C}'],
      ['\\{ □ \\}', '\\{ | \\}'],
    ].map(([s, i]) => b(s, i)),
  },
  {
    tab: 'Funciones',
    items: ['sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'exp', 'max', 'min', 'det'].map((f) =>
      b(`\\${f}`, `\\${f}\\left(|\\right)`),
    ),
  },
  {
    tab: 'Estadística',
    items: [
      b('\\bar{x}', '\\bar{x}', 'Media muestral'),
      b('\\mu', '\\mu ', 'Media poblacional'),
      b('\\sigma^2', '\\sigma^{2}', 'Varianza'),
      b('\\hat{\\beta}', '\\hat{\\beta}', 'Estimador'),
      b('P(A \\mid B)', 'P(| \\mid )', 'Probabilidad condicional'),
      b('E[X]', 'E\\left[|\\right]', 'Esperanza'),
      b('\\binom{n}{k}', '\\binom{|}{}', 'Combinaciones'),
      b('n!', '!'),
      b('\\sum_{i=1}^{n} x_i', '\\sum_{i=1}^{n} x_{i}', 'Suma de datos'),
      b('\\sqrt{\\frac{1}{n}\\sum (x_i-\\bar{x})^2}', '\\sqrt{\\frac{1}{n}\\sum_{i=1}^{n} (x_{i}-\\bar{x})^{2}}', 'Desviación estándar'),
    ],
  },
];

/** Plantillas que piden un tamaño (matrices, sistemas). El cursor queda en la primera celda. */
function grid(env: string, rows: number, cols: number): string {
  const lines = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => (r === 0 && c === 0 ? '|' : '')).join(' & '),
  );
  return `\\begin{${env}}\n  ${lines.join(' \\\\\n  ')}\n\\end{${env}}`;
}

const MODES: { value: EquationData['mode']; label: string; hint: string }[] = [
  { value: 'equation', label: 'Numerada', hint: 'Centrada, con número (1)' },
  { value: 'equation*', label: 'Sin número', hint: 'Centrada, sin número' },
  { value: 'align', label: 'Varias líneas', hint: 'Alinea en & y separa con \\\\' },
  { value: 'inline', label: 'En el texto', hint: 'Dentro del párrafo, entre $…$' },
];

function Editor({ data, name, onChange }: BuilderProps<EquationData>) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const setCaret = useCaret(ta, data.code);
  const [tab, setTab] = useState(PALETTE[0].tab);
  const [size, setSize] = useState({ rows: 2, cols: 2 });

  const insert = (snippet: string) => {
    const el = ta.current;
    const start = el?.selectionStart ?? data.code.length;
    const end = el?.selectionEnd ?? data.code.length;
    const caret = snippet.indexOf('|');
    const clean = snippet.replace('|', '');
    // Si hay texto seleccionado, va dentro del primer hueco: seleccionar "x" y pulsar √ da √x.
    const selected = data.code.slice(start, end);
    const text = caret >= 0 && selected ? clean.slice(0, caret) + selected + clean.slice(caret) : clean;
    const code = data.code.slice(0, start) + text + data.code.slice(end);
    onChange({ ...data, code });
    setCaret(start + (caret >= 0 ? caret + (selected ? selected.length : 0) : text.length));
  };

  // "Matrices" no está en la paleta (tiene su propio panel): sin esto la app se caía.
  const items = PALETTE.find((p) => p.tab === tab)?.items ?? [];
  const rendered = useMemo(
    () =>
      items.map((it) => ({
        ...it,
        html: katex.renderToString(it.label, { throwOnError: false, displayMode: false }),
      })),
    [items],
  );

  return (
    <div className="eq-editor">
      <div className="seg" role="tablist" aria-label="Categorías">
        {[...PALETTE.map((p) => p.tab), 'Matrices'].map((t) => (
          <button key={t} role="tab" aria-selected={t === tab} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Matrices' ? (
        <div className="eq-matrix">
          <label>
            Filas
            <input type="number" min={1} max={8} value={size.rows} onChange={(e) => setSize({ ...size, rows: Math.max(1, Math.min(8, +e.target.value || 1)) })} />
          </label>
          <label>
            Columnas
            <input type="number" min={1} max={8} value={size.cols} onChange={(e) => setSize({ ...size, cols: Math.max(1, Math.min(8, +e.target.value || 1)) })} />
          </label>
          <div className="eq-matrix-btns">
            <button className="btn" onClick={() => insert(grid('pmatrix', size.rows, size.cols))}>( ) Matriz</button>
            <button className="btn" onClick={() => insert(grid('bmatrix', size.rows, size.cols))}>[ ] Matriz</button>
            <button className="btn" onClick={() => insert(grid('vmatrix', size.rows, size.cols))}>| | Determinante</button>
            <button className="btn" onClick={() => insert(grid('cases', size.rows, Math.min(size.cols, 2)))}>{'{'} Sistema / por partes</button>
          </div>
          <p className="hint">Separa columnas con &amp; y filas con \\. Elige el tamaño y pulsa un tipo.</p>
        </div>
      ) : (
        <div className="eq-palette">
          {rendered.map((it, k) => (
            <button key={k} className="eq-key" title={it.title ?? it.insert.replace('|', '')} onClick={() => insert(it.insert)} dangerouslySetInnerHTML={{ __html: it.html }} />
          ))}
        </div>
      )}

      <label className="field-label" htmlFor="eq-code">
        Código LaTeX <span className="muted">(también puedes escribir aquí)</span>
      </label>
      <textarea
        id="eq-code"
        ref={ta}
        className="code-input"
        spellCheck={false}
        value={data.code}
        onChange={(e) => onChange({ ...data, code: e.target.value })}
        rows={5}
        placeholder="Pulsa los botones o escribe, p. ej. x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}"
      />

      <div className="field-label">Cómo se muestra</div>
      <div className="mode-grid">
        {MODES.map((m) => (
          <button key={m.value} className={`mode${data.mode === m.value ? ' on' : ''}`} onClick={() => onChange({ ...data, mode: m.value })}>
            <strong>{m.label}</strong>
            <span>{m.hint}</span>
          </button>
        ))}
      </div>
      {data.mode === 'equation' && (
        <p className="hint">
          Para citarla en el texto: <code>\eqref{'{'}eq:{name}{'}'}</code>
        </p>
      )}
    </div>
  );
}

function Preview({ data }: { data: EquationData }) {
  const { html, error } = useMemo(() => {
    const src = data.code.trim() || '\\text{Tu ecuación aparecerá aquí}';
    try {
      const body = data.mode === 'align' ? `\\begin{aligned}${src}\\end{aligned}` : src;
      return { html: katex.renderToString(body, { displayMode: data.mode !== 'inline', throwOnError: true }), error: null };
    } catch (err) {
      return { html: '', error: err instanceof Error ? err.message.replace(/^KaTeX parse error: /, '') : String(err) };
    }
  }, [data.code, data.mode]);
  return (
    <div className="eq-preview">
      {error ? <div className="preview-error">Revisa el código: {error}</div> : <div dangerouslySetInnerHTML={{ __html: html }} />}
      {data.mode === 'equation' && !error && <span className="eq-number">(1)</span>}
    </div>
  );
}

function build(data: EquationData, name: string): BuildResult {
  const code = data.code.trim() || '{}';
  const indented = code
    .split('\n')
    .map((l) => `  ${l}`)
    .join('\n');
  const latex =
    data.mode === 'inline'
      ? `$${code.replace(/\s*\n\s*/g, ' ')}$`
      : data.mode === 'equation'
        ? `\\begin{equation}\n${indented}\n  \\label{eq:${name}}\n\\end{equation}`
        : data.mode === 'align'
          ? `\\begin{align}\n${indented}\n\\end{align}`
          : `\\begin{equation*}\n${indented}\n\\end{equation*}`;
  return { latex, packages: [{ name: 'amsmath' }, { name: 'amssymb' }], preamble: [], block: data.mode !== 'inline' };
}

export const equationBuilder: BuilderDef<EquationData> = {
  kind: 'equation',
  defaultData: () => ({ code: '', mode: 'equation' }),
  build,
  Editor,
  Preview,
};

export function EquationThumb({ data }: { data: EquationData }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(data.mode === 'align' ? `\\begin{aligned}${data.code}\\end{aligned}` : data.code || '\\square', {
        displayMode: true,
        throwOnError: false,
      });
    } catch {
      return '';
    }
  }, [data.code, data.mode]);
  return <div className="thumb-eq" dangerouslySetInnerHTML={{ __html: html }} />;
}
