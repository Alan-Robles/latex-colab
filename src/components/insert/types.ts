import type { ComponentType } from 'react';
import type { BuildResult, ElementKind } from '../../lib/elements';

export interface BuilderProps<D> {
  data: D;
  name: string;
  onChange: (data: D) => void;
}

export interface BuilderDef<D = unknown> {
  kind: ElementKind;
  defaultData: () => D;
  build: (data: D, name: string) => BuildResult;
  Editor: ComponentType<BuilderProps<D>>;
  /** Vista previa propia (instantánea). Sin ella se usa el motor LaTeX real. */
  Preview?: ComponentType<{ data: D; name: string }>;
}
