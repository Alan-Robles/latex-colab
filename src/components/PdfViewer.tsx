import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

interface Props {
  pdf: Uint8Array | null;
  filename: string;
}

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/**
 * Visor con pdf.js: renderiza todas las páginas en <canvas> y conserva la posición
 * de desplazamiento al recompilar (el visor del navegador regresaría a la página 1).
 */
export function PdfViewer({ pdf, filename }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [numPages, setNumPages] = useState(0);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [width, setWidth] = useState(0);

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
      setNumPages(0);
      return;
    }
    let cancelled = false;
    // pdf.js transfiere el buffer al worker; le pasamos una copia.
    const task = getDocument({ data: pdf.slice() });
    task.promise.then(
      (d) => {
        if (cancelled) return;
        setDoc(d);
        setNumPages(d.numPages);
      },
      (err) => console.error('No se pudo abrir el PDF', err),
    );
    return () => {
      cancelled = true;
      // Libera el documento anterior (se espera a que el nuevo termine de dibujarse).
      setTimeout(() => void task.destroy(), 5000);
    };
  }, [pdf]);

  useEffect(() => {
    const container = pagesRef.current;
    const scroller = scrollRef.current;
    if (!doc || !container || !scroller || width === 0) return;
    let cancelled = false;
    const ratio = scroller.scrollHeight > 0 ? scroller.scrollTop / scroller.scrollHeight : 0;

    (async () => {
      const dpr = window.devicePixelRatio || 1;
      const canvases: HTMLCanvasElement[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = zoom === 'fit' ? Math.max(0.2, (width - 32) / base.width) : zoom;
        const viewport = page.getViewport({ scale: scale * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
        canvas.className = 'pdf-page';
        await page.render({ canvas, viewport }).promise;
        if (cancelled) return;
        canvases.push(canvas);
      }
      // Reemplaza todas las páginas de una vez para evitar parpadeo.
      container.replaceChildren(...canvases);
      scroller.scrollTop = ratio * scroller.scrollHeight;
    })().catch((err) => {
      if (!cancelled) console.error(err);
    });
    return () => {
      cancelled = true;
    };
  }, [doc, zoom, width]);

  const zoomStep = (dir: 1 | -1) => {
    const current = zoom === 'fit' ? 1 : zoom;
    const idx = ZOOMS.findIndex((z) => z >= current - 1e-6);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (idx === -1 ? ZOOMS.length - 1 : idx) + dir))];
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

  return (
    <div className="pdf-viewer">
      <div className="panel-header">
        <span>PDF{numPages ? ` · ${numPages} pág.` : ''}</span>
        <div className="panel-header-actions">
          <button onClick={() => zoomStep(-1)} disabled={!pdf} title="Alejar">
            −
          </button>
          <button onClick={() => setZoom('fit')} disabled={!pdf} title="Ajustar al ancho">
            {zoom === 'fit' ? 'Ajustar' : `${Math.round(zoom * 100)}%`}
          </button>
          <button onClick={() => zoomStep(1)} disabled={!pdf} title="Acercar">
            ＋
          </button>
          <button onClick={download} disabled={!pdf} title="Descargar PDF">
            ⤓ PDF
          </button>
        </div>
      </div>
      <div className="pdf-scroll" ref={scrollRef}>
        {!pdf && <div className="empty">Compila (Ctrl/⌘ + S) para ver el PDF.</div>}
        <div className="pdf-pages" ref={pagesRef} />
      </div>
    </div>
  );
}
