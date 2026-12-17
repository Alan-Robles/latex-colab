import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { renameProjectRecord, ROLE_LABEL, type Role } from '../lib/api';
import { useAuth } from '../lib/auth';
import { readUpload, type ConnStatus, type FileEntry, type LocalUser, type Peer, type ProjectSession } from '../lib/collab';
import { compileProject, subscribeEngine, type EngineStatus } from '../lib/compiler';
import { findBlocks, planPreamble, wrapForInsert, type ElementRecord } from '../lib/elements';
import { parseLog, type LogIssue } from '../lib/logParser';
import { basename, dirname, extOf, isTextPath, isValidPath, joinPath, normalizePath } from '../lib/paths';
import { downloadBlob, exportZip } from '../lib/projects';
import { touchRecent } from '../lib/recent';
import { AUTH_DISABLED } from '../lib/supabase';
import { SyncTex, type Rect } from '../lib/synctex';
import type { Engine } from '../lib/types';
import { BinaryPreview } from './BinaryPreview';
import { useDialog } from './Dialog';
import { Editor, type EditorHandle } from './Editor';
import { FileTree } from './FileTree';
import { InsertDialog } from './insert/InsertDialog';
import { LogPanel } from './LogPanel';
import { PdfViewer } from './PdfViewer';
import { ShareDialog } from './ShareDialog';

interface Props {
  session: ProjectSession;
  userId: string;
  user: LocalUser;
  role: Role;
  onExit: () => void;
}

type CompileState =
  | { status: 'idle' }
  | { status: 'compiling'; target: string }
  | { status: 'done'; success: boolean; ms: number };

/** Pestañas de cada persona (no se comparten con el equipo): ids de archivo, estables al renombrar. */
interface Tabs {
  ids: string[];
  active: string | null;
  /** Último documento (.tex con \documentclass) que estuvo activo: se compila si la pestaña activa no lo es. */
  lastDoc: string | null;
}

const DOCCLASS = /^[^%\n]*\\documentclass/m;
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const SHORTCUT = IS_MAC ? '⌘S' : 'Ctrl+S';

function loadTabs(projectId: string, files: FileEntry[], mainFile: string): Tabs {
  const exists = (id: string | null) => !!id && files.some((f) => f.id === id);
  try {
    const raw = JSON.parse(localStorage.getItem(`latex-colab:tabs:${projectId}`) ?? 'null') as Tabs | null;
    if (raw) {
      const ids = raw.ids.filter(exists);
      if (ids.length) return { ids, active: exists(raw.active) ? raw.active : ids[0], lastDoc: exists(raw.lastDoc) ? raw.lastDoc : null };
    }
  } catch {
    // Pestañas guardadas dañadas: empezamos de nuevo.
  }
  const first = files.find((f) => f.path === mainFile) ?? files.find((f) => f.kind === 'text');
  return { ids: first ? [first.id] : [], active: first?.id ?? null, lastDoc: first?.id ?? null };
}

