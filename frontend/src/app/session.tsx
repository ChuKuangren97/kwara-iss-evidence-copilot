import {createContext, useContext} from 'react';
import type {Facility, Me} from '../services/api/types';

export interface SessionValue {
  me: Me;
  facilities: Facility[];
  facility: (id: string) => Facility | undefined;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession outside the signed-in app');
  return value;
}
