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
  selected: string | null;
  mainFile: string;
  /** Archivos .tex con \documentclass (se pueden elegir como principal). */
  compilable: string[];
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
  onSetMain: (path: string) => void;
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

function fileIcon(path: string): string {
  const ext = extOf(path);
  if (ext === 'tex') return 'TeX';
  if (ext === 'bib') return 'Bib';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'eps'].includes(ext)) return 'Img';
  if (ext === 'pdf') return 'PDF';
  if (['sty', 'cls', 'bst'].includes(ext)) return 'Sty';
  return 'Txt';
}

const DRAG_TYPE = 'application/x-latex-colab-path';

export function FileTree(props: Props) {
  const { files, folders, selected, mainFile, onSelect } = props;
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
    const isMain = node.path === mainFile;
    return (
      <li key={node.path}>
        <div
          className={`tree-row${isSelected ? ' selected' : ''}${isFolder && dropTarget === node.path ? ' drop' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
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
          <span className={`tree-icon ${isFolder ? 'folder' : `file-${fileIcon(node.path).toLowerCase()}`}`}>
            {isFolder ? (isOpen ? '▾' : '▸') : fileIcon(node.path)}
          </span>
          <span className="tree-name">{node.name}</span>
          {!isFolder &&
            (props.peersByFile[node.path] ?? []).map((p) => (
              <span key={p.clientId} className="peer-dot" style={{ background: p.color }} title={`${p.name} está aquí`}>
                {p.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
          {isMain && <span className="main-badge" title="Archivo que se compila">principal</span>}
          {!props.readOnly && <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
            {!isFolder && props.compilable.includes(node.path) && !isMain && (
              <button title="Compilar este archivo" onClick={() => props.onSetMain(node.path)}>
                ★
              </button>
            )}
            <button title="Renombrar" onClick={() => props.onRename(node.path, node.type)}>
              ✎
            </button>
            <button title="Eliminar" onClick={() => props.onDelete(node.path, node.type)}>
              ✕
            </button>
          </span>}
        </div>
        {isFolder && isOpen && node.children.length > 0 && <ul>{node.children.map((c) => renderNode(c, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <div className="file-tree">
      <div className="panel-header">
        <span>Archivos</span>
        <div className="panel-header-actions" hidden={props.readOnly}>
          <button title="Nuevo archivo" onClick={() => props.onNewFile(activeFolder)}>
            ＋ Archivo
          </button>
          <button title="Nueva carpeta" onClick={() => props.onNewFolder(activeFolder)}>
            ＋ Carpeta
          </button>
          <button title="Subir archivos (imágenes, .bib, .tex…)" onClick={() => uploadRef.current?.click()}>
            ⇪ Subir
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
        <p className="tree-hint">
          {activeFolder ? (
            <>
              Destino: <code>{activeFolder}/</code>
            </>
          ) : (
            'Destino: raíz del proyecto'
          )}
          <br />
          Arrastra archivos aquí para subirlos o muévelos entre carpetas.
        </p>
      </div>
    </div>
  );
}
