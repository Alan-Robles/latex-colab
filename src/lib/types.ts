export type Engine = 'pdflatex' | 'xelatex' | 'lualatex';

export type ProjectFile =
  | { kind: 'text'; content: string }
  | { kind: 'binary'; content: Uint8Array };

export interface Project {
  id: string;
  name: string;
  /** Archivo .tex que se compila (ruta relativa a la raíz del proyecto). */
  mainFile: string;
  engine: Engine;
  /** Archivos por ruta, p. ej. "figuras/grafica.png". */
  files: Record<string, ProjectFile>;
  /** Carpetas creadas explícitamente (pueden estar vacías). */
  folders: string[];
  updatedAt: number;
}

export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
}
