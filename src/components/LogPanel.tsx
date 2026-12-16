import { useState } from 'react';
import type { LogIssue } from '../lib/logParser';

interface Props {
  issues: LogIssue[];
  rawLog: string;
  onJump: (issue: LogIssue) => void;
  onClose: () => void;
}

export function LogPanel({ issues, rawLog, onJump, onClose }: Props) {
  const [tab, setTab] = useState<'issues' | 'raw'>('issues');
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.length - errors;

  return (
    <div className="log-panel">
      <div className="panel-header">
        <div className="tabs">
          <button className={tab === 'issues' ? 'active' : ''} onClick={() => setTab('issues')}>
            Problemas <span className="count err">{errors}</span> <span className="count warn">{warnings}</span>
          </button>
          <button className={tab === 'raw' ? 'active' : ''} onClick={() => setTab('raw')}>
            Log completo
          </button>
        </div>
        <div className="panel-header-actions">
          <button onClick={onClose} title="Cerrar">
            ✕
          </button>
        </div>
      </div>
      <div className="log-body">
        {tab === 'raw' ? (
          <pre className="raw-log">{rawLog || 'Sin log todavía.'}</pre>
        ) : issues.length === 0 ? (
          <div className="empty">Sin errores ni advertencias.</div>
        ) : (
          <ul className="issues">
            {issues.map((i, k) => (
              <li key={k} className={i.level} onClick={() => onJump(i)}>
                <span className="issue-tag">{i.level === 'error' ? 'Error' : 'Aviso'}</span>
                <span className="issue-msg">
                  {i.file && (
                    <span className="issue-loc">
                      {i.file}
                      {i.line ? `:${i.line}` : ''}
                    </span>
                  )}
                  {i.message}
                  {i.hint && <span className="issue-hint">💡 {i.hint}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
