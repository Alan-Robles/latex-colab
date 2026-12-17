import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Rect } from '../lib/synctex';

GlobalWorkerOptions.workerSrc = workerUrl;

interface Props {
  pdf: Uint8Array | null;
  filename: string;
  /** Botón de compilar y datos del documento (lado izquierdo de la barra). */
  toolbarLeft?: ReactNode;
  /** Zonas a resaltar (en puntos PDF) y un contador que cambia en cada petición. */
  highlights?: { rects: Rect[]; n: number } | null;
  /** Clic en la página: posición en puntos PDF, para ubicarla en el código. */
  onSyncClick?: (page: number, x: number, y: number) => void;
  dimmed?: boolean;
}

interface PageInfo {
  width: number; // px CSS
  height: number;
  scale: number; // px CSS por punto PDF
}

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/**
 * Visor con pdf.js: cada página es un <canvas> con una capa encima para resaltar lo que
 * corresponde a una línea del código. Conserva la posición de desplazamiento al recompilar.
 */
export function PdfViewer({ pdf, filename, toolbarLeft, highlights, onSyncClick, dimmed }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const slotsRef = useRef<(HTMLDivElement | null)[]>([]);
  const wrapsRef = useRef<(HTMLDivElement | null)[]>([]);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(1);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf) {
      setDoc(null);
      return;
    }
    let cancelled = false;
    // pdf.js transfiere el buffer al worker; le pasamos una copia.
    const task = getDocument({ data: pdf.slice() });
    task.promise.then(
      (d) => !cancelled && setDoc(d),
      (err) => console.error('No se pudo abrir el PDF', err),
    );
    return () => {
      cancelled = true;
      // Libera el documento anterior cuando el nuevo ya se dibujó.
      setTimeout(() => void task.destroy(), 5000);
    };
  }, [pdf]);

  // 1) Tamaño de cada página según el zoom.
  useEffect(() => {
    if (!doc || width === 0) return;
    let cancelled = false;
    (async () => {
      const out: PageInfo[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const base = (await doc.getPage(i)).getViewport({ scale: 1 });
        const scale = zoom === 'fit' ? Math.max(0.2, (width - 60) / base.width) : zoom;
        out.push({ width: Math.floor(base.width * scale), height: Math.floor(base.height * scale), scale });
      }
      if (!cancelled) setPages(out);
    })().catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [doc, zoom, width]);

  // 2) Dibuja cada página en un canvas nuevo y lo cambia de golpe (sin parpadeo).
  useEffect(() => {
    if (!doc || pages.length === 0) return;
    const scroller = scrollRef.current;
    const ratio = scroller && scroller.scrollHeight > 0 ? scroller.scrollTop / scroller.scrollHeight : 0;
    let cancelled = false;
    (async () => {
      const dpr = window.devicePixelRatio || 1;
      for (let i = 0; i < pages.length; i++) {
        const page = await doc.getPage(i + 1);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: pages[i].scale * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${pages[i].width}px`;
        canvas.style.height = `${pages[i].height}px`;
        await page.render({ canvas, viewport }).promise;
        if (cancelled) return;
        slotsRef.current[i]?.replaceChildren(canvas);
        if (i === 0 && scroller) scroller.scrollTop = ratio * scroller.scrollHeight;
      }
    })().catch((err) => {
      if (!cancelled) console.error(err);
    });
    return () => {
      cancelled = true;
    };
  }, [doc, pages]);

  // Lleva a la vista la primera zona resaltada.
  useEffect(() => {
    const first = highlights?.rects[0];
    const scroller = scrollRef.current;
    const wrap = first ? wrapsRef.current[first.page - 1] : null;
    const info = first ? pages[first.page - 1] : null;
    if (!first || !scroller || !wrap || !info) return;
    const top = wrap.offsetTop + first.y * info.scale;
    const bottom = top + first.h * info.scale;
    if (top < scroller.scrollTop + 40 || bottom > scroller.scrollTop + scroller.clientHeight - 40) {
      scroller.scrollTo({ top: Math.max(0, top - scroller.clientHeight / 3), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }, [highlights, pages]);

  const onScroll = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const mark = scroller.scrollTop + scroller.clientHeight / 3;
    let cur = 1;
    wrapsRef.current.forEach((w, i) => {
      if (w && w.offsetTop <= mark) cur = i + 1;
    });
    setCurrent(cur);
  };

  const onPageClick = (e: ReactMouseEvent<HTMLDivElement>, index: number) => {
    if (!onSyncClick || window.getSelection()?.toString()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const scale = pages[index]?.scale ?? 1;
    onSyncClick(index + 1, (e.clientX - rect.left) / scale, (e.clientY - rect.top) / scale);
  };

  const zoomStep = (dir: 1 | -1) => {
    const now = zoom === 'fit' ? (pages[0]?.scale ?? 1) : zoom;
    const next =
      dir === 1
        ? (ZOOMS.find((z) => z > now + 1e-3) ?? ZOOMS[ZOOMS.length - 1])
        : ([...ZOOMS].reverse().find((z) => z < now - 1e-3) ?? ZOOMS[0]);
    setZoom(next);
  };

  const download = () => {
    if (!pdf) return;
    const url = URL.createObjectURL(new Blob([pdf.slice()], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const numPages = doc && pdf ? pages.length : 0;
  const byPage = (i: number) => (highlights?.rects ?? []).filter((r) => r.page === i + 1);

  return (
    <div className="pdf-viewer">
      <div className="pdf-toolbar">
        {toolbarLeft}
        <span className="pdf-toolbar-spacer" />
        {numPages > 0 && (
          <span className="pdf-pages">
            {current} <span>de {numPages}</span>
          </span>
        )}
        <div className="pdf-zoom">
          <button onClick={() => zoomStep(-1)} disabled={!pdf} aria-label="Alejar">
            −
          </button>
          <button className="pdf-zoom-value" onClick={() => setZoom('fit')} disabled={!pdf} title="Ajustar al ancho">
            {zoom === 'fit' ? 'Ajustar' : `${Math.round(zoom * 100)}%`}
          </button>
          <button onClick={() => zoomStep(1)} disabled={!pdf} aria-label="Acercar">
            +
          </button>
        </div>
        <button className="icon-btn light" onClick={download} disabled={!pdf} aria-label="Descargar PDF" title="Descargar PDF">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
          </svg>
        </button>
      </div>
      <div className={`pdf-scroll${dimmed ? ' dimmed' : ''}`} ref={scrollRef} onScroll={onScroll}>
        {!pdf && <div className="empty">Pulsa Compilar (⌘/Ctrl + S) para ver el PDF.</div>}
        {pdf &&
          pages.map((p, i) => (
            <div
              key={i}
              className="pdf-page"
              style={{ width: p.width, height: p.height }}
              ref={(el) => {
                wrapsRef.current[i] = el;
              }}
              onClick={(e) => onPageClick(e, i)}
              title={onSyncClick ? 'Clic para ir al código' : undefined}
            >
              <div
                className="pdf-canvas"
                ref={(el) => {
                  slotsRef.current[i] = el;
                }}
              />
              {byPage(i).map((r, k) => (
                <div
                  key={`${highlights?.n}-${k}`}
                  className="pdf-hl"
                  style={{ left: r.x * p.scale - 3, top: r.y * p.scale - 2, width: r.w * p.scale + 6, height: r.h * p.scale + 4 }}
                />
              ))}
            </div>
          ))}
      </div>
    </div>
  );
}
