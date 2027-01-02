import type { ColumnDef } from '@/hooks/useColumnVisibility';

export type FileColumnId = 'name' | 'type' | 'creator' | 'updated' | 'status' | 'created' | 'expires' | 'actions';
/** `share` is the width of a column compared with the others. */
export type FileColumn = ColumnDef & { id: FileColumnId; share: number };

const column = (id: FileColumnId, label: string, share: number, state: 'always' | 'shown' | 'hidden'): FileColumn =>
  ({ id, label, share, width: '', hideable: state !== 'always', defaultVisible: state !== 'hidden' });

const NAME = column('name', 'Name', 48, 'always');
const TYPE = column('type', 'Type', 19, 'shown');
const UPDATED = column('updated', 'Updated', 20, 'shown');
const REST = [column('created', 'Created', 20, 'hidden'), column('expires', 'Expires', 18, 'hidden'), column('actions', 'Actions', 9, 'always')];

const PERSONAL: FileColumn[] = [NAME, TYPE, UPDATED, ...REST];
/** Who made a file, and whether others can open it, only matters where there are others. */
const TEAM: FileColumn[] = [NAME, TYPE, column('creator', 'Made by', 20, 'shown'), UPDATED, column('status', 'Status', 14, 'hidden'), ...REST];

export const fileColumns = (isTeam: boolean): FileColumn[] => isTeam ? TEAM : PERSONAL;
