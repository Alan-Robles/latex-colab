import { useRef } from 'react';
import { escapeTex, type BuildResult } from '../../lib/elements';
import type { BuilderDef, BuilderProps } from './types';
import { useCaret } from './useCaret';

// Moléculas con chemfig: plantillas comunes y botones para armar enlaces, ramas y anillos.

export interface MoleculeData {
  code: string;
  caption: string;
  inline: boolean;
}

const TEMPLATES: [string, string][] = [
  ['Agua', 'H-[:30]O-[:-30]H'],
  ['Dióxido de carbono', 'O=C=O'],
  ['Amoniaco', 'H-N(-[2]H)-H'],
  ['Metano', 'H-C(-[2]H)(-[6]H)-H'],
  ['Etanol', 'H-C(-[2]H)(-[6]H)-C(-[2]H)(-[6]H)-O-H'],
  ['Ácido acético', 'CH_3-C(=[1]O)-[7]OH'],
  ['Benceno', '*6(=-=-=-)'],
  ['Ciclohexano', '*6(------)'],
  ['Fenol', '*6(=-=(-OH)-=-)'],
];

const KEYS: [string, string, string][] = [
  ['—', '-', 'Enlace simple'],
  ['=', '=', 'Enlace doble'],
  ['≡', '~', 'Enlace triple'],
  ['↗', '-[:30]', 'Enlace a 30°'],
  ['↘', '-[:-30]', 'Enlace a -30°'],
  ['↑ rama', '(-[2]|)', 'Rama hacia arriba'],
  ['↓ rama', '(-[6]|)', 'Rama hacia abajo'],
  ['⬡ anillo 6', '*6(------)', 'Anillo de 6'],
  ['⬠ anillo 5', '*5(-----)', 'Anillo de 5'],
  ['C', 'C', ''],
  ['H', 'H', ''],
  ['O', 'O', ''],
  ['N', 'N', ''],
  ['Cl', 'Cl', ''],
  ['OH', 'OH', ''],
  ['CH₃', 'CH_3', ''],
];

function Editor({ data, onChange }: BuilderProps<MoleculeData>) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const setCaret = useCaret(ta, data.code);
  const set = (patch: Partial<MoleculeData>) => onChange({ ...data, ...patch });
  const insert = (snip: string) => {
    const el = ta.current;
    const at = el?.selectionStart ?? data.code.length;
    const caret = snip.indexOf('|');
    const clean = snip.replace('|', '');
    set({ code: data.code.slice(0, at) + clean + data.code.slice(el?.selectionEnd ?? at) });
    setCaret(at + (caret >= 0 ? caret : clean.length));
  };
  return (
    <div className="mol-editor">
      <div className="field-label">Empieza con una plantilla</div>
      <div className="chip-row">
        {TEMPLATES.map(([n, c]) => (
          <button key={n} className="chip" onClick={() => set({ code: c })}>
            {n}
          </button>
        ))}
      </div>
      <div className="field-label">Arma la estructura</div>
      <div className="chip-row">
        {KEYS.map(([l, s, t]) => (
          <button key={l} className="chip mono" title={t || l} onClick={() => insert(s)}>
            {l}
          </button>
        ))}
      </div>
      <label className="field-label" htmlFor="mol-code">
        Código chemfig
      </label>
      <textarea id="mol-code" ref={ta} className="code-input" rows={4} value={data.code} onChange={(e) => set({ code: e.target.value })} spellCheck={false} />
      <p className="hint">
        Ángulos: [1] = 45°, [2] = arriba, [6] = abajo; o en grados con [:30]. Entre paréntesis van las ramas: C(-[2]H)(-[6]H).
      </p>
      <label className="check">
        <input type="checkbox" checked={data.inline} onChange={(e) => set({ inline: e.target.checked })} /> Dentro del texto (sin figura ni título)
      </label>
      {!data.inline && (
        <label className="field-label">
          Título (caption)
          <input className="text-input" value={data.caption} onChange={(e) => set({ caption: e.target.value })} placeholder="Ej. Estructura del etanol" />
        </label>
      )}
    </div>
  );
}

function build(d: MoleculeData, name: string): BuildResult {
  const code = d.code.trim() || 'H-O-H';
  const latex = d.inline
    ? `\\chemfig{${code}}`
    : ['\\begin{figure}[htbp]', '  \\centering', `  \\chemfig{${code}}`, d.caption ? `  \\caption{${escapeTex(d.caption)}}` : '', `  \\label{fig:${name}}`, '\\end{figure}']
        .filter(Boolean)
        .join('\n');
  return { latex, packages: [{ name: 'chemfig' }], preamble: [], block: !d.inline };
}

export const moleculeBuilder: BuilderDef<MoleculeData> = {
  kind: 'molecule',
  defaultData: () => ({ code: 'H-C(-[2]H)(-[6]H)-C(-[2]H)(-[6]H)-O-H', caption: '', inline: false }),
  build,
  Editor,
};
