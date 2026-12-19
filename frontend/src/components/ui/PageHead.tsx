import type {ReactNode} from 'react';

/** The reference's page head: mono eyebrow, display title, lede, actions. */
export function PageHead({eyebrow, title, lede, actions, aside}: {eyebrow: string; title: string; lede?: ReactNode; actions?: ReactNode; aside?: ReactNode}) {
  return (
    <header className="page-head">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="display">{title}</h1>
        {lede && <p className="lede">{lede}</p>}
        {actions && <div className="page-head-actions">{actions}</div>}
      </div>
      {aside}
    </header>
  );
}

export function CardHead({title, sub, aside}: {title: string; sub?: ReactNode; aside?: ReactNode}) {
  return (
    <div className="card-head">
      <div><h2 className="card-title">{title}</h2>{sub && <p className="card-sub">{sub}</p>}</div>
      {aside}
    </div>
  );
}
