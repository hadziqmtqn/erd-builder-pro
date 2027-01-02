import {
  Braces, Calendar, Clock, File, Fingerprint, Hash, KeyRound, Link, List, ToggleLeft, Type, type LucideIcon,
} from 'lucide-react';
import type { Column } from '@/types';

const ICONS: [RegExp, LucideIcon][] = [
  [/^enum$/i, List],
  [/^jsonb?$/i, Braces],
  [/^((tiny|small|medium|big)?int(eger)?|(small|big)?serial|decimal|numeric|float|double|real|money)$/i, Hash],
  [/^(date|datetime|timestamp(tz)?|year)$/i, Calendar],
  [/^(time(tz)?|interval)$/i, Clock],
  [/^bool(ean)?$/i, ToggleLeft],
  [/^u[ul]id$/i, Fingerprint],
  [/^((tiny|medium|long)?blob|(var)?binary|bytea)$/i, File],
];

/** The icon in front of a column: its role as a key comes before its type. */
export function columnIcon({ type, is_pk, _is_fk }: Pick<Column, 'type' | 'is_pk' | '_is_fk'>): LucideIcon {
  if (is_pk) return KeyRound;
  if (_is_fk) return Link;
  return ICONS.find(([pattern]) => pattern.test(type.split('(')[0].trim()))?.[1] ?? Type;
}
