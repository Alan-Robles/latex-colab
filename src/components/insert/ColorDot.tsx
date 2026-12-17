import { useEffect, useRef, useState } from 'react';

// Colores predefinidos de LaTeX (paquete xcolor, sin opciones extra) con su valor RGB real.
export const LATEX_COLORS: { name: string; css: string; label: string }[] = [
  { name: 'red', css: '#ff0000', label: 'Rojo' },
  { name: 'orange', css: '#ff8000', label: 'Naranja' },
  { name: 'yellow', css: '#ffff00', label: 'Amarillo' },
  { name: 'lime', css: '#bfff00', label: 'Lima' },
  { name: 'green', css: '#00ff00', label: 'Verde' },
  { name: 'olive', css: '#808000', label: 'Oliva' },
  { name: 'teal', css: '#008080', label: 'Verde azulado' },
  { name: 'cyan', css: '#00ffff', label: 'Cian' },
  { name: 'blue', css: '#0000ff', label: 'Azul' },
  { name: 'violet', css: '#800080', label: 'Violeta' },
  { name: 'purple', css: '#bf0040', label: 'Púrpura' },
  { name: 'magenta', css: '#ff00ff', label: 'Magenta' },
  { name: 'pink', css: '#ffbfbf', label: 'Rosa' },
  { name: 'brown', css: '#bf8040', label: 'Café' },
  { name: 'black', css: '#000000', label: 'Negro' },
  { name: 'darkgray', css: '#404040', label: 'Gris oscuro' },
  { name: 'gray', css: '#808080', label: 'Gris' },
  { name: 'lightgray', css: '#bfbfbf', label: 'Gris claro' },
];

const css = (name: string) => LATEX_COLORS.find((c) => c.name === name)?.css;

/** Un circulito con el color actual; al hacer clic, la paleta de colores de LaTeX. */
export function ColorDot({ value, onChange, label, auto }: { value: string; onChange: (c: string) => void; label: string; auto?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const current = LATEX_COLORS.find((c) => c.name === value);
  return (
    <div className="color-dot-wrap" ref={ref}>
      <button
        className={`color-dot${value ? '' : auto ? ' auto-default' : ' auto'}`}
        style={value ? { background: css(value) } : auto ? { background: auto } : undefined}
        onClick={() => setOpen((o) => !o)}
        aria-label={`Color (${label}): ${current ? current.label : 'automático'}`}
        title={current ? `${current.label} (${current.name})` : 'Color automático'}
        aria-expanded={open}
      />
      {open && (
        <div className="color-pop" role="listbox" aria-label="Colores de LaTeX">
          <button className={`color-auto${value ? '' : ' on'}`} onClick={() => (onChange(''), setOpen(false))}>
            <span className="color-dot auto" aria-hidden="true" /> Automático
          </button>
          <div className="color-grid">
            {LATEX_COLORS.map((c) => (
              <button
                key={c.name}
                role="option"
                aria-selected={value === c.name}
                className={`color-swatch${value === c.name ? ' on' : ''}`}
                style={{ background: c.css }}
                title={`${c.label} (${c.name})`}
                aria-label={c.label}
                onClick={() => (onChange(c.name), setOpen(false))}
              />
            ))}
          </div>
          <div className="color-hint">Nombres de LaTeX: se rellena con el color al 18 % y el borde más oscuro.</div>
        </div>
      )}
    </div>
  );
}

/** Opciones de TikZ para un nodo de ese color (relleno suave y borde fuerte). */
export function nodeColor(name: string): string {
  return name ? `, fill=${name}!18, draw=${name}!75!black` : '';
}
