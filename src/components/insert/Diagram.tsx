import { escapeTex, type BuildResult } from '../../lib/elements';
import { ColorDot, nodeColor } from './ColorDot';
import type { BuilderDef, BuilderProps } from './types';

// Diagramas de flujo con TikZ: una lista de pasos de arriba abajo. Las decisiones siguen
// hacia abajo con "Sí" y pueden mandar el "No" a cualquier otro paso (ciclos incluidos).

export interface Step {
  id: string;
  shape: 'start' | 'process' | 'decision' | 'io' | 'end';
  text: string;
  /** Para decisiones: a qué paso va el "No" (índice), o -1 para nada. */
  no: number;
  /** Color de LaTeX (red, blue…) o '' para el de su forma. */
  color?: string;
}

export interface DiagramData {
  steps: Step[];
  caption: string;
}

const SHAPES: { value: Step['shape']; label: string }[] = [
  { value: 'start', label: 'Inicio' },
  { value: 'process', label: 'Proceso' },
  { value: 'decision', label: 'Decisión' },
  { value: 'io', label: 'Entrada / salida' },
  { value: 'end', label: 'Fin' },
];

function Editor({ data, onChange }: BuilderProps<DiagramData>) {
  const set = (patch: Partial<DiagramData>) => onChange({ ...data, ...patch });
  const setStep = (i: number, patch: Partial<Step>) => set({ steps: data.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= data.steps.length) return;
    const steps = [...data.steps];
    [steps[i], steps[j]] = [steps[j], steps[i]];
    // Las flechas "No" siguen apuntando al mismo paso.
    set({ steps: steps.map((s) => ({ ...s, no: s.no === i ? j : s.no === j ? i : s.no })) });
  };
  const remove = (i: number) =>
    set({ steps: data.steps.filter((_, k) => k !== i).map((s) => ({ ...s, no: s.no === i ? -1 : s.no > i ? s.no - 1 : s.no })) });
  const add = () => {
    const at = Math.max(0, data.steps.length - (data.steps[data.steps.length - 1]?.shape === 'end' ? 1 : 0));
    const steps = [...data.steps];
    steps.splice(at, 0, { id: crypto.randomUUID(), shape: 'process', text: 'Nuevo paso', no: -1 });
    set({ steps: steps.map((s, k) => (k === at ? s : { ...s, no: s.no >= at ? s.no + 1 : s.no })) });
  };

  return (
    <div className="dg-editor">
      <div className="field-label">Pasos (de arriba abajo)</div>
      {data.steps.map((s, i) => (
        <div key={s.id} className="step-row">
          <span className="step-num">{i + 1}</span>
          <ColorDot value={s.color ?? ''} onChange={(color) => setStep(i, { color })} label={`paso ${i + 1}`} auto={AUTO_CSS[s.shape]} />
          <select className="select" value={s.shape} onChange={(e) => setStep(i, { shape: e.target.value as Step['shape'] })} aria-label={`Forma del paso ${i + 1}`}>
            {SHAPES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <input className="text-input" value={s.text} onChange={(e) => setStep(i, { text: e.target.value })} aria-label={`Texto del paso ${i + 1}`} />
          {s.shape === 'decision' && (
            <select className="select" value={s.no} onChange={(e) => setStep(i, { no: +e.target.value })} aria-label="Si la respuesta es No, ir a">
              <option value={-1}>No → (ninguno)</option>
              {data.steps.map((_, k) =>
                k === i ? null : (
                  <option key={k} value={k}>
                    No → paso {k + 1}
                  </option>
                ),
              )}
            </select>
          )}
          <div className="step-actions">
            <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir">
              ↑
            </button>
            <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === data.steps.length - 1} aria-label="Bajar">
              ↓
            </button>
            <button className="icon-btn" onClick={() => remove(i)} disabled={data.steps.length <= 1} aria-label="Quitar paso">
              ✕
            </button>
          </div>
        </div>
      ))}
      <button className="btn" onClick={add}>
        ＋ Paso
      </button>
      <p className="hint">Las decisiones continúan con «Sí» al paso de abajo; elige a dónde va el «No» (puede regresar para formar un ciclo).</p>
      <label className="field-label">
        Título (caption)
        <input className="text-input" value={data.caption} onChange={(e) => set({ caption: e.target.value })} placeholder="Ej. Proceso de inscripción" />
      </label>
    </div>
  );
}

/** Cómo se ve el color automático de cada forma (para el circulito). */
const AUTO_CSS: Record<Step['shape'], string> = {
  start: '#d9f5d9',
  end: '#fbd9d9',
  process: '#e2e2fb',
  decision: '#fde6cc',
  io: '#ece0f0',
};

const STYLE: Record<Step['shape'], string> = {
  start: 'lcterm, fill=green!12',
  end: 'lcterm, fill=red!12',
  process: 'lcproc',
  decision: 'lcdec',
  io: 'lcio',
};

function build(d: DiagramData, name: string): BuildResult {
  const nodes = d.steps.map((s, i) => {
    const pos = i === 0 ? '' : ` [below=of s${i - 1}]`;
    return `    \\node[${STYLE[s.shape]}${nodeColor(s.color ?? '')}] (s${i})${pos} {${escapeTex(s.text)}};`;
  });
  const arrows: string[] = [];
  let side = 0;
  d.steps.forEach((s, i) => {
    if (i < d.steps.length - 1 && s.shape !== 'end') {
      arrows.push(`    \\draw[lcarrow] (s${i}) -- ${s.shape === 'decision' ? 'node[right, font=\\small] {Sí} ' : ''}(s${i + 1});`);
    }
    if (s.shape === 'decision' && s.no >= 0 && s.no < d.steps.length) {
      const dx = 1.4 + 0.5 * side++;
      arrows.push(`    \\draw[lcarrow] (s${i}.east) -- node[above, font=\\small] {No} ++(${dx},0) |- (s${s.no}.east);`);
    }
  });
  const latex = [
    '\\begin{figure}[htbp]',
    '  \\centering',
    '  \\begin{tikzpicture}[node distance=7mm and 12mm,',
    '    lcbase/.style={draw, thick, align=center, minimum height=8mm, text width=3.6cm, font=\\small},',
    '    lcterm/.style={lcbase, rounded corners=4mm},',
    '    lcproc/.style={lcbase, rectangle, fill=blue!8},',
    '    lcdec/.style={lcbase, diamond, aspect=2.2, inner sep=1pt, text width=2.6cm, fill=orange!14},',
    '    lcio/.style={lcbase, trapezium, trapezium left angle=72, trapezium right angle=108, trapezium stretches=true, text width=3cm, fill=violet!8},',
    '    lcarrow/.style={-{Stealth[length=2.5mm]}, thick}]',
    ...nodes,
    ...arrows,
    '  \\end{tikzpicture}',
    d.caption ? `  \\caption{${escapeTex(d.caption)}}` : '',
    `  \\label{fig:${name}}`,
    '\\end{figure}',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    latex,
    packages: [{ name: 'tikz' }],
    preamble: ['\\usetikzlibrary{shapes.geometric, arrows.meta, positioning}'],
    block: true,
  };
}

const step = (shape: Step['shape'], text: string, no = -1): Step => ({ id: crypto.randomUUID(), shape, text, no });

export const diagramBuilder: BuilderDef<DiagramData> = {
  kind: 'diagram',
  defaultData: () => ({
    steps: [step('start', 'Inicio'), step('io', 'Leer n'), step('decision', '¿n > 0?', 4), step('process', 'Calcular resultado'), step('end', 'Fin')],
    caption: '',
  }),
  build,
  Editor,
};
