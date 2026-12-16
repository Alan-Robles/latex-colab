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
import { readUpload, type ConnStatus, type LocalUser, type Peer, type ProjectSession } from '../lib/collab';
import { compileProject, subscribeEngine, type EngineStatus } from '../lib/compiler';
import { parseLog, type LogIssue } from '../lib/logParser';
import { basename, dirname, isTextPath, isValidPath, joinPath, normalizePath } from '../lib/paths';
import { downloadBlob, exportZip } from '../lib/projects';
import { touchRecent } from '../lib/recent';
import { AUTH_DISABLED } from '../lib/supabase';
import type { Engine } from '../lib/types';
import { BinaryPreview } from './BinaryPreview';
import { useDialog } from './Dialog';
import { Editor, type EditorHandle } from './Editor';
import { FileTree } from './FileTree';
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
  | { status: 'compiling' }
  | { status: 'done'; success: boolean; ms: number };

const DOCCLASS = /^[^%\n]*\\documentclass/m;

export function Workspace({ session, userId, user, role, onExit }: Props) {
  const dialog = useDialog();
  const auth = useAuth();
  const canEdit = role !== 'viewer';
  const [shareOpen, setShareOpen] = useState(false);
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);

  // El archivo abierto se sigue por id: si alguien lo renombra, sigue abierto.
  const [openId, setOpenId] = useState<string | null>(() => {
    const s = session.getSnapshot();
    return (s.files.find((f) => f.path === s.mainFile) ?? s.files.find((f) => f.kind === 'text'))?.id ?? null;
  });
  const current = snap.files.find((f) => f.id === openId);
  const openFile = current?.path ?? null;
  const openFileByPath = useCallback(
    (path: string | null) => setOpenId(path ? (session.getSnapshot().files.find((f) => f.path === path)?.id ?? null) : null),
    [session],
  );

  const [engine, setEngine] = useState<EngineStatus>({ state: 'idle' });
  const [compile, setCompile] = useState<CompileState>({ status: 'idle' });
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [rawLog, setRawLog] = useState('');
  const [issues, setIssues] = useState<LogIssue[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [split, setSplit] = useState(0.5);
  const [conn, setConn] = useState<ConnStatus>(session.status);
  const [peers, setPeers] = useState<Peer[]>(() => session.peers());
  const [copied, setCopied] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const editorHandle = useRef<EditorHandle>(null);

  useEffect(() => subscribeEngine(setEngine), []);
  useEffect(() => session.onStatus(setConn), [session]);
  useEffect(() => session.onPeers(() => setPeers(session.peers())), [session]);
  useEffect(() => session.setOpenFile(openFile), [session, openFile]);
  useEffect(() => {
    if (AUTH_DISABLED) void touchRecent(session.id, snap.name);
  }, [session.id, snap.name]);

  // Archivos que se pueden compilar (.tex con \documentclass). Se recalcula poco después de cada cambio.
  const computeCompilable = useCallback(() => {
    const out: string[] = [];
    for (const f of session.getSnapshot().files) {
      if (!f.path.endsWith('.tex')) continue;
      if (DOCCLASS.test(session.getText(f.path)?.toString() ?? '')) out.push(f.path);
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

  // ---------- Compilación (en el navegador de cada quien) ----------
  const compilingRef = useRef(false);
  const pendingRef = useRef(false);
  const runCompile = useCallback(async () => {
    if (compilingRef.current) {
      pendingRef.current = true;
      return;
    }
    compilingRef.current = true;
    setCompile({ status: 'compiling' });
    try {
      const p = await session.toProject();
      const { result, ms, texLog } = await compileProject(p);
      if (result.pdf) setPdf(result.pdf);
      const fullLog = texLog ? `${texLog}\n\n===== Salida del motor =====\n${result.log}` : result.log;
      setRawLog(fullLog);
      const found: LogIssue[] = parseLog(fullLog, Object.keys(p.files), session.textContents()).map((i) => ({
        ...i,
        file: i.file ?? p.mainFile,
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

  // ---------- Operaciones de archivos ----------
  const filePaths = useMemo(() => snap.files.map((f) => f.path), [snap.files]);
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
    setTimeout(() => openFileByPath(path), 0);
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

  const onMove = (path: string, type: 'file' | 'folder', target: string) => {
    if (dirname(path) !== target) void movePath(path, joinPath(target, basename(path)), type);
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
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      await dialog.prompt({ title: 'Enlace del proyecto', label: 'Compártelo con tu equipo', initial: link, confirm: 'Listo' });
    }
  };

  const onDownloadZip = async () => {
    const p = await session.toProject();
    downloadBlob(await exportZip(p), `${p.name}.zip`);
  };

  const onJump = (issue: LogIssue) => {
    const file = issue.file && filePaths.includes(issue.file) ? issue.file : snap.mainFile;
    openFileByPath(file);
    if (issue.line) setTimeout(() => editorHandle.current?.goToLine(issue.line!), 50);
  };

  // ---------- Divisor editor | PDF ----------
  const mainRef = useRef<HTMLDivElement>(null);
  const startDrag = (e: ReactMouseEvent) => {
    e.preventDefault();
    const host = mainRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const move = (ev: MouseEvent) => setSplit(Math.min(0.8, Math.max(0.2, (ev.clientX - rect.left) / rect.width)));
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

  const errorCount = issues.filter((i) => i.level === 'error').length;
  const warnCount = issues.length - errorCount;

  return (
    <div className="workspace">
      <header className="topbar">
        <button className="btn ghost" onClick={onExit} title="Volver a mis proyectos">
          ← Proyectos
        </button>
        <button className="project-name" onClick={onRenameProject} title="Renombrar proyecto">
          {snap.name}
        </button>
        {!canEdit && <span className="role-badge role-viewer">Solo lectura</span>}
        <span className={`conn conn-${conn}`} title={conn === 'connected' ? 'Sincronizado con el equipo' : 'Sin conexión: tus cambios se guardan y se enviarán al reconectar'}>
          {conn === 'connected' ? 'En línea' : conn === 'connecting' ? 'Conectando…' : 'Sin conexión'}
        </span>
        {uploading > 0 && <span className="save-state pending">Subiendo {uploading}…</span>}

        <div className="topbar-spacer" />

        <div className="peers">
          {peers.map((p) => (
            <span key={p.clientId} className="avatar" style={{ background: p.color }} title={`${p.name}${p.file ? ` · ${p.file}` : ''}`}>
              {p.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
          <button className="avatar me" style={{ background: user.color }} title={`Tú: ${user.name} (cambiar nombre)`} onClick={onChangeName}>
            {user.name.slice(0, 1).toUpperCase()}
          </button>
        </div>
        <button className="btn" onClick={onShare} title={AUTH_DISABLED ? 'Copiar el enlace del proyecto' : `Miembros e invitaciones · tu rol: ${ROLE_LABEL[role]}`}>
          {copied ? '✓ Enlace copiado' : 'Compartir'}
        </button>

        <label className="field">
          <span>Compilar</span>
          <select value={snap.mainFile} disabled={!canEdit} onChange={(e) => session.setMeta('mainFile', e.target.value)}>
            {!texFiles.includes(snap.mainFile) && <option value={snap.mainFile}>{snap.mainFile}</option>}
            {texFiles.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Motor</span>
          <select value={snap.engine} disabled={!canEdit} onChange={(e) => session.setMeta('engine', e.target.value as Engine)}>
            <option value="pdflatex">pdfLaTeX</option>
            <option value="xelatex">XeLaTeX</option>
            <option value="lualatex">LuaLaTeX</option>
          </select>
        </label>
        <button className="btn btn-primary compile-btn" onClick={() => void runCompile()} disabled={engine.state === 'error'} title="Compilar (Ctrl/⌘ + S)">
          {compile.status === 'compiling' ? 'Compilando…' : 'Compilar'}
        </button>
        <button className={`btn log-btn${errorCount ? ' has-errors' : ''}`} onClick={() => setShowLog((s) => !s)}>
          Log
          {compile.status === 'done' && (
            <>
              {errorCount > 0 && <span className="count err">{errorCount}</span>}
              {warnCount > 0 && <span className="count warn">{warnCount}</span>}
            </>
          )}
        </button>
        <button className="btn" onClick={onDownloadZip} title="Descargar el proyecto completo en .zip">
          ⤓ .zip
        </button>
      </header>

      {engine.state === 'loading' && (
        <div className="engine-banner">
          Descargando paquetes de LaTeX a tu navegador
          {engine.percent !== null ? ` · ${engine.percent}%` : '…'} (solo la primera vez; después quedan guardados)
          <div className="progress">
            <div style={{ width: `${engine.percent ?? 5}%` }} />
          </div>
        </div>
      )}
      {engine.state === 'error' && <div className="engine-banner error">No se pudo iniciar el motor LaTeX: {engine.message}</div>}

      <div className="body">
        <aside className="sidebar">
          <FileTree
            files={filePaths}
            folders={snap.folders}
            selected={openFile}
            mainFile={snap.mainFile}
            compilable={texFiles}
            peersByFile={peersByFile}
            readOnly={!canEdit}
            onSelect={(p) => openFileByPath(p || null)}
            onNewFile={onNewFile}
            onNewFolder={onNewFolder}
            onUpload={onUpload}
            onRename={onRename}
            onDelete={onDelete}
            onMove={onMove}
            onSetMain={(p) => session.setMeta('mainFile', p)}
          />
        </aside>

        <div className="main" ref={mainRef}>
          <section className="editor-pane" style={{ width: `${split * 100}%` }}>
            <div className="panel-header">
              <span>{openFile ?? 'Ningún archivo abierto'}</span>
              <div className="panel-header-actions">
                {openFile &&
                  (peersByFile[openFile] ?? []).map((p) => (
                    <span key={p.clientId} className="peer-chip" style={{ borderColor: p.color, color: p.color }}>
                      {p.name}
                    </span>
                  ))}
                {canEdit && openFile && openFile !== snap.mainFile && texFiles.includes(openFile) && (
                  <button onClick={() => session.setMeta('mainFile', openFile)}>★ Compilar este archivo</button>
                )}
              </div>
            </div>
            <div className="editor-area" ref={editorRef}>
              {current?.kind === 'text' && (
                <Editor
                  ref={editorHandle}
                  key={current.id}
                  session={session}
                  fileId={current.id}
                  path={current.path}
                  readOnly={!canEdit}
                  onCompile={() => void runCompile()}
                />
              )}
              {current?.kind === 'binary' && current.hash && (
                <BinaryPreview projectId={session.id} path={current.path} hash={current.hash} size={current.size ?? 0} />
              )}
              {!current && <div className="empty">Elige un archivo del panel izquierdo.</div>}
            </div>
            {showLog && <LogPanel issues={issues} rawLog={rawLog} onJump={onJump} onClose={() => setShowLog(false)} />}
          </section>
          <div className="splitter" onMouseDown={startDrag} />
          <section className="pdf-pane" style={{ width: `${(1 - split) * 100}%` }}>
            <PdfViewer pdf={pdf} filename={`${basename(snap.mainFile).replace(/\.tex$/, '')}.pdf`} />
            {shareOpen && (
              <ShareDialog
                projectId={session.id}
                projectName={snap.name}
                userId={userId}
                role={role}
                onClose={() => setShareOpen(false)}
                onLeft={onExit}
              />
            )}
            {compile.status === 'done' && (
              <div className={`compile-status ${compile.success ? 'ok' : 'fail'}`}>
                {compile.success ? `Compilado en ${(compile.ms / 1000).toFixed(1)} s` : 'Error al compilar'}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
