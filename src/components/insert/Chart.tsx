import { useMemo } from 'react';
import { escapeTex, type BuildResult } from '../../lib/elements';
import { compileExpr } from '../../lib/mathexpr';
import type { BuilderDef, BuilderProps } from './types';

// Constructor de gráficas (pgfplots). Las funciones se evalúan aquí y se envían como
// coordenadas, así el PDF coincide con la vista previa (y no hay líos de grados/radianes).

export interface Series {
  id: string;
  name: string;
  source: 'function' | 'data';
  expr: string;
  xmin: number;
  xmax: number;
  data: string;
  color: number;
}

export interface ChartData {
  type: 'line' | 'scatter' | 'bar';
  title: string;
  xlabel: string;
  ylabel: string;
  caption: string;
  legend: boolean;
  grid: boolean;
  series: Series[];
}

const COLORS = [
  { tex: 'blue!80!black', css: '#2a5bd7' },
  { tex: 'orange!90!black', css: '#e07a1f' },
  { tex: 'teal', css: '#1f8a8a' },
  { tex: 'red!80!black', css: '#c4302b' },
  { tex: 'violet', css: '#7b3fb8' },
  { tex: 'black!60', css: '#666666' },
];

type Pt = { x: number | string; y: number };

function seriesPoints(s: Series): { pts: Pt[]; error?: string } {
  if (s.source === 'function') {
    try {
      const f = compileExpr(s.expr || '0');
      const n = 120;
      const pts: Pt[] = [];
      for (let i = 0; i <= n; i++) {
        const x = s.xmin + ((s.xmax - s.xmin) * i) / n;
        const y = f(x);
        if (Number.isFinite(y) && Math.abs(y) < 1e9) pts.push({ x, y });
      }
      return { pts };
    } catch (err) {
      return { pts: [], error: err instanceof Error ? err.message : String(err) };
    }
  }
  const pts: Pt[] = [];
  for (const line of s.data.split('\n')) {
    const parts = line.trim().split(/[\t;,]\s*|\s+/).filter(Boolean);
    if (parts.length < 2) continue;
    const y = parseFloat(parts[parts.length - 1].replace(',', '.'));
    const xs = parts.slice(0, -1).join(' ');
    const xn = parseFloat(xs.replace(',', '.'));
    if (!Number.isFinite(y)) continue;
    pts.push({ x: Number.isFinite(xn) && /^-?[\d.,e+]+$/i.test(xs) ? xn : xs, y });
  }
  return { pts };
}

