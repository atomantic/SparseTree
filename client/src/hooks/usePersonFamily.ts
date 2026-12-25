import { useCallback, useEffect, useRef, useState } from 'react';
import type { PersonFamily } from '@fsf/shared';
import { api } from '../services/api';

interface FamilyLoadScope {
  dbId: string;
  personId: string;
  controller: AbortController;
  pending: Promise<void>;
}

export function usePersonFamily(dbId: string, personId: string) {
  const [family, setFamily] = useState<PersonFamily | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scope = useRef<FamilyLoadScope | null>(null);

  const reload = useCallback(async () => {
    const active = scope.current;
    if (!active || active.dbId !== dbId || active.personId !== personId) return;

    const { signal } = active.controller;
    const load = async () => {
      if (signal.aborted) return;
      try {
        const data = await api.getPersonFamily(dbId, personId, signal);
        if (!signal.aborted) {
          setFamily(data);
          setError(null);
        }
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    };
    // A refresh after a mutation must start after any earlier read finishes.
    active.pending = active.pending.then(load, load);
    await active.pending;
  }, [dbId, personId]);

  useEffect(() => {
    const active: FamilyLoadScope = {
      dbId, personId, controller: new AbortController(), pending: Promise.resolve(),
    };
    scope.current = active;
    setFamily(null);
    setError(null);
    // Strict Mode tears down the first effect setup before the microtask runs.
    queueMicrotask(() => {
      if (scope.current !== active) return;
      void reload().catch(error => {
        if (scope.current === active) {
          setError(error instanceof Error ? error.message : 'Failed to load family');
        }
      });
    });

    return () => {
      scope.current = null;
      active.controller.abort();
    };
  }, [dbId, personId, reload]);

  return { family, error, reload };
}
