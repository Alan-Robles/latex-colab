import type { BuildResult } from '../../lib/elements';
import type { BuilderDef, BuilderProps } from './types';

// Circuitos con circuitikz: una fuente y una lista de componentes, en serie (una malla) o
// en paralelo (cada componente en su rama).

export interface Comp {
  id: string;
  type: 'R' | 'C' | 'L' | 'lamp' | 'switch' | 'diode' | 'led' | 'ammeter' | 'voltmeter';
  name: string;
  value: string;
}

export interface CircuitData {
  topology: 'series' | 'parallel';
  source: { type: 'battery' | 'dc' | 'ac' | 'current'; name: string; value: string };
  comps: Comp[];
  caption: string;
}

const COMP: Record<Comp['type'], { label: string; tikz: string; unit: string; prefix: string }> = {
  R: { label: 'Resistencia', tikz: 'R', unit: '\\Omega', prefix: 'R' },
  C: { label: 'Capacitor', tikz: 'C', unit: 'F', prefix: 'C' },
  L: { label: 'Inductor', tikz: 'L', unit: 'H', prefix: 'L' },
  lamp: { label: 'Foco', tikz: 'lamp', unit: 'W', prefix: 'F' },
  switch: { label: 'Interruptor', tikz: 'nos', unit: '', prefix: 'S' },
  diode: { label: 'Diodo', tikz: 'D', unit: '', prefix: 'D' },
  led: { label: 'LED', tikz: 'leD', unit: '', prefix: 'LED' },
  ammeter: { label: 'Amperímetro', tikz: 'ammeter', unit: '', prefix: 'A' },
  voltmeter: { label: 'Voltímetro', tikz: 'voltmeter', unit: '', prefix: 'V' },
};

const SOURCES: Record<CircuitData['source']['type'], { label: string; tikz: string; unit: string }> = {
  battery: { label: 'Batería', tikz: 'battery1', unit: 'V' },
  dc: { label: 'Fuente de voltaje (CD)', tikz: 'V', unit: 'V' },
  ac: { label: 'Fuente de CA', tikz: 'sV', unit: 'V' },
  current: { label: 'Fuente de corriente', tikz: 'I', unit: 'A' },
};

