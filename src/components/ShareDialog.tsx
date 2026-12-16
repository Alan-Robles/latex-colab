import { useCallback, useEffect, useState } from 'react';
import {
  createInvite,
  inviteLink,
  listInvites,
  listMembers,
  removeMember,
  revokeInvite,
  ROLE_LABEL,
  setMemberRole,
  type Invite,
  type Member,
  type Role,
} from '../lib/api';
import { useDialog } from './Dialog';

interface Props {
  projectId: string;
  projectName: string;
  userId: string;
  role: Role;
  onClose: () => void;
  onLeft: () => void;
}

const fmtDate = (t: string) => new Date(t).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });

export function ShareDialog({ projectId, projectName, userId, role, onClose, onLeft }: Props) {
  const dialog = useDialog();
  const isOwner = role === 'owner';
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [newRole, setNewRole] = useState<'editor' | 'viewer'>('editor');
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setMembers(await listMembers(projectId));
      if (isOwner) setInvites(await listInvites(projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [projectId, isOwner]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copy = async (token: string) => {
    const link = inviteLink(token);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(token);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      await dialog.prompt({ title: 'Enlace de invitación', label: 'Cópialo y compártelo con tu equipo', initial: link, confirm: 'Listo' });
    }
  };

  const onInvite = () =>
    run(async () => {
      const token = await createInvite(projectId, userId, newRole);
      await copy(token);
    });

  const onRemove = async (m: Member) => {
    const self = m.user_id === userId;
    const ok = await dialog.confirm({
      title: self ? 'Salir del proyecto' : 'Quitar del proyecto',
      message: self ? `¿Salir de "${projectName}"?` : `¿Quitar a ${m.name} de "${projectName}"?`,
      confirm: self ? 'Salir' : 'Quitar',
      danger: true,
    });
    if (!ok) return;
    await run(() => removeMember(projectId, m.user_id));
    if (self) onLeft();
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal share-modal" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h3>Compartir «{projectName}»</h3>

        {isOwner && (
          <section className="share-section">
            <h4>Invitar con un enlace</h4>
            <div className="join-row">
              <select value={newRole} onChange={(e) => setNewRole(e.target.value as 'editor' | 'viewer')}>
                <option value="editor">Puede editar</option>
                <option value="viewer">Solo puede ver</option>
              </select>
              <button className="btn btn-primary" onClick={() => void onInvite()}>
                Crear y copiar enlace
              </button>
            </div>
            <p className="hint">Quien abra el enlace e inicie sesión entra al proyecto. Caduca en 7 días.</p>
            {invites.length > 0 && (
              <ul className="share-list">
                {invites.map((i) => (
                  <li key={i.token}>
                    <span>
                      Enlace · {ROLE_LABEL[i.role]} · caduca {fmtDate(i.expires_at)}
                    </span>
                    <button className="btn ghost" onClick={() => void copy(i.token)}>
                      {copied === i.token ? '✓ Copiado' : 'Copiar'}
                    </button>
                    <button className="btn ghost danger-text" onClick={() => void run(() => revokeInvite(i.token))}>
                      Revocar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="share-section">
          <h4>Miembros{members ? ` (${members.length})` : ''}</h4>
          <ul className="share-list">
            {members?.map((m) => (
              <li key={m.user_id}>
                <span className="member-name">
                  {m.name}
                  {m.user_id === userId && <span className="muted"> (tú)</span>}
                </span>
                {isOwner && m.role !== 'owner' ? (
                  <select value={m.role} onChange={(e) => void run(() => setMemberRole(projectId, m.user_id, e.target.value as Role))}>
                    <option value="editor">Editor</option>
                    <option value="viewer">Lector</option>
                  </select>
                ) : (
                  <span className={`role-badge role-${m.role}`}>{ROLE_LABEL[m.role]}</span>
                )}
                {((isOwner && m.user_id !== userId) || (!isOwner && m.user_id === userId)) && (
                  <button className="btn ghost danger-text" onClick={() => void onRemove(m)}>
                    {m.user_id === userId ? 'Salir' : 'Quitar'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        {error && <p className="error-text">{error}</p>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
