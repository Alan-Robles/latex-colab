import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type DialogRequest =
  | { type: 'prompt'; title: string; label?: string; initial: string; confirm: string; resolve: (v: string | null) => void }
  | { type: 'confirm'; title: string; message: string; confirm: string; danger?: boolean; resolve: (v: boolean) => void };

interface DialogApi {
  prompt: (opts: { title: string; label?: string; initial?: string; confirm?: string }) => Promise<string | null>;
  confirm: (opts: { title: string; message: string; confirm?: string; danger?: boolean }) => Promise<boolean>;
}

const Ctx = createContext<DialogApi | null>(null);

export function useDialog(): DialogApi {
  const api = useContext(Ctx);
  if (!api) throw new Error('useDialog fuera de DialogProvider');
  return api;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<DialogRequest | null>(null);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const prompt = useCallback<DialogApi['prompt']>(
    (o) =>
      new Promise((resolve) => {
        setValue(o.initial ?? '');
        setReq({ type: 'prompt', title: o.title, label: o.label, initial: o.initial ?? '', confirm: o.confirm ?? 'Aceptar', resolve });
      }),
    [],
  );
  const confirm = useCallback<DialogApi['confirm']>(
    (o) =>
      new Promise((resolve) =>
        setReq({ type: 'confirm', title: o.title, message: o.message, confirm: o.confirm ?? 'Aceptar', danger: o.danger, resolve }),
      ),
    [],
  );

  useEffect(() => {
    if (req?.type === 'prompt') {
      const el = inputRef.current;
      if (el) {
        el.focus();
        // Selecciona el nombre sin la extensión, como en un explorador de archivos.
        const dot = el.value.lastIndexOf('.');
        const slash = el.value.lastIndexOf('/');
        el.setSelectionRange(slash + 1, dot > slash + 1 ? dot : el.value.length);
      }
    }
  }, [req]);

  const close = (ok: boolean) => {
    if (!req) return;
    if (req.type === 'prompt') req.resolve(ok ? value : null);
    else req.resolve(ok);
    setReq(null);
  };

  return (
    <Ctx.Provider value={{ prompt, confirm }}>
      {children}
      {req && (
        <div className="modal-backdrop" onMouseDown={() => close(false)}>
          <form
            className="modal"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              close(true);
            }}
            onKeyDown={(e) => e.key === 'Escape' && close(false)}
          >
            <h3>{req.title}</h3>
            {req.type === 'prompt' ? (
              <label className="modal-field">
                {req.label && <span>{req.label}</span>}
                <input ref={inputRef} value={value} onChange={(e) => setValue(e.target.value)} />
              </label>
            ) : (
              <p>{req.message}</p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => close(false)}>
                Cancelar
              </button>
              <button
                type="submit"
                className={`btn ${req.type === 'confirm' && req.danger ? 'btn-danger' : 'btn-primary'}`}
                autoFocus={req.type === 'confirm'}
              >
                {req.confirm}
              </button>
            </div>
          </form>
        </div>
      )}
    </Ctx.Provider>
  );
}
