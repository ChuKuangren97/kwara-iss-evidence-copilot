import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Spinner} from '@astryxdesign/core/Spinner';
import {VStack} from '@astryxdesign/core/VStack';
import type {ReactNode} from 'react';
import type {ApiState} from '../../hooks/useApi';

/** Loading, error and empty states for one request; renders children with the data once it arrives. */
export function Loaded<T>({state, label, isEmpty, empty, children}: {
  state: ApiState<T>;
  label: string;
  isEmpty?: (data: T) => boolean;
  empty?: {title: string; description?: string; actions?: ReactNode};
  children: (data: T) => ReactNode;
}) {
  if (state.error) {
    return (
      <Banner status="error" title={`Could not load ${label}`} description={state.error.message}
        endContent={<Button label="Try again" size="sm" onClick={state.reload} />} />
    );
  }
  if (state.isLoading && state.data === undefined) {
    return (
      <VStack align="center" padding={6}>
        <Spinner label={`Loading ${label}…`} aria-label={`Loading ${label}`} />
      </VStack>
    );
  }
  const data = state.data as T;
  if (empty && isEmpty?.(data)) return <EmptyState title={empty.title} description={empty.description} actions={empty.actions} isCompact />;
  return <>{children(data)}</>;
}
