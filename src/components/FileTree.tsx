import { useMemo, useRef, useState, type DragEvent } from 'react';
import type { Peer } from '../lib/collab';
import { basename, dirname, extOf } from '../lib/paths';

interface TreeNode {
  name: string;
  path: string;
  type: 'folder' | 'file';
  children: TreeNode[];
}

interface Props {
  files: string[];
  folders: string[];
  /** Archivo de la pestaña activa. */
  selected: string | null;
  /** Quién del equipo tiene abierto cada archivo. */
  peersByFile: Record<string, Peer[]>;
  /** Lectores: sin crear, subir, mover, renombrar ni borrar. */
  readOnly?: boolean;
  onSelect: (path: string) => void;
  onNewFile: (folder: string) => void;
  onNewFolder: (folder: string) => void;
  onUpload: (folder: string, files: File[]) => void;
  onRename: (path: string, type: 'file' | 'folder') => void;
  onDelete: (path: string, type: 'file' | 'folder') => void;
  onMove: (path: string, type: 'file' | 'folder', targetFolder: string) => void;
}

function buildTree(files: string[], folders: string[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', type: 'folder', children: [] };
  const index = new Map<string, TreeNode>([['', root]]);
  const ensureFolder = (path: string): TreeNode => {
    const found = index.get(path);
    if (found) return found;
    const parent = ensureFolder(dirname(path));
    const node: TreeNode = { name: basename(path), path, type: 'folder', children: [] };
    parent.children.push(node);
    index.set(path, node);
    return node;
  };
  folders.forEach(ensureFolder);
  for (const f of files) {
    ensureFolder(dirname(f)).children.push({ name: basename(f), path: f, type: 'file', children: [] });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => (a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : a.name.localeCompare(b.name, 'es')));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

function fileKind(path: string): string {
  const ext = extOf(path);
  if (ext === 'tex') return 'tex';
  if (ext === 'bib') return 'bib';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'eps', 'pdf'].includes(ext)) return 'img';
  return 'other';
}

const DRAG_TYPE = 'application/x-latex-colab-path';

export function FileTree(props: Props) {
  const { files, folders, selected, onSelect } = props;
  const tree = useMemo(() => buildTree(files, folders), [files, folders]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  // Carpeta donde se crean/suben archivos: la última carpeta pulsada, o la del archivo abierto.
  const [focusFolder, setFocusFolder] = useState<string | null>(null);
  const activeFolder = focusFolder ?? (selected ? dirname(selected) : '');

  const toggle = (path: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  const handleDrop = (e: DragEvent, folder: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    const moved = e.dataTransfer.getData(DRAG_TYPE);
    if (moved) {
      const [type, path] = JSON.parse(moved) as ['file' | 'folder', string];
      props.onMove(path, type, folder);
    } else if (e.dataTransfer.files.length) {
      props.onUpload(folder, Array.from(e.dataTransfer.files));
    }
  };

  const dropProps = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(folder);
    },
    onDragLeave: (e: DragEvent) => {
      e.stopPropagation();
      setDropTarget((t) => (t === folder ? null : t));
    },
    onDrop: (e: DragEvent) => handleDrop(e, folder),
  });

  const renderNode = (node: TreeNode, depth: number) => {
    const isFolder = node.type === 'folder';
    const isOpen = isFolder && !collapsed.has(node.path);
    const isSelected = isFolder ? focusFolder === node.path : selected === node.path && focusFolder === null;
    return (
      <li key={node.path}>
        <div
          className={`tree-row${isSelected ? ' selected' : ''}${isFolder && dropTarget === node.path ? ' drop' : ''}`}
          style={{ paddingLeft: 10 + depth * 16 }}
          draggable={!props.readOnly}
          onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, JSON.stringify([node.type, node.path]))}
          {...(props.readOnly ? {} : isFolder ? dropProps(node.path) : dropProps(dirname(node.path)))}
          onClick={() => {
            if (isFolder) {
              toggle(node.path);
              setFocusFolder(node.path);
            } else {
              setFocusFolder(null);
              onSelect(node.path);
            }
          }}
          title={node.path}
        >
          {isFolder ? (
            <svg className={`tree-chevron${isOpen ? ' open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          ) : (
            <span className={`tree-kind kind-${fileKind(node.path)}`} aria-hidden="true" />
          )}
          <span className="tree-name">{node.name}</span>
          {!isFolder &&
            (props.peersByFile[node.path] ?? []).map((p) => (
              <span key={p.clientId} className="peer-dot" style={{ background: p.color }} title={`${p.name} está aquí`}>
                {p.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
          {!props.readOnly && (
            <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
              <button aria-label={`Renombrar ${node.name}`} title="Renombrar" onClick={() => props.onRename(node.path, node.type)}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                  <path d="M4 20h4L19 9l-4-4L4 16z" />
                </svg>
              </button>
              <button aria-label={`Eliminar ${node.name}`} title="Eliminar" onClick={() => props.onDelete(node.path, node.type)}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                  <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                </svg>
              </button>
            </span>
          )}
        </div>
        {isFolder && isOpen && node.children.length > 0 && <ul>{node.children.map((c) => renderNode(c, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <div className="file-tree">
      <div className="tree-header">
        <span>Archivos</span>
        <div className="tree-header-actions" hidden={props.readOnly}>
          <button className="icon-btn" aria-label="Nuevo archivo" title="Nuevo archivo" onClick={() => props.onNewFile(activeFolder)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
              <path d="M14 3v5h5M12 12v6M9 15h6" />
            </svg>
          </button>
          <button className="icon-btn" aria-label="Nueva carpeta" title="Nueva carpeta" onClick={() => props.onNewFolder(activeFolder)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              <path d="M12 10v6M9 13h6" />
            </svg>
          </button>
          <button className="icon-btn" aria-label="Subir archivos" title="Subir archivos (imágenes, .bib, .tex…)" onClick={() => uploadRef.current?.click()}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />
            </svg>
          </button>
          <input
            ref={uploadRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) props.onUpload(activeFolder, Array.from(e.target.files));
              e.target.value = '';
            }}
          />
        </div>
      </div>
      <div
        className={`tree-body${dropTarget === '' ? ' drop' : ''}`}
        {...(props.readOnly ? {} : dropProps(''))}
        onClick={(e) => {
          if (e.target === e.currentTarget) setFocusFolder('');
        }}
      >
        <ul>{tree.map((n) => renderNode(n, 0))}</ul>
        {!props.readOnly && (
          <p className="tree-hint">
            {activeFolder ? <>Nuevos archivos en <code>{activeFolder}/</code> · </> : null}
            Arrastra archivos aquí para subirlos.
          </p>
        )}
      </div>
    </div>
  );
}