export function Workspace({ session, userId, user, role, onExit }: Props) {
  const dialog = useDialog();
  const auth = useAuth();
  const canEdit = role !== 'viewer';
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const byId = useMemo(() => new Map(snap.files.map((f) => [f.id, f])), [snap.files]);
  const filePaths = useMemo(() => snap.files.map((f) => f.path), [snap.files]);

  // ---------- Archivos que se pueden compilar ----------
  const computeCompilable = useCallback(() => {
    const out: string[] = [];
    for (const f of session.getSnapshot().files) {
      if (f.path.endsWith('.tex') && DOCCLASS.test(session.getText(f.path)?.toString() ?? '')) out.push(f.path);
    }
    return out.sort();
  }, [session]);
  const [texFiles, setTexFiles] = useState<string[]>(computeCompilable);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = () => {
      clearTimeout(t);
      t = setTimeout(() => setTexFiles(computeCompilable()), 400);
    };
    session.doc.on('update', onUpdate);
    return () => {
      clearTimeout(t);
      session.doc.off('update', onUpdate);
    };
  }, [session, computeCompilable]);

  // ---------- Pestañas ----------
  const [tabs, setTabs] = useState<Tabs>(() => loadTabs(session.id, snap.files, snap.mainFile));
  useEffect(() => {
    localStorage.setItem(`latex-colab:tabs:${session.id}`, JSON.stringify(tabs));
  }, [session.id, tabs]);
  // Si alguien borra un archivo, se cierra su pestaña.
  useEffect(() => {
    setTabs((t) => {
      const ids = t.ids.filter((id) => byId.has(id));
      if (ids.length === t.ids.length) return t;
      return { ids, active: t.active && byId.has(t.active) ? t.active : (ids[0] ?? null), lastDoc: t.lastDoc && byId.has(t.lastDoc) ? t.lastDoc : null };
    });
  }, [byId]);

  const current = tabs.active ? byId.get(tabs.active) : undefined;
  const openFile = current?.path ?? null;

  const openTab = useCallback(
    (id: string) => {
      const f = session.getSnapshot().files.find((x) => x.id === id);
      if (!f) return;
      setTabs((t) => {
        const at = t.active ? t.ids.indexOf(t.active) : -1;
        const ids = t.ids.includes(id) ? t.ids : [...t.ids.slice(0, at + 1), id, ...t.ids.slice(at + 1)];
        return { ids, active: id, lastDoc: DOCCLASS.test(session.getText(f.path)?.toString() ?? '') ? id : t.lastDoc };
      });
    },
    [session],
  );
  const openPath = useCallback(
    (path: string) => {
      const f = session.getSnapshot().files.find((x) => x.path === path);
      if (f) openTab(f.id);
      return f?.id ?? null;
    },
    [session, openTab],
  );
  const closeTab = (id: string) =>
    setTabs((t) => {
      const i = t.ids.indexOf(id);
      const ids = t.ids.filter((x) => x !== id);
      const active = t.active === id ? (ids[Math.min(i, ids.length - 1)] ?? null) : t.active;
      return { ids, active, lastDoc: t.lastDoc };
    });

  // ---------- Qué se compila: la pestaña activa, o el último documento abierto ----------
  const activeIsDoc = !!openFile && texFiles.includes(openFile);
  const lastDocPath = tabs.lastDoc ? byId.get(tabs.lastDoc)?.path : undefined;
  const target =
    (activeIsDoc ? openFile : null) ??
    (lastDocPath && texFiles.includes(lastDocPath) ? lastDocPath : null) ??
    (texFiles.includes(snap.mainFile) ? snap.mainFile : null) ??
    texFiles[0] ??
    null;
  const targetRef = useRef(target);
  targetRef.current = target;

  // ---------- Estado general ----------
  const [engine, setEngine] = useState<EngineStatus>({ state: 'idle' });
  const [compile, setCompile] = useState<CompileState>({ status: 'idle' });
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [compiledPath, setCompiledPath] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncTex | null>(null);
  const [pdfScroll, setPdfScroll] = useState<{ rect: Rect; n: number } | null>(null);
  const [reveal, setReveal] = useState<{ id: string; line: number; n: number } | null>(null);
  const [rawLog, setRawLog] = useState('');
  const [issues, setIssues] = useState<LogIssue[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [split, setSplit] = useState(0.5);
  const [conn, setConn] = useState<ConnStatus>(session.status);
  const [peers, setPeers] = useState<Peer[]>(() => session.peers());
  const [shareOpen, setShareOpen] = useState(false);
  const [insertWhere, setInsertWhere] = useState<string | null>(null);
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem('latex-colab:side') !== 'closed');
  const [note, setNote] = useState<string | null>(null);
  const editorHandle = useRef<EditorHandle>(null);
  const counter = useRef(0);
  const next = () => ++counter.current;

  useEffect(() => subscribeEngine(setEngine), []);
  useEffect(() => session.onStatus(setConn), [session]);
  useEffect(() => session.onPeers(() => setPeers(session.peers())), [session]);
  useEffect(() => session.setOpenFile(openFile), [session, openFile]);
  useEffect(() => localStorage.setItem('latex-colab:side', sideOpen ? 'open' : 'closed'), [sideOpen]);
  useEffect(() => {
    if (AUTH_DISABLED) void touchRecent(session.id, snap.name);
  }, [session.id, snap.name]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4500);
    return () => clearTimeout(t);
  }, [note]);

  // ---------- Compilación (en el navegador de cada quien) ----------
  const compilingRef = useRef(false);
  const pendingRef = useRef(false);
  const runCompile = useCallback(async () => {
    const goal = targetRef.current;
    if (!goal) {
      setNote('No hay documento para compilar: abre un .tex con \\documentclass.');
      return;
    }
    if (compilingRef.current) {
      pendingRef.current = true;
      return;
    }
    compilingRef.current = true;
    setCompile({ status: 'compiling', target: goal });
    try {
      const p = { ...(await session.toProject()), mainFile: goal };
      const { result, ms, texLog } = await compileProject(p);
      if (result.pdf?.length) {
        setPdf(result.pdf);
        setCompiledPath(goal);
        setSync(result.synctex ? await SyncTex.fromBytes(result.synctex, Object.keys(p.files)) : null);
      }
      const fullLog = texLog ? `${texLog}\n\n===== Salida del motor =====\n${result.log}` : result.log;
      setRawLog(fullLog);
      const found: LogIssue[] = parseLog(fullLog, Object.keys(p.files), session.textContents()).map((i) => ({
        ...i,
        file: i.file ?? goal,
      }));
      if (!result.success && !found.some((i) => i.level === 'error')) {
        found.unshift({ level: 'error', message: 'La compilación falló. Revisa el log completo.' });
      }
      setIssues(found);
      setCompile({ status: 'done', success: result.success, ms });
      if (!result.success) setShowLog(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setIssues([{ level: 'error', message }]);
      setRawLog(message);
      setCompile({ status: 'done', success: false, ms: 0 });
      setShowLog(true);
    } finally {
      compilingRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        setTimeout(() => void runCompile(), 0);
      }
    }
  }, [session]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'Enter')) {
        e.preventDefault();
        void runCompile();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runCompile]);

  // ---------- Localizador: código ↔ PDF (SyncTeX) ----------
  const onEditorLine = (path: string, line: number) => {
    if (extOf(path) !== 'tex') return;
    if (!sync) {
      if (!compiledPath) setNote(`Compila para ubicar esta línea en el PDF (${SHORTCUT}).`);
      return;
    }
    const rects = sync.forward(path, line);
    if (rects.length) {
      setPdfScroll({ rect: rects[0], n: next() });
      setNote(null);
    } else if (!sync.files.has(path)) {
      setNote(`El PDF es de ${basename(compiledPath ?? '')}: compila ${basename(path)} para ubicar esta línea.`);
    }
  };

  const onPdfClick = (page: number, x: number, y: number) => {
    const loc = sync?.reverse(page, x, y);
    if (!loc) return;
    const id = openPath(loc.path);
    if (!id) return;
    setReveal({ id, line: loc.line, n: next() });
  };

  const onJump = (issue: LogIssue) => {
    const file = issue.file && filePaths.includes(issue.file) ? issue.file : target;
    const id = file ? openPath(file) : null;
    if (id && issue.line) setReveal({ id, line: issue.line, n: next() });
  };

  // ---------- Insertar (ecuaciones, tablas, gráficas…) ----------
  /** Agrega al documento que se compila los paquetes y la configuración que pide el elemento. */
  const applyPreamble = (rec: ElementRecord): number => {
    const docPath = targetRef.current;
    const yt = docPath ? session.getText(docPath) : undefined;
    if (!yt) return 0;
    const plan = planPreamble(yt.toString(), rec.packages, rec.preamble);
    session.doc.transact(() => plan.forEach((p) => yt.insert(p.pos, p.text)));
    return plan.length;
  };

  const openInsert = () => {
    const line = current?.kind === 'text' ? editorHandle.current?.cursorLine() : null;
    setInsertWhere(current?.kind === 'text' && line ? `${basename(current.path)}, línea ${line}` : target ? `${basename(target)} (al final)` : 'el documento');
  };

  const insertElement = (rec: ElementRecord) => {
    const text = wrapForInsert(rec);
    let where: string | null = null;
    if (current?.kind === 'text' && editorHandle.current?.insert(text, rec.block)) {
      where = current.path;
    } else if (target) {
      const yt = session.getText(target);
      if (yt) {
        const src = yt.toString();
        const at = src.lastIndexOf('\\end{document}');
        yt.insert(at >= 0 ? at : src.length, `${text}\n\n`);
        where = target;
      }
    }
    if (!where) {
      setNote('Abre un archivo .tex para insertar.');
      return;
    }
    const added = applyPreamble(rec);
    setNote(`«${rec.name}» insertado en ${basename(where)}${added ? ` · paquetes agregados a ${basename(targetRef.current ?? '')}` : ''}.`);
  };

  /** Reemplaza el contenido de cada copia marcada de este elemento en todos los archivos. */
  const updateEverywhere = (rec: ElementRecord): number => {
    let count = 0;
    session.doc.transact(() => {
      for (const f of session.getSnapshot().files) {
        if (f.kind !== 'text') continue;
        const yt = session.getText(f.path);
        if (!yt) continue;
        const blocks = findBlocks(yt.toString(), rec.name);
        for (const b of [...blocks].reverse()) {
          yt.delete(b.from, b.to - b.from);
          yt.insert(b.from, rec.latex);
          count++;
        }
      }
    });
    if (count) applyPreamble(rec);
    return count;
  };

  // ---------- Operaciones de archivos ----------
  const exists = (path: string) => filePaths.includes(path) || snap.folders.includes(path);
  const info = (title: string, message: string) => dialog.confirm({ title, message, confirm: 'Entendido' });

  const askPath = async (title: string, initialPath: string, confirm: string): Promise<string | null> => {
    const raw = await dialog.prompt({ title, label: 'Ruta (puedes usar carpetas, p. ej. secciones/metodo.tex)', initial: initialPath, confirm });
    if (raw === null) return null;
    const path = normalizePath(raw);
    if (!isValidPath(path)) {
      await info('Nombre no válido', `"${raw}" no es un nombre válido.`);
      return null;
    }
    return path;
  };

  const onNewFile = async (folder: string) => {
    const path = await askPath('Nuevo archivo', joinPath(folder, 'nuevo.tex'), 'Crear');
    if (!path) return;
    if (exists(path)) return void (await info('Ya existe', `Ya hay un archivo o carpeta "${path}".`));
    if (!isTextPath(path)) {
      return void (await info('Tipo no editable', 'Solo se pueden crear archivos de texto (.tex, .bib, .sty, .txt…). Para imágenes usa "Subir".'));
    }
    session.createTextFile(path);
    setTimeout(() => openPath(path), 0);
  };

  const onNewFolder = async (folder: string) => {
    const raw = await dialog.prompt({ title: 'Nueva carpeta', initial: joinPath(folder, 'figuras'), confirm: 'Crear' });
    if (raw === null) return;
    const path = normalizePath(raw);
    if (isValidPath(path) && !exists(path)) session.createFolder(path);
  };

  const [uploading, setUploading] = useState(0);
  const onUpload = async (folder: string, list: File[]) => {
    for (const file of list) {
      const [path, content] = await readUpload(file, folder);
      if (filePaths.includes(path)) {
        const ok = await dialog.confirm({
          title: 'Reemplazar archivo',
          message: `"${path}" ya existe. ¿Reemplazarlo con el archivo subido?`,
          confirm: 'Reemplazar',
          danger: true,
        });
        if (!ok) continue;
      }
      setUploading((n) => n + 1);
      try {
        await session.putFile(path, content);
      } catch (err) {
        await info('No se pudo subir', `${path}: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const movePath = async (from: string, to: string, type: 'file' | 'folder') => {
    if (from === to) return;
    if (type === 'folder' && to.startsWith(`${from}/`)) return;
    if (exists(to)) return void (await info('Ya existe', `Ya hay un archivo o carpeta "${to}".`));
    session.move(from, to, type);
  };

  const onRename = async (path: string, type: 'file' | 'folder') => {
    const to = await askPath(type === 'file' ? 'Renombrar archivo' : 'Renombrar carpeta', path, 'Renombrar');
    if (to) await movePath(path, to, type);
  };

  const onMove = (path: string, type: 'file' | 'folder', dest: string) => {
    if (dirname(path) !== dest) void movePath(path, joinPath(dest, basename(path)), type);
  };

  const onDelete = async (path: string, type: 'file' | 'folder') => {
    const inside = type === 'folder' ? filePaths.filter((f) => f.startsWith(`${path}/`)).length : 0;
    const ok = await dialog.confirm({
      title: type === 'file' ? 'Eliminar archivo' : 'Eliminar carpeta',
      message:
        type === 'file'
          ? `¿Eliminar "${path}" para todo el equipo?`
          : `¿Eliminar la carpeta "${path}"${inside ? ` y sus ${inside} archivo(s)` : ''} para todo el equipo?`,
      confirm: 'Eliminar',
      danger: true,
    });
    if (ok) session.remove(path, type);
  };

  const onRenameProject = async () => {
    if (!canEdit) return;
    const name = await dialog.prompt({ title: 'Nombre del proyecto', initial: snap.name, confirm: 'Guardar' });
    if (!name?.trim()) return;
    session.setMeta('name', name.trim());
    if (!AUTH_DISABLED) {
      renameProjectRecord(session.id, name.trim()).catch((err) =>
        info('No se pudo actualizar el nombre en tu lista', err instanceof Error ? err.message : String(err)),
      );
    }
  };

  const onChangeName = async () => {
    const name = await dialog.prompt({ title: 'Tu nombre', label: 'Así te verá tu equipo', initial: user.name, confirm: 'Guardar' });
    if (name?.trim()) await auth.rename(name.trim());
  };

  const onShare = async () => {
    if (!AUTH_DISABLED) return setShareOpen(true);
    const link = `${window.location.origin}${window.location.pathname}#/p/${session.id}`;
    try {
      await navigator.clipboard.writeText(link);
      setNote('Enlace del proyecto copiado.');
    } catch {
      await dialog.prompt({ title: 'Enlace del proyecto', label: 'Compártelo con tu equipo', initial: link, confirm: 'Listo' });
    }
  };

  const onDownloadZip = async () => {
    const p = await session.toProject();
    downloadBlob(await exportZip(p), `${p.name}.zip`);
  };

  // ---------- Divisor editor | PDF ----------
  const mainRef = useRef<HTMLDivElement>(null);
  const startDrag = (e: ReactMouseEvent) => {
    e.preventDefault();
    const host = mainRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const move = (ev: MouseEvent) => setSplit(Math.min(0.75, Math.max(0.25, (ev.clientX - rect.left) / rect.width)));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('dragging');
    };
    document.body.classList.add('dragging');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const peersByFile = useMemo(() => {
    const m: Record<string, Peer[]> = {};
    for (const p of peers) if (p.file) (m[p.file] ??= []).push(p);
    return m;
  }, [peers]);

  const tabFiles = tabs.ids.map((id) => byId.get(id)).filter((f): f is FileEntry => !!f);
  const tabLabel = (f: FileEntry) => {
    const name = basename(f.path);
    const dup = tabFiles.some((o) => o.id !== f.id && basename(o.path) === name);
    return { name, folder: dup ? dirname(f.path) : '' };
  };

  const errorCount = issues.filter((i) => i.level === 'error').length;
  const warnCount = issues.length - errorCount;
  const compiling = compile.status === 'compiling';
  const targetNote = !target
    ? 'abre un .tex con \\documentclass'
    : compiledPath && compiledPath !== target && !compiling
      ? `El PDF muestra ${basename(compiledPath)}`
      : activeIsDoc
        ? 'pestaña activa'
        : 'último documento abierto';

  const statusText =
    compile.status === 'compiling'
      ? `Compilando ${basename(compile.target)}…`
      : compile.status === 'done'
        ? compile.success
          ? `✓ ${basename(compiledPath ?? '')} · ${(compile.ms / 1000).toFixed(1)} s${warnCount ? ` · ${warnCount} aviso${warnCount > 1 ? 's' : ''}` : ''}`
          : `✕ Error al compilar · ${errorCount} error${errorCount === 1 ? '' : 'es'}`
        : 'Sin compilar todavía';

  return (
    <div className="ws">
      {sideOpen ? (
        <aside className="side">
          <div className="side-top">
            <button className="logo" onClick={onExit} aria-label="Mis proyectos" title="Mis proyectos">
              ∫
            </button>
            <div className="side-top-actions">
              <button className="icon-btn" onClick={onChangeName} aria-label="Tu nombre" title={`Tu nombre: ${user.name}`}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
                </svg>
              </button>
              <button className="icon-btn" onClick={() => setSideOpen(false)} aria-label="Ocultar panel" title="Ocultar panel">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M9 4v16" />
                </svg>
              </button>
            </div>
          </div>

          <div className="side-project">
            <button className="project-title" onClick={onRenameProject} title={canEdit ? 'Renombrar proyecto' : snap.name} disabled={!canEdit}>
              {snap.name}
            </button>
            <button className="share-pill" onClick={onShare} title={AUTH_DISABLED ? 'Copiar el enlace del proyecto' : `Miembros e invitaciones · tu rol: ${ROLE_LABEL[role]}`}>
              Compartir
            </button>
          </div>
          {!canEdit && <div className="readonly-note">Solo lectura: puedes ver y compilar, no editar.</div>}

          <FileTree
            files={filePaths}
            folders={snap.folders}
            selected={openFile}
            peersByFile={peersByFile}
            readOnly={!canEdit}
            onSelect={(p) => p && openPath(p)}
            onNewFile={onNewFile}
            onNewFolder={onNewFolder}
            onUpload={onUpload}
            onRename={onRename}
            onDelete={onDelete}
            onMove={onMove}
          />

          <div className="side-foot">
            <span className={`conn conn-${conn}`} title={conn === 'connected' ? 'Sincronizado con el equipo' : 'Sin conexión: tus cambios se guardan y se enviarán al reconectar'}>
              {conn === 'connected' ? 'En línea' : conn === 'connecting' ? 'Conectando…' : 'Sin conexión'}
            </span>
            <div className="avatars">
              {peers.map((p) => (
                <span key={p.clientId} className="avatar" style={{ background: p.color }} title={`${p.name}${p.file ? ` · ${p.file}` : ''}`}>
                  {p.name.slice(0, 1).toUpperCase()}
                </span>
              ))}
              <button className="avatar" style={{ background: user.color }} title={`Tú: ${user.name}`} onClick={onChangeName}>
                {user.name.slice(0, 1).toUpperCase()}
              </button>
            </div>
          </div>
        </aside>
      ) : (
        <aside className="rail">
          <button className="logo" onClick={onExit} aria-label="Mis proyectos" title="Mis proyectos">
            ∫
          </button>
          <button className="icon-btn" onClick={() => setSideOpen(true)} aria-label="Mostrar panel" title="Mostrar panel">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
            </svg>
          </button>
        </aside>
      )}

      <div className="ws-main" ref={mainRef}>
        <section className="editor-col" style={{ width: `${split * 100}%` }}>
          <div className="tabs-bar" role="tablist" aria-label="Archivos abiertos">
            {tabFiles.map((f) => {
              const { name, folder } = tabLabel(f);
              const on = f.id === tabs.active;
              return (
                <div key={f.id} className={`tab${on ? ' on' : ''}`}>
                  <button
                    role="tab"
                    aria-selected={on}
                    className="tab-open"
                    onClick={() => openTab(f.id)}
                    onAuxClick={(e) => e.button === 1 && closeTab(f.id)}
                    title={f.path}
                  >
                    <span className={`tree-kind kind-${f.path.endsWith('.tex') ? 'tex' : f.path.endsWith('.bib') ? 'bib' : f.kind === 'binary' ? 'img' : 'other'}`} aria-hidden="true" />
                    {name}
                    {folder && <span className="tab-folder">{folder}</span>}
                    {(peersByFile[f.path] ?? []).map((p) => (
                      <span key={p.clientId} className="peer-dot" style={{ background: p.color }} title={`${p.name} está aquí`}>
                        {p.name.slice(0, 1).toUpperCase()}
                      </span>
                    ))}
                  </button>
                  <button className="tab-close" onClick={() => closeTab(f.id)} aria-label={`Cerrar ${name}`} title="Cerrar">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>

          {engine.state === 'loading' && (
            <div className="engine-banner">
              Descargando paquetes de LaTeX a tu navegador{engine.percent !== null ? ` · ${engine.percent}%` : '…'} (solo la primera vez)
              <div className="progress">
                <div style={{ width: `${engine.percent ?? 5}%` }} />
              </div>
            </div>
          )}
          {engine.state === 'error' && <div className="engine-banner error">No se pudo iniciar el motor LaTeX: {engine.message}</div>}

          <div className="editor-area">
            {current?.kind === 'text' && (
              <Editor
                ref={editorHandle}
                key={current.id}
                session={session}
                fileId={current.id}
                path={current.path}
                readOnly={!canEdit}
                onCompile={() => void runCompile()}
                onLineClick={(line) => onEditorLine(current.path, line)}
                reveal={reveal && reveal.id === current.id ? reveal : null}
              />
            )}
            {current?.kind === 'binary' && current.hash && (
              <BinaryPreview projectId={session.id} path={current.path} hash={current.hash} size={current.size ?? 0} />
            )}
            {!current && <div className="empty">Abre un archivo desde el panel de la izquierda.</div>}
          </div>

          {showLog && <LogPanel issues={issues} rawLog={rawLog} onJump={onJump} onClose={() => setShowLog(false)} />}

          <div className="statusbar">
            <button
              className={`status-compile${compile.status === 'done' ? (compile.success ? ' ok' : ' fail') : ''}`}
              onClick={() => setShowLog((s) => !s)}
              title={showLog ? 'Ocultar el log' : 'Ver el log'}
            >
              {statusText}
            </button>
            <span className="status-spacer" />
            <span className="status-note">
              {note ?? (uploading > 0 ? `Subiendo ${uploading} archivo(s)…` : 'Doble clic en el código o en el PDF para ir al otro lado')}
            </span>
            <button className="icon-btn" onClick={onDownloadZip} aria-label="Descargar el proyecto en .zip" title="Descargar el proyecto en .zip">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M21 8v12H3V8M1 4h22v4H1zM10 12h4" />
              </svg>
            </button>
          </div>
        </section>

        <div className="splitter" onMouseDown={startDrag} role="separator" aria-orientation="vertical" aria-label="Cambiar tamaño de los paneles" />

        <section className="pdf-col" style={{ width: `${(1 - split) * 100}%` }}>
          <PdfViewer
            pdf={pdf}
            filename={`${basename(compiledPath ?? target ?? 'documento').replace(/\.tex$/, '')}.pdf`}
            scrollTo={pdfScroll}
            onSyncClick={sync ? onPdfClick : undefined}
            dimmed={compiling}
            toolbarLeft={
              <>
                <button className="compile-btn" onClick={() => void runCompile()} disabled={!target || engine.state === 'error'} title={`Compilar (${SHORTCUT})`}>
                  <svg className={compiling ? 'spin' : ''} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                    <path d="M21 3v5h-5" />
                  </svg>
                  {compiling ? 'Compilando…' : 'Compilar'}
                </button>
                <button className="insert-btn" onClick={openInsert} disabled={!canEdit} title={canEdit ? 'Insertar ecuación, tabla, gráfica…' : 'Solo lectura'}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  Insertar
                </button>
                <span className="compile-target">
                  <strong>{target ? basename(target) : 'Sin documento'}</strong>
                  <span>{targetNote}</span>
                </span>
                <select
                  className="engine-select"
                  value={snap.engine}
                  disabled={!canEdit}
                  onChange={(e) => session.setMeta('engine', e.target.value as Engine)}
                  aria-label="Motor de LaTeX"
                  title="Motor de LaTeX (para todo el proyecto)"
                >
                  <option value="pdflatex">pdfLaTeX</option>
                  <option value="xelatex">XeLaTeX</option>
                  <option value="lualatex">LuaLaTeX</option>
                </select>
              </>
            }
          />
          {insertWhere && (
            <InsertDialog
              session={session}
              projectName={snap.name}
              whereLabel={insertWhere}
              canEdit={canEdit}
              onInsert={insertElement}
              onUpdated={updateEverywhere}
              onClose={() => setInsertWhere(null)}
            />
          )}
          {shareOpen && (
            <ShareDialog projectId={session.id} projectName={snap.name} userId={userId} role={role} onClose={() => setShareOpen(false)} onLeft={onExit} />
          )}
        </section>
      </div>
    </div>
  );
}
