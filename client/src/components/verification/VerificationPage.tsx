import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { PersonWithId, VerificationDecision, VerificationGeneration, VerificationItem } from '@fsf/shared';
import { verificationApi } from '../../services/verification-api';

const actions = [
  { label: 'Confirm', value: 'confirmed', key: '1' },
  { label: 'Reject', value: 'rejected', key: '2' },
  { label: 'Needs research', value: 'needs_research', key: '3' },
  { label: 'Skip', value: 'skip', key: '4' },
] as const;
const button = 'min-h-[44px] min-w-[44px] rounded-lg border border-app-border px-4 py-2 font-medium disabled:opacity-50';
const secondaryButton = `${button} hover:bg-app-hover`;
const personPath = (dbId: string, personId: string) =>
  `/person/${encodeURIComponent(dbId)}/${encodeURIComponent(personId)}`;

function PersonVitals({ dbId, person }: { dbId: string; person: PersonWithId }) {
  return (
    <section className="min-w-0 rounded-lg border border-app-border p-4">
      <h3 className="text-lg font-semibold">
        <Link className="inline-flex min-h-[44px] items-center break-words underline" to={personPath(dbId, person.id)}>
          {person.name}
        </Link>
      </h3>
      {person.birthName && person.birthName !== person.name && <p>Birth name {person.birthName}</p>}
      <dl className="mt-2 space-y-2 text-sm">
        {(['birth', 'death', 'burial'] as const).map(event => {
          const vital = person[event];
          if (event === 'death' && person.living) return <div key={event}><dt className="font-medium">Status</dt><dd>Living</dd></div>;
          if (event === 'burial' && !vital) return null;
          return (
            <div key={event}>
              <dt className="font-medium capitalize">{event}</dt>
              <dd className="break-words text-app-text-muted">
                {[vital?.date, vital?.place].filter(Boolean).join(' · ') || 'Unknown'}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

type QueueState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; item: VerificationItem | null; progress: VerificationGeneration[] | null };

function VerificationQueue({ dbId }: { dbId: string }) {
  const [queue, setQueue] = useState<QueueState>({ status: 'loading' });
  const [after, setAfter] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [progressOpen, setProgressOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);
  const subjectHeading = useRef<HTMLHeadingElement>(null);
  const item = queue.status === 'ready' ? queue.item : null;
  const cursor = item?.cursor;

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const load = progressOpen
      ? verificationApi.overview(dbId, after, signal)
      : verificationApi.next(dbId, after, signal).then(item => ({ item, progress: null }));
    load.then(({ item, progress }) => { if (!signal.aborted) setQueue({ status: 'ready', item, progress }); })
      .catch(error => { if (!signal.aborted) setQueue({ status: 'error', message: error.message }); });
    return () => controller.abort();
  }, [dbId, after, attempt, progressOpen]);

  useEffect(() => {
    if (cursor) {
      setNote('');
      setSaveError('');
      subjectHeading.current?.focus();
    }
  }, [cursor]);

  const reload = () => {
    setQueue({ status: 'loading' });
    setAttempt(count => count + 1);
  };

  const act = useCallback(async (decision: VerificationDecision | 'skip') => {
    if (!item || submitting.current) return;
    submitting.current = true;
    setSaveError('');
    setNotice('');
    setSaving(true);
    try {
      if (decision === 'skip') setAfter(item.cursor);
      else await verificationApi.decide(dbId, { ...item.subject, decision, note: note.trim() || undefined });
      setNote('');
      setQueue({ status: 'loading' });
      setAttempt(count => count + 1);
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 404) {
        setNotice('This subject is no longer available. Your decision was not saved.');
        setNote('');
        setQueue({ status: 'loading' });
        setAttempt(count => count + 1);
      } else {
        setSaveError(error instanceof Error ? error.message : 'Could not save the decision.');
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }, [dbId, item, note]);

  const onDecisionKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const action = actions.find(candidate => candidate.key === event.key);
    if (action) {
      event.preventDefault();
      void act(action.value);
    }
  };

  const progress = queue.status === 'ready' ? queue.progress : null;
  const mayHaveSkipped = Boolean(after) && (!progress || progress.some(({ decided, total }) => decided < total));

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 text-app-text sm:p-6">
      <h1 className="text-2xl font-bold">Verification Queue</h1>
      {notice && <p role="status">{notice}</p>}
      {queue.status === 'loading' && <p role="status">Loading verification queue…</p>}
      {queue.status === 'error' && (
        <div className="space-y-3">
          <p role="alert">{queue.message}</p>
          <button className={secondaryButton} onClick={reload}>Retry</button>
        </div>
      )}
      {queue.status !== 'error' && (
        <details className="rounded-lg border border-app-border px-4" open={progressOpen} onToggle={event => setProgressOpen(event.currentTarget.open)}>
          <summary className="min-h-[44px] cursor-pointer py-3 font-medium">Progress by generation</summary>
          {progressOpen && (progress ? (
            <ul className="space-y-1 pb-4 text-sm">
              {progress.map(({ generation, decided, total }) => (
                <li key={generation}>Generation {generation} · {decided} of {total} decided</li>
              ))}
            </ul>
          ) : <p className="pb-4 text-sm" role="status">Loading progress…</p>)}
        </details>
      )}
      {queue.status === 'ready' && !item && (
        <div className="space-y-3">
          <p role="status">{mayHaveSkipped ? 'You reached the end of this pass.' : 'No subjects are awaiting verification.'}</p>
          {mayHaveSkipped && <button className={secondaryButton} onClick={() => { setAfter(undefined); reload(); }}>Return to skipped subjects</button>}
        </div>
      )}
      {item && (
        <article className="space-y-4">
          <h2 ref={subjectHeading} tabIndex={-1} className="text-xl font-semibold">
            {item.parent ? 'Review parent link' : 'Review person'}
            <span className="ml-2 text-sm font-normal text-app-text-muted">Generation {item.generation}</span>
          </h2>
          {item.parent && <p>{item.parent.name} is a parent of {item.person.name}.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <PersonVitals dbId={dbId} person={item.person} />
            {item.parent && <PersonVitals dbId={dbId} person={item.parent} />}
          </div>
          <section className="space-y-2">
            <h3 className="font-semibold">Open audit issues</h3>
            {item.issues.length ? (
              <ul className="space-y-2 text-sm">
                {item.issues.map(issue => (
                  <li key={issue.issueId}>
                    <span className="font-medium capitalize">{issue.severity}</span>
                    {' · '}{issue.personId === item.person.id ? item.person.name : item.parent?.name}{' · '}{issue.description}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-app-text-muted">No open audit issues for this subject.</p>}
          </section>
          {!!item.relatives.length && (
            <details>
              <summary className="min-h-[44px] cursor-pointer py-3 font-semibold">Relatives of {item.person.name}</summary>
              <ul className="flex flex-wrap gap-x-4 text-sm">
                {item.relatives.map(relative => (
                  <li key={`${relative.relationship}-${relative.id}`}>
                    <Link className="inline-flex min-h-[44px] items-center gap-1" to={personPath(dbId, relative.id)}>
                      <span className="capitalize text-app-text-muted">{relative.relationship}</span>
                      <span className="underline">{relative.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <label className="block space-y-2">
            <span className="font-medium">Note (optional)</span>
            <textarea
              className="block min-h-[88px] w-full rounded-lg border border-app-border bg-app-card p-3"
              value={note}
              maxLength={4000}
              disabled={saving}
              onChange={event => setNote(event.target.value)}
            />
          </label>
          {saveError && <p role="alert">{saveError}</p>}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Verification decisions" onKeyDown={onDecisionKeyDown}>
            {actions.map(action => (
              <button
                key={action.value}
                className={action.value === 'confirmed' ? `${button} bg-app-accent text-white hover:bg-app-accent-hover` : secondaryButton}
                disabled={saving}
                aria-keyshortcuts={action.key}
                onClick={() => void act(action.value)}
              >
                {action.label} <kbd className={`ml-1 text-xs ${action.value === 'confirmed' ? '' : 'text-app-text-muted'}`}>{action.key}</kbd>
              </button>
            ))}
          </div>
          <p className="text-sm text-app-text-muted">With a decision button focused, use keys 1–4. Skipped subjects return when you reopen the queue.</p>
        </article>
      )}
    </div>
  );
}

export function VerificationPage() {
  const { dbId = '' } = useParams();
  return <VerificationQueue key={dbId} dbId={dbId} />;
}