function Editor({ data, onChange }: BuilderProps<CircuitData>) {
  const set = (patch: Partial<CircuitData>) => onChange({ ...data, ...patch });
  const setC = (id: string, patch: Partial<Comp>) => set({ comps: data.comps.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const add = (type: Comp['type']) => {
    const n = data.comps.filter((c) => c.type === type).length + 1;
    set({ comps: [...data.comps, { id: crypto.randomUUID(), type, name: `${COMP[type].prefix}_${n}`, value: '' }] });
  };
  return (
    <div className="ci-editor">
      <div className="field-label">Conexión</div>
      <div className="seg">
        <button className={data.topology === 'series' ? 'on' : ''} onClick={() => set({ topology: 'series' })}>
          En serie
        </button>
        <button className={data.topology === 'parallel' ? 'on' : ''} onClick={() => set({ topology: 'parallel' })}>
          En paralelo
        </button>
      </div>
      <div className="field-label">Fuente</div>
      <div className="comp-row">
        <select className="select" value={data.source.type} onChange={(e) => set({ source: { ...data.source, type: e.target.value as CircuitData['source']['type'] } })} aria-label="Tipo de fuente">
          {Object.entries(SOURCES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <input className="text-input" value={data.source.name} onChange={(e) => set({ source: { ...data.source, name: e.target.value } })} aria-label="Nombre de la fuente" placeholder="V_s" />
        <input className="text-input" value={data.source.value} onChange={(e) => set({ source: { ...data.source, value: e.target.value } })} aria-label="Valor de la fuente" placeholder={`12 ${SOURCES[data.source.type].unit}`} />
      </div>
      <div className="field-label">Componentes {data.topology === 'series' ? '(en orden)' : '(cada uno en su rama)'}</div>
      {data.comps.map((c) => (
        <div key={c.id} className="comp-row">
          <span className="comp-type">{COMP[c.type].label}</span>
          <input className="text-input" value={c.name} onChange={(e) => setC(c.id, { name: e.target.value })} aria-label="Nombre" placeholder="R_1" />
          <input className="text-input" value={c.value} onChange={(e) => setC(c.id, { value: e.target.value })} aria-label="Valor" placeholder={COMP[c.type].unit ? `p. ej. 10 k` : '—'} disabled={!COMP[c.type].unit} />
          <button className="icon-btn" onClick={() => set({ comps: data.comps.filter((x) => x.id !== c.id) })} aria-label="Quitar componente">
            ✕
          </button>
        </div>
      ))}
      <div className="chip-row">
        {(Object.keys(COMP) as Comp['type'][]).map((t) => (
          <button key={t} className="chip" onClick={() => add(t)}>
            ＋ {COMP[t].label}
          </button>
        ))}
      </div>
      <p className="hint">Nombres con subíndice: R_1, C_2. Valores con prefijo: 10 k, 4.7 u, 220 m (k, M, m, u, n, p).</p>
      <label className="field-label">
        Título (caption)
        <input className="text-input" value={data.caption} onChange={(e) => set({ caption: e.target.value })} placeholder="Ej. Circuito RC en serie" />
      </label>
    </div>
  );
}

/** "R_1" → R_{1}; "10 k" + Ω → 10\,\mathrm{k}\Omega */
const mathName = (s: string) => s.trim().replace(/_(\w+)/, '_{$1}').replace(/[^\w{}_^\\]/g, '');
function mathValue(v: string, unit: string): string {
  const m = /^\s*([-+]?[\d.,]+)\s*([kMmunpμ]?)\s*$/.exec(v);
  if (!m) return v.trim() ? `\\text{${v.trim().replace(/[{}\\$&%#_^~]/g, '')}}` : '';
  const pre = { k: '\\mathrm{k}', M: '\\mathrm{M}', m: '\\mathrm{m}', u: '\\mu ', μ: '\\mu ', n: '\\mathrm{n}', p: '\\mathrm{p}', '': '' }[m[2]] ?? '';
  return `${m[1].replace(',', '.')}\\,${pre}${unit.startsWith('\\') ? unit : `\\mathrm{${unit}}`}`;
}
function labels(name: string, value: string, unit: string): string {
  const parts = [name.trim() && `l=$${mathName(name)}$`, unit && value.trim() && `a=$${mathValue(value, unit)}$`].filter(Boolean);
  return parts.length ? `, ${parts.join(', ')}` : '';
}

function build(d: CircuitData, name: string): BuildResult {
  const src = SOURCES[d.source.type];
  const srcOpts = `${src.tikz}${labels(d.source.name, d.source.value, src.unit)}`;
  const piece = (c: Comp) => `${COMP[c.type].tikz}${labels(c.name, c.value, COMP[c.type].unit)}`;
  const H = 3;
  const lines: string[] = [];
  if (d.comps.length === 0) {
    lines.push(`    \\draw (0,0) to[${srcOpts}] (0,${H}) -- (3,${H}) -- (3,0) -- (0,0);`);
  } else if (d.topology === 'series') {
    // Arriba hasta 3 componentes, luego por la derecha y el resto por abajo (de regreso).
    const top = d.comps.slice(0, 3);
    const right = d.comps.slice(3, 4);
    const bottom = d.comps.slice(4);
    const W = Math.max(top.length, bottom.length, 1) * 2.5;
    let path = `    \\draw (0,0) to[${srcOpts}] (0,${H})`;
    top.forEach((c, i) => (path += `\n      to[${piece(c)}] (${(((i + 1) * W) / top.length).toFixed(2)},${H})`));
    path += right.length ? `\n      to[${piece(right[0])}] (${W.toFixed(2)},0)` : `\n      -- (${W.toFixed(2)},0)`;
    bottom.forEach((c, i) => (path += `\n      to[${piece(c)}] (${(W - ((i + 1) * W) / bottom.length).toFixed(2)},0)`));
    if (!bottom.length) path += '\n      -- (0,0)';
    lines.push(`${path};`);
  } else {
    lines.push(`    \\draw (0,0) to[${srcOpts}] (0,${H});`);
    d.comps.forEach((c, i) => {
      const x = (i + 1) * 2.5;
      lines.push(`    \\draw (${x - 2.5},${H}) -- (${x},${H}) to[${piece(c)}, *-*] (${x},0) -- (${x - 2.5},0);`);
    });
  }
  const latex = [
    '\\begin{figure}[htbp]',
    '  \\centering',
    '  \\begin{circuitikz}[american, line width=0.7pt]',
    ...lines,
    '  \\end{circuitikz}',
    d.caption ? `  \\caption{${d.caption.replace(/[{}\\$&%#_^~]/g, '')}}` : '',
    `  \\label{fig:${name}}`,
    '\\end{figure}',
  ]
    .filter(Boolean)
    .join('\n');
  return { latex, packages: [{ name: 'circuitikz' }], preamble: [], block: true };
}

export const circuitBuilder: BuilderDef<CircuitData> = {
  kind: 'circuit',
  defaultData: () => ({
    topology: 'series',
    source: { type: 'battery', name: 'V_s', value: '12' },
    comps: [
      { id: crypto.randomUUID(), type: 'R', name: 'R_1', value: '1 k' },
      { id: crypto.randomUUID(), type: 'C', name: 'C_1', value: '10 u' },
    ],
    caption: '',
  }),
  build,
  Editor,
};
