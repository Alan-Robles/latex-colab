import { useEffect, useRef, useState } from 'react';
import type { BuildResult } from '../../lib/elements';
import { renderPreview, shrink } from '../../lib/preview';

/** Vista previa compilada con el motor LaTeX (TikZ, forest, circuitikz, chemfig, algoritmos). */
export function EnginePreview({ build, onImage }: { build: BuildResult; onImage?: (img: string | undefined) => void }) {
  const [image, setImage] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const onImageRef = useRef(onImage);
  onImageRef.current = onImage;
  const key = JSON.stringify([build.latex, build.packages, build.preamble]);

  useEffect(() => {
    let cancelled = false;
    // Espera a que dejes de escribir un momento antes de compilar.
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await renderPreview(build);
        if (cancelled) return;
        setError(r.error);
        if (r.image) {
          setImage(r.image);
          void shrink(r.image).then((small) => !cancelled && onImageRef.current?.(small));
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 700);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // `key` resume `build`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className={`engine-preview${busy ? ' busy' : ''}`}>
      {image ? <img src={image} alt="Vista previa compilada" /> : !error && <div className="preview-wait">Compilando vista previa…</div>}
      {busy && image && <span className="preview-badge">Actualizando…</span>}
      {error && <div className="preview-error">LaTeX dice: {error}</div>}
      {!image && !error && <p className="hint">La primera vez puede tardar mientras se descargan los paquetes (TikZ, circuitos, química…).</p>}
    </div>
  );
}
