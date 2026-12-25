import { useCallback, useEffect, useRef, useState } from 'react';
import type { PersonFamily } from '@fsf/shared';
import { api } from '../services/api';

export function usePersonFamily(dbId: string, personId: string) {
  const [family, setFamily] = useState<PersonFamily | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scope = useRef<{ dbId: string; personId: string; request?: AbortController } | null>(null);

  const reload = useCallback(async () => {
    const active = scope.current;
    if (!active || active.dbId !== dbId || active.personId !== personId) return;

    active.request?.abort();
    const request = new AbortController();
    active.request = request;
    try {
      const data = await api.getPersonFamily(dbId, personId, request.signal);
      if (!request.signal.aborted) {
        setFamily(data);
        setError(null);
      }
    } catch (error) {
      if (!request.signal.aborted) throw error;
    }
  }, [dbId, personId]);

  useEffect(() => {
    const active: NonNullable<typeof scope.current> = { dbId, personId };
    scope.current = active;
    setFamily(null);
    setError(null);
    void reload().catch(error => {
      if (scope.current === active) {
        setError(error instanceof Error ? error.message : 'Failed to load family');
      }
    });

    return () => {
      scope.current = null;
      active.request?.abort();
    };
  }, [dbId, personId, reload]);

  return { family, error, reload };
}
