import { useState, type ClipboardEvent } from 'react';
import { escapeTex, type BuildResult, type Pkg } from '../../lib/elements';
import type { BuilderDef, BuilderProps } from './types';

// Constructor de tablas: cuadrícula editable (se puede pegar desde Excel), encabezado,
// alineación por columna, celdas unidas a lo ancho y filas alternadas con color.

export interface TableData {
  cells: string[][];
  /** "fila,col" → cuántas columnas ocupa la celda (unión horizontal). */
  spans: Record<string, number>;
  align: ('l' | 'c' | 'r')[];
  header: boolean;
  style: 'booktabs' | 'grid' | 'simple';
  striped: boolean;
  headerColor: boolean;
  caption: string;
}

const key = (r: number, c: number) => `${r},${c}`;

/** Celdas tapadas por una celda unida a su izquierda. */
function covered(d: TableData): Set<string> {
  const out = new Set<string>();
  for (const [k, n] of Object.entries(d.spans)) {
    const [r, c] = k.split(',').map(Number);
    for (let i = 1; i < n; i++) out.add(key(r, c + i));
  }
  return out;
}

function Editor({ data, onChange }: BuilderProps<TableData>) {
  const [sel, setSel] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const rows = data.cells.length;
  const cols = data.cells[0]?.length ?? 0;
  const hidden = covered(data);
  const set = (patch: Partial<TableData>) => onChange({ ...data, ...patch });

  const setCell = (r: number, c: number, v: string) => set({ cells: data.cells.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });

  const addRow = (at: number) => set({ cells: [...data.cells.slice(0, at), Array(cols).fill(''), ...data.cells.slice(at)], spans: shiftSpans(data.spans, 'r', at, 1) });
  const delRow = (at: number) => rows > 1 && set({ cells: data.cells.filter((_, i) => i !== at), spans: shiftSpans(dropSpans(data.spans, 'r', at), 'r', at + 1, -1) });
  const addCol = (at: number) =>
    set({
      cells: data.cells.map((row) => [...row.slice(0, at), '', ...row.slice(at)]),
      align: [...data.align.slice(0, at), 'c', ...data.align.slice(at)],
      spans: shiftSpans(data.spans, 'c', at, 1),
    });
  const delCol = (at: number) =>
    cols > 1 &&
    set({
      cells: data.cells.map((row) => row.filter((_, j) => j !== at)),
      align: data.align.filter((_, j) => j !== at),
      spans: shiftSpans(dropSpans(data.spans, 'c', at), 'c', at + 1, -1),
    });

  const span = data.spans[key(sel.r, sel.c)] ?? 1;
  const mergeRight = () => sel.c + span < cols && set({ spans: { ...data.spans, [key(sel.r, sel.c)]: span + 1 } });
  const split = () => {
    const spans = { ...data.spans };
    delete spans[key(sel.r, sel.c)];
    set({ spans });
  };

  // Pegar desde Excel / Google Sheets: tabulaciones y saltos de línea llenan la cuadrícula.
  const onPaste = (e: ClipboardEvent, r0: number, c0: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text.includes('\t') && !text.includes('\n')) return;
    e.preventDefault();
    const grid = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
    const needRows = Math.max(rows, r0 + grid.length);
    const needCols = Math.max(cols, c0 + Math.max(...grid.map((g) => g.length)));
    const cells = Array.from({ length: needRows }, (_, r) => Array.from({ length: needCols }, (_, c) => data.cells[r]?.[c] ?? ''));
    grid.forEach((g, i) => g.forEach((v, j) => (cells[r0 + i][c0 + j] = v.trim())));
    const align = Array.from({ length: needCols }, (_, c) => data.align[c] ?? 'c');
    set({ cells, align });
  };

  return (
    <div className="tb-editor">
      <div className="tb-toolbar">
        <div className="btn-group">
          <button className="btn" onClick={() => addRow(sel.r + 1)}>＋ Fila</button>
          <button className="btn" onClick={() => delRow(sel.r)} disabled={rows <= 1}>− Fila</button>
        </div>
        <div className="btn-group">
          <button className="btn" onClick={() => addCol(sel.c + 1)}>＋ Columna</button>
          <button className="btn" onClick={() => delCol(sel.c)} disabled={cols <= 1}>− Columna</button>
        </div>
        <div className="btn-group" role="group" aria-label="Alinear columna">
          {(['l', 'c', 'r'] as const).map((a) => (
            <button key={a} className={`btn${data.align[sel.c] === a ? ' on' : ''}`} onClick={() => set({ align: data.align.map((x, j) => (j === sel.c ? a : x)) })} title={{ l: 'Izquierda', c: 'Centro', r: 'Derecha' }[a]}>
              {{ l: 'Izq.', c: 'Centro', r: 'Der.' }[a]}
            </button>
          ))}
        </div>
        <div className="btn-group">
          <button className="btn" onClick={mergeRight} disabled={sel.c + span >= cols} title="Unir la celda con la de su derecha">⇥ Unir</button>
          <button className="btn" onClick={split} disabled={span <= 1}>Separar</button>
        </div>
      </div>

      <div className="tb-grid-wrap">
        <table className="tb-grid">
          <tbody>
            {data.cells.map((row, r) => (
              <tr key={r} className={data.header && r === 0 ? 'head' : ''}>
                {row.map((v, c) =>
                  hidden.has(key(r, c)) ? null : (
                    <td key={c} colSpan={data.spans[key(r, c)] ?? 1} className={sel.r === r && sel.c === c ? 'sel' : ''}>
                      <input
                        value={v}
                        aria-label={`Fila ${r + 1}, columna ${c + 1}`}
                        style={{ textAlign: data.align[c] === 'l' ? 'left' : data.align[c] === 'r' ? 'right' : 'center' }}
                        onFocus={() => setSel({ r, c })}
                        onChange={(e) => setCell(r, c, e.target.value)}
                        onPaste={(e) => onPaste(e, r, c)}
                      />
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">Copia un rango de Excel o Google Sheets y pégalo en una celda. Para fórmulas escribe entre $…$, p. ej. $x^2$.</p>

      <div className="opts">
        <label className="check">
          <input type="checkbox" checked={data.header} onChange={(e) => set({ header: e.target.checked })} /> Primera fila como encabezado
        </label>
        <label className="check">
          <input type="checkbox" checked={data.headerColor} onChange={(e) => set({ headerColor: e.target.checked })} disabled={!data.header} /> Encabezado con color
        </label>
        <label className="check">
          <input type="checkbox" checked={data.striped} onChange={(e) => set({ striped: e.target.checked })} /> Filas alternadas
        </label>
      </div>
      <div className="field-label">Estilo de líneas</div>
      <div className="seg">
        {(
          [
            ['booktabs', 'Profesional'],
            ['grid', 'Con bordes'],
            ['simple', 'Sin líneas'],
          ] as const
        ).map(([v, l]) => (
          <button key={v} className={data.style === v ? 'on' : ''} onClick={() => set({ style: v })}>
            {l}
          </button>
        ))}
      </div>
      <label className="field-label" htmlFor="tb-caption">
        Título (caption)
      </label>
      <input id="tb-caption" className="text-input" value={data.caption} onChange={(e) => set({ caption: e.target.value })} placeholder="Ej. Resultados del experimento" />
    </div>
  );
}

function shiftSpans(spans: Record<string, number>, axis: 'r' | 'c', from: number, by: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(spans)) {
    let [r, c] = k.split(',').map(Number);
    if (axis === 'r' && r >= from) r += by;
    if (axis === 'c' && c >= from) c += by;
    out[key(r, c)] = n;
  }
  return out;
}
function dropSpans(spans: Record<string, number>, axis: 'r' | 'c', at: number): Record<string, number> {
  return Object.fromEntries(Object.entries(spans).filter(([k]) => Number(k.split(',')[axis === 'r' ? 0 : 1]) !== at));
}

function Preview({ data }: { data: TableData }) {
  const hidden = covered(data);
  return (
    <figure className={`tb-preview style-${data.style}`}>
      {data.caption && <figcaption>Tabla 1: {data.caption}</figcaption>}
      <table>
        <tbody>
          {data.cells.map((row, r) => (
            <tr key={r} className={[data.header && r === 0 ? 'head' : '', data.header && r === 0 && data.headerColor ? 'head-color' : '', data.striped && r % 2 === (data.header ? 0 : 1) && !(data.header && r === 0) ? 'stripe' : ''].join(' ')}>
              {row.map((v, c) =>
                hidden.has(key(r, c)) ? null : (
                  <td key={c} colSpan={data.spans[key(r, c)] ?? 1} style={{ textAlign: (data.spans[key(r, c)] ?? 1) > 1 ? 'center' : data.align[c] === 'l' ? 'left' : data.align[c] === 'r' ? 'right' : 'center' }}>
                    {v || ' '}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function build(d: TableData, name: string): BuildResult {
  const hidden = covered(d);
  const cols = d.cells[0]?.length ?? 1;
  const grid = d.style === 'grid';
  const spec = grid ? `|${d.align.join('|')}|` : d.align.join('');
  const rule = (kind: 'top' | 'mid' | 'bottom') => (d.style === 'booktabs' ? `\\${kind}rule` : grid ? '\\hline' : '');
  const lines: string[] = [];
  d.cells.forEach((row, r) => {
    const parts: string[] = [];
    row.forEach((v, c) => {
      if (hidden.has(key(r, c))) return;
      const n = d.spans[key(r, c)] ?? 1;
      let cell = escapeTex(v.trim());
      if (d.header && r === 0 && cell) cell = `\\textbf{${cell}}`;
      if (n > 1) cell = `\\multicolumn{${n}}{${grid ? '|c|' : 'c'}}{${cell}}`;
      parts.push(cell);
    });
    const colorRow = d.header && r === 0 && d.headerColor ? '\\rowcolor{gray!25} ' : '';
    lines.push(`    ${colorRow}${parts.join(' & ')} \\\\`);
    if (r === 0 && d.header && rule('mid')) lines.push(`    ${rule('mid')}`);
    else if (grid && r < d.cells.length - 1) lines.push('    \\hline');
  });
  const body = [rule('top') && `    ${rule('top')}`, ...lines, rule('bottom') && `    ${rule('bottom')}`].filter(Boolean).join('\n');
  const packages: Pkg[] = [];
  if (d.style === 'booktabs') packages.push({ name: 'booktabs' });
  const colored = d.striped || (d.header && d.headerColor);
  if (colored) packages.push({ name: 'xcolor', options: 'table' });
  // \rowcolors{inicio}{impares}{pares}: misma alternancia que la vista previa.
  const stripes = d.header ? '{2}{gray!10}{white}' : '{1}{white}{gray!10}';
  const latex = [
    '\\begin{table}[htbp]',
    '  \\centering',
    d.caption ? `  \\caption{${escapeTex(d.caption)}}` : '',
    `  \\label{tab:${name}}`,
    d.striped ? `  \\rowcolors${stripes}` : '',
    `  \\begin{tabular}{${spec || 'c'.repeat(cols)}}`,
    body,
    '  \\end{tabular}',
    '\\end{table}',
  ]
    .filter(Boolean)
    .join('\n');
  return { latex, packages, preamble: [], block: true };
}

export const tableBuilder: BuilderDef<TableData> = {
  kind: 'table',
  defaultData: () => ({
    cells: [
      ['Parámetro', 'Valor', 'Unidad'],
      ['', '', ''],
      ['', '', ''],
    ],
    spans: {},
    align: ['l', 'c', 'c'],
    header: true,
    style: 'booktabs',
    striped: false,
    headerColor: false,
    caption: '',
  }),
  build,
  Editor,
  Preview,
};

export function TableThumb({ data }: { data: TableData }) {
  return (
    <div className="thumb-table">
      <Preview data={{ ...data, caption: '', cells: data.cells.slice(0, 6).map((r) => r.slice(0, 5)) }} />
    </div>
  );
}
