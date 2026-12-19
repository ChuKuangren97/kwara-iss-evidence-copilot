import {useCallback, useEffect, useState} from 'react';

export interface ApiState<T> {
  data: T | undefined;
  error: Error | undefined;
  isLoading: boolean;
  reload: () => void;
}

/** Runs `load` on mount and when `deps` change, cancelling the previous request. */
export function useApi<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]): ApiState<T> {
  const [state, setState] = useState<{data?: T; error?: Error; isLoading: boolean}>({isLoading: true});
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState(s => ({...s, isLoading: true, error: undefined}));
    load(controller.signal).then(
      data => { if (!controller.signal.aborted) setState({data, isLoading: false}); }, // a cancelled load that settles late must not overwrite
      error => { if (!controller.signal.aborted) setState({error, isLoading: false}); },
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  const reload = useCallback(() => setNonce(n => n + 1), []);
  return {data: state.data, error: state.error, isLoading: state.isLoading, reload};
}
