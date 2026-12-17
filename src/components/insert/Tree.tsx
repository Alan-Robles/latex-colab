import { escapeTex, type BuildResult } from '../../lib/elements';
import { useRef } from 'react';
import { ColorDot, nodeColor } from './ColorDot';
import type { BuilderDef, BuilderProps } from './types';
import { useCaret } from './useCaret';

// Árboles y jerarquías con forest: cada línea es un nodo y la sangría marca de quién es hijo.

export interface TreeData {
  outline: string;
  direction: 'down' | 'right';
  shape: 'box' | 'circle' | 'plain';
  caption: string;
  /** Color de LaTeX por nodo (por su texto). */
  colors?: Record<string, string>;
}

interface Node {
  label: string;
  children: Node[];
}

export function parseOutline(src: string): { roots: Node[] } {
  const roots: Node[] = [];
  const stack: { node: Node; indent: number }[] = [];
  for (const raw of src.replace(/\t/g, '    ').split('\n')) {
    if (!raw.trim()) continue;
    const indent = /^ */.exec(raw)![0].length;
    const node: Node = { label: raw.trim().replace(/^[-*•]\s*/, ''), children: [] };
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    stack.push({ node, indent });
  }
  return { roots };
}

function Editor({ data, onChange }: BuilderProps<TreeData>) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const setCaret = useCaret(ta, data.outline);
  const set = (patch: Partial<TreeData>) => onChange({ ...data, ...patch });
  const { roots } = parseOutline(data.outline);
  return (
    <div className="tree-editor">
      <label className="field-label" htmlFor="tree-outline">
        Nodos <span className="muted">(una línea por nodo; usa Tab o 4 espacios para hacerlo hijo del de arriba)</span>
      </label>
      <textarea
        id="tree-outline"
        ref={ta}
        className="code-input"
        rows={12}
        value={data.outline}
        spellCheck={false}
        onChange={(e) => set({ outline: e.target.value })}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          e.preventDefault();
          const el = e.currentTarget;
          const at = el.selectionStart;
          const lineStart = data.outline.lastIndexOf('\n', at - 1) + 1;
          const code = e.shiftKey
            ? data.outline.slice(0, lineStart) + data.outline.slice(lineStart).replace(/^ {1,4}/, '')
            : `${data.outline.slice(0, lineStart)}    ${data.outline.slice(lineStart)}`;
          set({ outline: code });
          const moved = code.length - data.outline.length;
          setCaret(at + moved);
        }}
      />
      {roots.length > 1 && <div className="preview-error">Un árbol tiene una sola raíz: deja sin sangría solo la primera línea.</div>}
      <div className="field-label">Colores de los nodos</div>
      <div className="node-colors">
        {flatten(roots).map(({ node, depth }, k) => (
          <div key={`${k}-${node.label}`} className="node-color-row" style={{ paddingLeft: depth * 16 }}>
            <ColorDot
              value={data.colors?.[node.label] ?? ''}
              onChange={(c) => {
                const colors = { ...(data.colors ?? {}) };
                if (c) colors[node.label] = c;
                else delete colors[node.label];
                set({ colors });
              }}
              label={node.label}
              auto={data.shape === 'box' ? '#eef3ff' : data.shape === 'circle' ? '#ffffff' : '#000000'}
            />
            <span>{node.label}</span>
          </div>
        ))}
      </div>
      <div className="field-label">Dirección</div>
      <div className="seg">
        <button className={data.direction === 'down' ? 'on' : ''} onClick={() => set({ direction: 'down' })}>
          Hacia abajo
        </button>
        <button className={data.direction === 'right' ? 'on' : ''} onClick={() => set({ direction: 'right' })}>
          Hacia la derecha
        </button>
      </div>
      <div className="field-label">Nodos</div>
      <div className="seg">
        {(
          [
            ['box', 'Rectángulos'],
            ['circle', 'Círculos'],
            ['plain', 'Solo texto'],
          ] as const
        ).map(([v, l]) => (
          <button key={v} className={data.shape === v ? 'on' : ''} onClick={() => set({ shape: v })}>
            {l}
          </button>
        ))}
      </div>
      <label className="field-label">
        Título (caption)
        <input className="text-input" value={data.caption} onChange={(e) => set({ caption: e.target.value })} placeholder="Ej. Clasificación de los seres vivos" />
      </label>
    </div>
  );
}

function flatten(nodes: Node[], depth = 0): { node: Node; depth: number }[] {
  return nodes.flatMap((n) => [{ node: n, depth }, ...flatten(n.children, depth + 1)]);
}

function bracket(n: Node, depth: number, d: TreeData): string {
  const pad = '  '.repeat(depth + 1);
  const c = d.colors?.[n.label] ?? '';
  // Solo texto: se colorea la letra; con forma: relleno suave y borde.
  const opts = c ? (d.shape === 'plain' ? `, text=${c}!75!black` : nodeColor(c)) : '';
  const kids = n.children.map((k) => `\n${bracket(k, depth + 1, d)}`).join('');
  return `${pad}[{${escapeTex(n.label)}}${opts}${kids}${n.children.length ? `\n${pad}` : ''}]`;
}

function build(d: TreeData, name: string): BuildResult {
  const { roots } = parseOutline(d.outline);
  const root: Node = roots.length === 1 ? roots[0] : { label: '', children: roots };
  const node =
    d.shape === 'circle'
      ? 'circle, draw, minimum size=2.2em, inner sep=2pt'
      : d.shape === 'box'
        ? 'draw, rounded corners=3pt, inner sep=4pt, fill=blue!6'
        : 'inner sep=2pt';
  const grow = d.direction === 'right' ? ", grow'=0, child anchor=west, parent anchor=east, anchor=west, l sep+=10pt" : ', l sep+=4pt';
  const latex = [
    '\\begin{figure}[htbp]',
    '  \\centering',
    '  \\begin{forest}',
    `    for tree={${node}, align=center, s sep+=6pt${grow}, edge={thick}}`,
    bracket(root, 1, d),
    '  \\end{forest}',
    d.caption ? `  \\caption{${escapeTex(d.caption)}}` : '',
    `  \\label{fig:${name}}`,
    '\\end{figure}',
  ]
    .filter(Boolean)
    .join('\n');
  return { latex, packages: [{ name: 'forest' }], preamble: [], block: true };
}

export const treeBuilder: BuilderDef<TreeData> = {
  kind: 'tree',
  defaultData: () => ({
    outline: 'Seres vivos\n    Animales\n        Vertebrados\n        Invertebrados\n    Plantas\n    Hongos',
    direction: 'down',
    shape: 'box',
    caption: '',
  }),
  build,
  Editor,
};
