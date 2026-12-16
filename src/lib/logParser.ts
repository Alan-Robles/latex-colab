const NOISE = [/Shell escape feature is not enabled/i, /is malformed, last biblatex run probably failed/];

/** Sugerencias para errores conocidos. `sources` es el texto de todos los .tex del proyecto. */
const HINTS: { test: RegExp; hint: (m: RegExpExecArray, sources: string) => string | null }[] = [
  {
    test: /Generic hooks cannot be added to '\\@makecaption'/,
    hint: (_m, src) =>
      /\\usepackage\s*\[[^\]]*spanish[^\]]*\]\s*\{babel\}/.test(src)
        ? 'Incompatibilidad conocida entre babel en español y biblatex-apa. Usa \\usepackage[spanish,es-noshorthands]{babel}.'
        : null,
  },
  {
    test: /File `([^']+)' not found/,
    hint: (m) =>
      `El archivo «${m[1]}» no está en el proyecto ni en el motor. Si es un paquete de LaTeX, se puede agregar con npm run add-tex-packages.`,
  },
  {
    test: /Unknown option '?([a-z]+)'? for package `?babel/i,
    hint: (m) => `El idioma «${m[1]}» de babel no está instalado en el motor.`,
  },
];

export interface LogIssue {
  level: 'error' | 'warning';
  message: string;
  file?: string;
  line?: number;
  hint?: string;
}

/**
 * Analizador sencillo del .log de TeX: extrae errores ("! ...") con su línea ("l.42")
 * y advertencias de LaTeX/paquetes ("on input line 42"). Intenta adivinar el archivo
 * siguiendo los paréntesis "(./archivo.tex" que TeX escribe al abrir cada archivo.
 */
export function parseLog(log: string, projectFiles: string[], sources = ''): LogIssue[] {
  const issues: LogIssue[] = [];
  const lines = log.split(/\r?\n/);
  const fileStack: (string | undefined)[] = [];

  const matchProjectFile = (raw: string): string | undefined => {
    const clean = raw.replace(/^\.\//, '');
    return projectFiles.find((p) => clean === p || clean.endsWith(`/${p}`));
  };

  const currentFile = () => {
    for (let i = fileStack.length - 1; i >= 0; i--) if (fileStack[i]) return fileStack[i];
    return undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];

    if (text.startsWith('! ')) {
      let message = text.slice(2).trim();
      let line: number | undefined;
      for (let j = i + 1; j < Math.min(lines.length, i + 12); j++) {
        const m = /^l\.(\d+)/.exec(lines[j]);
        if (m) {
          line = Number(m[1]);
          const ctx = lines[j].replace(/^l\.\d+\s?/, '').trim();
          if (ctx) message += ` — «${ctx}»`;
          break;
        }
      }
      issues.push({ level: 'error', message, file: currentFile(), line });
      continue;
    }

    // Errores de biber (bibliografía con biblatex).
    if (text.startsWith('ERROR - ')) {
      issues.push({ level: 'error', message: `biber: ${text.slice(8).trim()}` });
      continue;
    }

    const warn = /^((?:LaTeX|Package|Class)\s*(?:\S+\s)?Warning):\s*(.*)$/.exec(text);
    if (warn) {
      let message = warn[2];
      let j = i + 1;
      while (j < lines.length && /^\(\S+\)\s+/.test(lines[j])) {
        message += ' ' + lines[j].replace(/^\(\S+\)\s+/, '');
        j++;
      }
      const lineMatch = /on input line (\d+)/.exec(message);
      issues.push({
        level: 'warning',
        message: message.replace(/\s*on input line \d+\.?/, '').trim(),
        file: currentFile(),
        line: lineMatch ? Number(lineMatch[1]) : undefined,
      });
      i = j - 1;
      continue;
    }

    // Seguimiento aproximado de archivos abiertos/cerrados.
    const re = /\(([^\s()]+)|\)/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m[0] === ')') fileStack.pop();
      else fileStack.push(matchProjectFile(m[1]));
    }
  }

  // Quita ruido y duplicados exactos (TeX repite advertencias en cada pasada); errores primero.
  const seen = new Set<string>();
  return issues
    .filter((x) => {
      if (NOISE.some((re) => re.test(x.message))) return false;
      const k = `${x.level}|${x.file}|${x.line}|${x.message}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1))
    .map((x) => {
      for (const h of HINTS) {
        const m = h.test.exec(x.message);
        const hint = m && h.hint(m, sources);
        if (hint) return { ...x, hint };
      }
      return x;
    });
}
