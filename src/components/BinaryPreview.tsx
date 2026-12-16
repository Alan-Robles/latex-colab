import { useEffect, useState } from 'react';
import { fetchBlob } from '../lib/collab';
import { basename, imageMime } from '../lib/paths';

interface Props {
  projectId: string;
  path: string;
  hash: string;
  size: number;
}

export function BinaryPreview({ projectId, path, hash, size }: Props) {
  const mime = imageMime(path);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mime) return;
    let u: string | null = null;
    let cancelled = false;
    fetchBlob(projectId, hash).then(
      (bytes) => {
        if (cancelled) return;
        u = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
        setUrl(u);
      },
      (err) => !cancelled && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      cancelled = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [projectId, hash, mime]);

  return (
    <div className="binary-preview">
      {error ? (
        <div className="empty">{error}</div>
      ) : mime ? (
        url ? <img src={url} alt={basename(path)} /> : <div className="empty">Cargando…</div>
      ) : (
        <div className="empty">Archivo binario</div>
      )}
      <p>
        <code>{path}</code> · {(size / 1024).toFixed(1)} KB
        {mime && (
          <>
            <br />
            Úsalo con <code>\includegraphics{'{'}{path}{'}'}</code>
          </>
        )}
      </p>
    </div>
  );
}
