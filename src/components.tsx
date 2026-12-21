import type { ReactNode } from 'react';
import type { DiffOp } from './lib/cer';

export function Card({ title, children, actions, className = '' }: { title?: ReactNode; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-h">
          {title && <h2>{title}</h2>}
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: 'ok' | 'bad' | 'warn' | 'neutral' | 'info'; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function DiffView({ ops }: { ops: DiffOp[] }) {
  return (
    <div className="diff">
      {ops.map((o, i) =>
        o.op === 'eq' ? (
          <span key={i}>{o.ref}</span>
        ) : o.op === 'del' ? (
          <del key={i} title="漏转">{o.ref}</del>
        ) : o.op === 'ins' ? (
          <ins key={i} title="多出">{o.hyp}</ins>
        ) : (
          <span key={i} className="sub" title={`原稿「${o.ref}」→ 转写「${o.hyp}」`}>
            <del>{o.ref}</del>
            <ins>{o.hyp}</ins>
          </span>
        ),
      )}
    </div>
  );
}

export function ms(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`;
}
