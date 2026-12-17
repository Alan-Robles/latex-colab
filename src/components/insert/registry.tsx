import type { ComponentType } from 'react';
import type { ElementKind } from '../../lib/elements';
import { algorithmBuilder } from './Algorithm';
import { chartBuilder, ChartThumb } from './Chart';
import { circuitBuilder } from './Circuit';
import { diagramBuilder } from './Diagram';
import { equationBuilder, EquationThumb } from './Equation';
import { moleculeBuilder } from './Molecule';
import { tableBuilder, TableThumb } from './Table';
import { treeBuilder } from './Tree';
import type { BuilderDef } from './types';

// Cada constructor tiene su propio tipo de datos; aquí se guardan sin distinguirlo.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBuilder = BuilderDef<any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyThumb = ComponentType<{ data: any }>;

export const BUILDERS: Record<ElementKind, AnyBuilder> = {
  equation: equationBuilder,
  table: tableBuilder,
  chart: chartBuilder,
  algorithm: algorithmBuilder,
  tree: treeBuilder,
  diagram: diagramBuilder,
  circuit: circuitBuilder,
  molecule: moleculeBuilder,
};

/** Miniaturas que se dibujan al momento; las demás usan la imagen guardada. */
export const THUMBS: Partial<Record<ElementKind, AnyThumb>> = {
  equation: EquationThumb,
  table: TableThumb,
  chart: ChartThumb,
};

/** Iconos de trazo para cada tipo. */
export function KindIcon({ kind, size = 22 }: { kind: ElementKind; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (kind) {
    case 'table':
      return (
        <svg {...p}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 9.5h18M3 15h18M9 4v16" />
        </svg>
      );
    case 'diagram':
      return (
        <svg {...p}>
          <rect x="9" y="3" width="6" height="5" rx="1" />
          <rect x="3" y="16" width="6" height="5" rx="1" />
          <rect x="15" y="16" width="6" height="5" rx="1" />
          <path d="M12 8v4M6 16v-4h12v4" />
        </svg>
      );
    case 'chart':
      return (
        <svg {...p}>
          <path d="M4 4v16h16" />
          <path d="m7 15 4-5 3 3 5-7" />
        </svg>
      );
    case 'circuit':
      return (
        <svg {...p}>
          <path d="M2 12h4l2-4 3 8 3-8 3 8 2-4h3" />
        </svg>
      );
    case 'tree':
      return (
        <svg {...p}>
          <circle cx="12" cy="5" r="2" />
          <circle cx="6" cy="18" r="2" />
          <circle cx="12" cy="18" r="2" />
          <circle cx="18" cy="18" r="2" />
          <path d="M12 7v9M11 7l-4.5 9M13 7l4.5 9" />
        </svg>
      );
    case 'molecule':
      return (
        <svg {...p}>
          <path d="m12 3 7.5 4.5v9L12 21l-7.5-4.5v-9z" />
          <path d="m12 7 4 2.3v4.6M8 9.3 12 7" />
        </svg>
      );
    case 'algorithm':
      return (
        <svg {...p}>
          <path d="M5 5h2M5 12h2M5 19h2M10 5h9M12 12h7M12 19h7M10 8v8" />
        </svg>
      );
    case 'equation':
      return (
        <svg {...p}>
          <path d="M17 5H7l5 7-5 7h10" />
          <path d="M19 9v6M16 12h6" />
        </svg>
      );
  }
}
