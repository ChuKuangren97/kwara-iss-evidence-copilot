import {Link} from 'react-router';
import {useSession} from '../../app/session';
import {STATUS} from '../../components/ui/labels';
import {PageHead} from '../../components/ui/PageHead';
import {Loaded} from '../../components/ui/PageState';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';

/** Reports are per investigation: this lists the cases in scope, each opening its existing report. */
export function ReportList() {
  const {facility} = useSession();
  const state = useApi(signal => api.investigations({}, signal), []);
  return (
    <>
      <PageHead eyebrow="Reports · synthetic data" title="One report per investigation."
        lede="Each report is assembled from the investigation's stored records: evidence, findings and their decisions, comparisons, actions, verification and closure." />
      <Loaded state={state} label="investigations">
        {list => (
          <section className="card">
            {list.length ? (
              <ul className="lc-dot-list">
                {[...list].sort((a, b) => b.opened_at.localeCompare(a.opened_at)).map(i => (
                  <li key={i.id}>
                    <Link to={`/investigations/${i.id}/report`}>{i.reference} report</Link>
                    {' '}· {facility(i.facility_id)?.name ?? 'Facility unavailable'} · {i.supervision_period} · {STATUS[i.status].label}
                  </li>
                ))}
              </ul>
            ) : <p className="empty"><b>No reports yet</b>A report is available once an investigation exists in your scope.</p>}
          </section>
        )}
      </Loaded>
    </>
  );
}
