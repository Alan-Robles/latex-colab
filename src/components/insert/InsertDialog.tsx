import { useEffect, useMemo, useState } from 'react';
import type { ProjectSession } from '../../lib/collab';
import { KINDS, kindInfo, nextName, type ElementKind, type ElementRecord } from '../../lib/elements';
import { useDialog } from '../Dialog';
import { EnginePreview } from './EnginePreview';
import { BuilderErrorBoundary } from './ErrorBoundary';
import { BUILDERS, KindIcon, THUMBS } from './registry';

interface Props {
  session: ProjectSession;
  projectName: string;
  /** Dónde se insertará (para mostrarlo), p. ej. "entrega1.tex, en el cursor". */
  whereLabel: string;
  canEdit: boolean;
  onInsert: (rec: ElementRecord) => void;
  /** Tras editar un elemento: actualiza sus copias en el documento. Devuelve cuántas. */
  onUpdated: (rec: ElementRecord) => number;
  onClose: () => void;
}

type Editing = { kind: ElementKind; id: string | null; name: string; data: unknown; thumb?: string };

export function InsertDialog({ session, projectName, whereLabel, canEdit, onInsert, onUpdated, onClose }: Props) {
  const dialog = useDialog();
  const [elements, setElements] = useState<ElementRecord[]>(() => session.listElements());
  const [editing, setEditing] = useState<Editing | null>(null);
  const [showCode, setShowCode] = useState(false);
  useEffect(() => session.onElements(() => setElements(session.listElements())), [session]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !editing && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, onClose]);

  const startNew = (kind: ElementKind) =>
    setEditing({ kind, id: null, name: nextName(kind, elements.map((e) => e.name)), data: BUILDERS[kind].defaultData() });

  const def = editing ? BUILDERS[editing.kind] : null;
  const built = useMemo(() => (editing && def ? def.build(editing.data as never, editing.name) : null), [editing, def]);

  const save = (andInsert: boolean) => {
    if (!editing || !built) return;
    const rec: ElementRecord = {
      id: editing.id ?? crypto.randomUUID(),
      kind: editing.kind,
      name: editing.name,
      data: editing.data,
      ...built,
      thumb: editing.thumb,
      updatedAt: Date.now(),
    };
    session.saveElement(rec);
    if (editing.id) {
      const n = onUpdated(rec);
      if (andInsert) onInsert(rec);
      void dialog.confirm({
        title: 'Guardado',
        message: n
          ? `«${rec.name}» se actualizó en ${n} lugar${n === 1 ? '' : 'es'} del documento.${andInsert ? ' Y se insertó otra copia.' : ''}`
          : `«${rec.name}» se guardó.${andInsert ? ' Se insertó en el documento.' : ' No estaba en ningún documento todavía.'}`,
        confirm: 'Listo',
      });
    } else if (andInsert) onInsert(rec);
    onClose();
  };

  const remove = async (rec: ElementRecord) => {
    const ok = await dialog.confirm({
      title: 'Eliminar del proyecto',
      message: `¿Eliminar «${rec.name}» de la galería? Lo que ya está insertado en el documento se queda como está.`,
      confirm: 'Eliminar',
      danger: true,
    });
    if (ok) session.deleteElement(rec.id);
  };

  const taken = elements.filter((e) => e.id !== editing?.id).map((e) => e.name);
  const nameOk = editing ? /^[A-Za-z][\w-]*$/.test(editing.name) && !taken.includes(editing.name) : true;

  return (
    <div className="modal-backdrop" onMouseDown={() => !editing && onClose()}>
      <div className="insert-modal" role="dialog" aria-modal="true" aria-label="Insertar" onMouseDown={(e) => e.stopPropagation()}>
        {!editing ? (
          <>
            <header className="ins-head">
              <div>
                <h2>Insertar</h2>
                <p>Arma una figura con botones, guárdala en el proyecto y se pega donde está tu cursor ({whereLabel}). Los paquetes que necesita se agregan solos al encabezado.</p>
              </div>
              <button className="icon-btn ins-close" onClick={onClose} aria-label="Cerrar">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </header>
            <div className="ins-body">
              <h3 className="ins-section">Nueva</h3>
              <div className="kind-grid">
                {KINDS.map((k) => (
                  <button key={k.kind} className="kind-card" onClick={() => startNew(k.kind)} disabled={!canEdit}>
                    <span className="kind-icon">
                      <KindIcon kind={k.kind} />
                    </span>
                    <span>
                      <strong>{k.label}</strong>
                      <span>{k.description}</span>
                    </span>
                  </button>
                ))}
              </div>
              <h3 className="ins-section">
                Del proyecto «{projectName}» <span>clic para insertar otra copia · si editas una, se actualiza en el documento</span>
              </h3>
              {elements.length === 0 ? (
                <div className="ins-empty">Aquí aparecerán las figuras que guardes (ecuacion1, tabla1…).</div>
              ) : (
                <div className="saved-grid">
                  {elements.map((rec) => {
                    const Thumb = THUMBS[rec.kind];
                    return (
                      <div key={rec.id} className="saved-card">
                        <button className="saved-thumb" onClick={() => canEdit && (onInsert(rec), onClose())} title={`Insertar ${rec.name}`} disabled={!canEdit}>
                          {Thumb ? <Thumb data={rec.data as never} /> : rec.thumb ? <img src={rec.thumb} alt="" /> : <KindIcon kind={rec.kind} size={36} />}
                        </button>
                        <div className="saved-foot">
                          <KindIcon kind={rec.kind} size={15} />
                          <span className="saved-name">{rec.name}</span>
                          {canEdit && (
                            <>
                              <button className="icon-btn" onClick={() => setEditing({ kind: rec.kind, id: rec.id, name: rec.name, data: rec.data, thumb: rec.thumb })} aria-label={`Editar ${rec.name}`} title="Editar">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                                  <path d="M4 20h4L19 9l-4-4L4 16z" />
                                </svg>
                              </button>
                              <button className="icon-btn" onClick={() => void remove(rec)} aria-label={`Eliminar ${rec.name}`} title="Eliminar">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                                  <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                                </svg>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <header className="ins-head builder-head">
              <button className="icon-btn" onClick={() => setEditing(null)} aria-label="Volver a la galería" title="Volver">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
              <span className="kind-icon small">
                <KindIcon kind={editing.kind} size={18} />
              </span>
              <h2>{kindInfo(editing.kind).label}</h2>
              <label className="name-field">
                Nombre
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value.replace(/\s+/g, '') })}
                  disabled={!!editing.id}
                  aria-invalid={!nameOk}
                  title={editing.id ? 'El nombre no cambia para no romper las referencias' : 'Letras, números, - y _'}
                />
              </label>
              <span className="spacer" />
              <button className="icon-btn ins-close" onClick={onClose} aria-label="Cerrar">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </header>
            <BuilderErrorBoundary onReset={() => setEditing(null)}>
            <div className="builder-body">
              <div className="builder-controls">
                {def && <def.Editor data={editing.data as never} name={editing.name} onChange={(data: unknown) => setEditing((e) => (e ? { ...e, data } : e))} />}
              </div>
              <div className="builder-preview">
                <div className="preview-card">{def?.Preview ? <def.Preview data={editing.data as never} name={editing.name} /> : built && <EnginePreview build={built} onImage={(thumb) => setEditing((e) => (e ? { ...e, thumb } : e))} />}</div>
                <button className="code-toggle" onClick={() => setShowCode((s) => !s)} aria-expanded={showCode}>
                  {showCode ? '▾' : '▸'} Código LaTeX que se insertará
                </button>
                {showCode && built && <pre className="code-out">{built.latex}</pre>}
                {showCode && built && built.packages.length > 0 && (
                  <p className="hint">
                    Paquetes: {built.packages.map((p) => p.name).join(', ')}
                    {built.preamble.length ? ' (y su configuración)' : ''}
                  </p>
                )}
              </div>
            </div>
            </BuilderErrorBoundary>
            <footer className="builder-foot">
              <span className="where">
                {!nameOk ? <span className="error-text">Ese nombre ya existe o no es válido.</span> : <>Se insertará en <strong>{whereLabel}</strong></>}
              </span>
              <button className="btn" onClick={() => setEditing(null)}>
                Cancelar
              </button>
              {editing.id ? (
                <>
                  <button className="btn" onClick={() => save(true)} disabled={!nameOk}>
                    Guardar e insertar otra copia
                  </button>
                  <button className="btn btn-primary" onClick={() => save(false)} disabled={!nameOk}>
                    Guardar y actualizar
                  </button>
                </>
              ) : (
                <>
                  <button className="btn" onClick={() => save(false)} disabled={!nameOk}>
                    Solo guardar
                  </button>
                  <button className="btn btn-primary" onClick={() => save(true)} disabled={!nameOk}>
                    Guardar e insertar
                  </button>
                </>
              )}
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