function Editor({ data, onChange }: BuilderProps<ChartData>) {
  const set = (patch: Partial<ChartData>) => onChange({ ...data, ...patch });
  const setS = (id: string, patch: Partial<Series>) => set({ series: data.series.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const add = (source: Series['source']) =>
    set({
      series: [
        ...data.series,
        {
          id: crypto.randomUUID(),
          name: `Serie ${data.series.length + 1}`,
          source,
          expr: 'x^2',
          xmin: -5,
          xmax: 5,
          data: '0 1\n1 3\n2 2\n3 5',
          color: data.series.length % COLORS.length,
        },
      ],
    });

  return (
    <div className="ch-editor">
      <div className="field-label">Tipo</div>
      <div className="seg">
        {(
          [
            ['line', 'Líneas'],
            ['scatter', 'Puntos'],
            ['bar', 'Barras'],
          ] as const
        ).map(([v, l]) => (
          <button key={v} className={data.type === v ? 'on' : ''} onClick={() => set({ type: v })}>
            {l}
          </button>
        ))}
      </div>

      {data.series.map((s) => {
        const { error } = seriesPoints(s);
        return (
          <div key={s.id} className="series-card">
            <div className="series-head">
              <span className="swatch" style={{ background: COLORS[s.color].css }} aria-hidden="true" />
              <input className="text-input" value={s.name} onChange={(e) => setS(s.id, { name: e.target.value })} aria-label="Nombre de la serie" />
              <select className="select" value={s.color} onChange={(e) => setS(s.id, { color: +e.target.value })} aria-label="Color">
                {COLORS.map((_, i) => (
                  <option key={i} value={i}>
                    {['Azul', 'Naranja', 'Verde azulado', 'Rojo', 'Morado', 'Gris'][i]}
                  </option>
                ))}
              </select>
              <button className="icon-btn" onClick={() => set({ series: data.series.filter((x) => x.id !== s.id) })} disabled={data.series.length <= 1} aria-label="Quitar serie" title="Quitar serie">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
            <div className="seg small">
              <button className={s.source === 'function' ? 'on' : ''} onClick={() => setS(s.id, { source: 'function' })} disabled={data.type === 'bar'}>
                Función
              </button>
              <button className={s.source === 'data' ? 'on' : ''} onClick={() => setS(s.id, { source: 'data' })}>
                Datos
              </button>
            </div>
            {s.source === 'function' && data.type !== 'bar' ? (
              <div className="fn-row">
                <label>
                  y =
                  <input className="text-input mono" value={s.expr} onChange={(e) => setS(s.id, { expr: e.target.value })} placeholder="x^2 - 3sin(x)" />
                </label>
                <label>
                  x de
                  <input className="text-input" type="number" value={s.xmin} onChange={(e) => setS(s.id, { xmin: +e.target.value })} />
                </label>
                <label>
                  a
                  <input className="text-input" type="number" value={s.xmax} onChange={(e) => setS(s.id, { xmax: +e.target.value })} />
                </label>
              </div>
            ) : (
              <textarea
                className="code-input"
                rows={5}
                value={s.data}
                onChange={(e) => setS(s.id, { data: e.target.value })}
                placeholder={'Una fila por punto: x y  (o etiqueta valor)\nPega dos columnas de Excel aquí'}
                spellCheck={false}
              />
            )}
            {error && <div className="preview-error">{error}</div>}
          </div>
        );
      })}
      <div className="btn-row">
        <button className="btn" onClick={() => add('function')} disabled={data.type === 'bar'}>
          ＋ Función
        </button>
        <button className="btn" onClick={() => add('data')}>
          ＋ Datos
        </button>
      </div>

      <div className="two-col">
        <label className="field-label">
          Eje x
          <input className="text-input" value={data.xlabel} onChange={(e) => set({ xlabel: e.target.value })} placeholder="Tiempo (s)" />
        </label>
        <label className="field-label">
          Eje y
          <input className="text-input" value={data.ylabel} onChange={(e) => set({ ylabel: e.target.value })} placeholder="Posición (m)" />
        </label>
      </div>
      <label className="field-label">
        Título (caption)
        <input className="text-input" value={data.caption} onChange={(e) => set({ caption: e.target.value })} placeholder="Ej. Respuesta del sistema" />
      </label>
      <div className="opts">
        <label className="check">
          <input type="checkbox" checked={data.legend} onChange={(e) => set({ legend: e.target.checked })} /> Leyenda
        </label>
        <label className="check">
          <input type="checkbox" checked={data.grid} onChange={(e) => set({ grid: e.target.checked })} /> Cuadrícula
        </label>
      </div>
    </div>
  );
}

/** Marcas "bonitas" para un eje: 0, 2, 4… */
function ticks(min: number, max: number, count = 6): number[] {
  if (min === max) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step / 1e6; v += step) out.push(+v.toFixed(10));
  return out;
}

function Preview({ data }: { data: ChartData }) {
  const series = useMemo(() => data.series.map((s) => ({ s, ...seriesPoints(s) })), [data.series]);
  const cats = useMemo(() => {
    const set: string[] = [];
    series.forEach(({ pts }) => pts.forEach((p) => typeof p.x === 'string' && !set.includes(p.x) && set.push(p.x)));
    return set;
  }, [series]);
  const W = 520;
  const H = 320;
  const m = { l: 52, r: 16, t: 18, b: 46 };
  const xs = series.flatMap(({ pts }) => pts.map((p) => (typeof p.x === 'string' ? cats.indexOf(p.x) : p.x)));
  const ys = series.flatMap(({ pts }) => pts.map((p) => p.y));
  if (!xs.length) return <div className="chart-preview empty-chart">Agrega datos o una función.</div>;
  let x0 = Math.min(...xs);
  let x1 = Math.max(...xs);
  let y0 = Math.min(...ys, data.type === 'bar' ? 0 : Infinity);
  let y1 = Math.max(...ys, data.type === 'bar' ? 0 : -Infinity);
  if (data.type === 'bar' || cats.length) {
    x0 -= 0.6;
    x1 += 0.6;
  }
  if (x0 === x1) [x0, x1] = [x0 - 1, x1 + 1];
  if (y0 === y1) [y0, y1] = [y0 - 1, y1 + 1];
  const padY = (y1 - y0) * 0.06;
  y0 -= data.type === 'bar' && y0 === 0 ? 0 : padY;
  y1 += padY;
  const sx = (x: number) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const sy = (y: number) => H - m.b - ((y - y0) / (y1 - y0)) * (H - m.t - m.b);
  const xt = cats.length ? cats.map((_, i) => i) : ticks(x0, x1);
  const yt = ticks(y0, y1, 5);
  const nBar = series.length;
  const barW = ((W - m.l - m.r) / Math.max(1, x1 - x0)) * 0.7;
  const fmt = (v: number) => (Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(1) : String(+v.toFixed(3)));

  return (
    <div className="chart-preview">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Vista previa de la gráfica">
        <rect x={m.l} y={m.t} width={W - m.l - m.r} height={H - m.t - m.b} fill="#fff" stroke="#222" strokeWidth="0.8" />
        {data.grid && yt.map((v) => <line key={`gy${v}`} x1={m.l} x2={W - m.r} y1={sy(v)} y2={sy(v)} stroke="#ddd" strokeWidth="0.6" />)}
        {data.grid && !cats.length && xt.map((v) => <line key={`gx${v}`} y1={m.t} y2={H - m.b} x1={sx(v)} x2={sx(v)} stroke="#ddd" strokeWidth="0.6" />)}
        {yt.map((v) => (
          <text key={`ty${v}`} x={m.l - 6} y={sy(v) + 4} textAnchor="end" fontSize="11">
            {fmt(v)}
          </text>
        ))}
        {xt.map((v) => (
          <text key={`tx${v}`} x={sx(v)} y={H - m.b + 16} textAnchor="middle" fontSize="11">
            {cats.length ? cats[v] : fmt(v)}
          </text>
        ))}
        {series.map(({ s, pts }, k) => {
          const color = COLORS[s.color].css;
          const xy = pts.map((p) => [sx(typeof p.x === 'string' ? cats.indexOf(p.x) : p.x), sy(p.y)] as const);
          if (data.type === 'bar') {
            const w = barW / nBar;
            return xy.map(([x, y], i) => <rect key={`${s.id}${i}`} x={x - barW / 2 + k * w} y={Math.min(y, sy(0))} width={w - 1} height={Math.abs(sy(0) - y)} fill={color} opacity="0.85" />);
          }
          return (
            <g key={s.id}>
              {(data.type === 'line') && <polyline points={xy.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth="1.8" />}
              {(data.type === 'scatter' || s.source === 'data') && xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.6" fill={color} />)}
            </g>
          );
        })}
        {data.xlabel && (
          <text x={(m.l + W - m.r) / 2} y={H - 8} textAnchor="middle" fontSize="12">
            {data.xlabel}
          </text>
        )}
        {data.ylabel && (
          <text transform={`translate(14 ${(m.t + H - m.b) / 2}) rotate(-90)`} textAnchor="middle" fontSize="12">
            {data.ylabel}
          </text>
        )}
        {data.legend && (
          <g transform={`translate(${m.l + 10} ${m.t + 10})`}>
            <rect width={Math.max(...series.map(({ s }) => s.name.length)) * 6.5 + 34} height={series.length * 16 + 6} fill="#fff" stroke="#999" strokeWidth="0.6" />
            {series.map(({ s }, i) => (
              <g key={s.id} transform={`translate(6 ${i * 16 + 13})`}>
                <line x1="0" x2="16" y1="-4" y2="-4" stroke={COLORS[s.color].css} strokeWidth="2" />
                <text x="22" y="0" fontSize="11">
                  {s.name}
                </text>
              </g>
            ))}
          </g>
        )}
      </svg>
      {data.caption && <div className="chart-caption">Figura 1: {data.caption}</div>}
    </div>
  );
}

const num = (v: number) => String(+v.toFixed(5));

function build(d: ChartData, name: string): BuildResult {
  const all = d.series.map((s) => ({ s, pts: seriesPoints(s).pts }));
  const cats: string[] = [];
  all.forEach(({ pts }) => pts.forEach((p) => typeof p.x === 'string' && !cats.includes(p.x) && cats.push(p.x)));
  const catName = (c: string) => escapeTex(c).replace(/,/g, '{,}');
  const opts = [
    'width=0.85\\linewidth',
    'height=6.5cm',
    d.xlabel && `xlabel={${escapeTex(d.xlabel)}}`,
    d.ylabel && `ylabel={${escapeTex(d.ylabel)}}`,
    d.grid && 'grid=major',
    d.legend && 'legend pos=north west',
    d.type === 'bar' && 'ybar',
    d.type === 'bar' && 'bar width=12pt',
    cats.length && `symbolic x coords={${cats.map(catName).join(',')}}`,
    cats.length && 'xtick=data',
    d.type === 'bar' && 'ymin=0',
  ].filter(Boolean);
  const plots = all.map(({ s, pts }) => {
    const style =
      d.type === 'bar'
        ? `fill=${COLORS[s.color].tex}, draw=${COLORS[s.color].tex}`
        : d.type === 'scatter'
          ? `color=${COLORS[s.color].tex}, only marks, mark=*`
          : `color=${COLORS[s.color].tex}, thick, ${s.source === 'data' ? 'mark=*' : 'no markers'}`;
    const coords = pts.map((p) => `(${typeof p.x === 'string' ? catName(p.x) : num(p.x)},${num(p.y)})`).join(' ');
    return `      \\addplot[${style}] coordinates {${coords}};${d.legend ? `\n      \\addlegendentry{${escapeTex(s.name)}}` : ''}`;
  });
  const latex = [
    '\\begin{figure}[htbp]',
    '  \\centering',
    '  \\begin{tikzpicture}',
    `    \\begin{axis}[${opts.join(', ')}]`,
    ...plots,
    '    \\end{axis}',
    '  \\end{tikzpicture}',
    d.caption ? `  \\caption{${escapeTex(d.caption)}}` : '',
    `  \\label{fig:${name}}`,
    '\\end{figure}',
  ]
    .filter(Boolean)
    .join('\n');
  return { latex, packages: [{ name: 'pgfplots' }], preamble: ['\\pgfplotsset{compat=1.18}'], block: true };
}

export const chartBuilder: BuilderDef<ChartData> = {
  kind: 'chart',
  defaultData: () => ({
    type: 'line',
    title: '',
    xlabel: 'x',
    ylabel: 'y',
    caption: '',
    legend: true,
    grid: true,
    series: [{ id: crypto.randomUUID(), name: 'f(x)', source: 'function', expr: 'sin(x)', xmin: 0, xmax: 6.28, data: '0 1\n1 3\n2 2', color: 0 }],
  }),
  build,
  Editor,
  Preview,
};

export function ChartThumb({ data }: { data: ChartData }) {
  return (
    <div className="thumb-chart">
      <Preview data={{ ...data, caption: '', legend: false }} />
    </div>
  );
}
