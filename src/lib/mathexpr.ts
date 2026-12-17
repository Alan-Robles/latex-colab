// Evaluador de expresiones para las gráficas: "x^2 - 3*sin(x)", "e^(-x/2)", "2x+1".
// Admite + - * / ^, paréntesis, multiplicación implícita (2x, 3(x+1)), las constantes pi y e,
// y las funciones sin cos tan asin acos atan sinh cosh tanh exp ln log sqrt abs.

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

const FUNCS: Record<string, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  sqrt: Math.sqrt,
  abs: Math.abs,
  sen: Math.sin,
};

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  const s = src.replace(/\s+/g, '').replace(/·|×/g, '*').replace(/π/g, 'pi');
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[0-9.]/.test(c)) {
      const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i))!;
      out.push({ t: 'num', v: parseFloat(m[0]) });
      i += m[0].length;
    } else if (/[a-z]/i.test(c)) {
      const m = /^[a-z]+/i.exec(s.slice(i))!;
      // "xsin" → x, sin; "2pi" ya se separa por números.
      let word = m[0].toLowerCase();
      while (word) {
        const fn = Object.keys(FUNCS).concat(['pi']).sort((a, b) => b.length - a.length).find((f) => word.startsWith(f));
        const piece = fn ?? word[0];
        out.push({ t: 'id', v: piece });
        word = word.slice(piece.length);
      }
      i += m[0].length;
    } else if ('+-*/^(),'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
    } else throw new Error(`Carácter no válido: «${c}»`);
  }
  // Multiplicación implícita: 2x, 2(…), )(, x(…) si x no es función, )x
  const res: Tok[] = [];
  for (let k = 0; k < out.length; k++) {
    const a = res[res.length - 1];
    const b = out[k];
    const aEnds = a && (a.t === 'num' || (a.t === 'id' && !(a.v in FUNCS)) || (a.t === 'op' && a.v === ')'));
    const bStarts = b.t === 'num' || b.t === 'id' || (b.t === 'op' && b.v === '(');
    if (aEnds && bStarts) res.push({ t: 'op', v: '*' });
    res.push(b);
  }
  return res;
}

type Node = (x: number) => number;

/** Compila una expresión en función de x. Lanza un error legible si no es válida. */
export function compileExpr(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (v?: string) => {
    const t = toks[p];
    if (!t || (v && !(t.t === 'op' && t.v === v))) throw new Error(v ? `Falta «${v}»` : 'Expresión incompleta');
    p++;
    return t;
  };
  const expr = (): Node => {
    let left = term();
    while (peek()?.t === 'op' && (peek()!.v === '+' || peek()!.v === '-')) {
      const op = eat().v;
      const r = term();
      const l = left;
      left = op === '+' ? (x) => l(x) + r(x) : (x) => l(x) - r(x);
    }
    return left;
  };
  const term = (): Node => {
    let left = unary();
    while (peek()?.t === 'op' && (peek()!.v === '*' || peek()!.v === '/')) {
      const op = eat().v;
      const r = unary();
      const l = left;
      left = op === '*' ? (x) => l(x) * r(x) : (x) => l(x) / r(x);
    }
    return left;
  };
  const unary = (): Node => {
    if (peek()?.t === 'op' && peek()!.v === '-') {
      eat();
      const u = unary();
      return (x) => -u(x);
    }
    if (peek()?.t === 'op' && peek()!.v === '+') eat();
    return power();
  };
  const power = (): Node => {
    const base = atom();
    if (peek()?.t === 'op' && peek()!.v === '^') {
      eat();
      const ex = unary();
      return (x) => Math.pow(base(x), ex(x));
    }
    return base;
  };
  const atom = (): Node => {
    const t = peek();
    if (!t) throw new Error('Expresión incompleta');
    if (t.t === 'num') {
      eat();
      return () => t.v;
    }
    if (t.t === 'op' && t.v === '(') {
      eat('(');
      const e = expr();
      eat(')');
      return e;
    }
    if (t.t === 'id') {
      eat();
      if (t.v === 'x') return (x) => x;
      if (t.v === 'pi') return () => Math.PI;
      if (t.v === 'e') return () => Math.E;
      const f = FUNCS[t.v];
      if (f) {
        const arg = atom();
        return (x) => f(arg(x));
      }
      throw new Error(`No conozco «${t.v}» (usa x como variable)`);
    }
    throw new Error(`No esperaba «${t.v}»`);
  };
  const tree = expr();
  if (p < toks.length) throw new Error(`No esperaba «${(toks[p] as { v: string | number }).v}»`);
  return tree;
}
