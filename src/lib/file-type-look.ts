import { Database, DatabaseZap, FileText, Network, PenTool, type LucideIcon } from 'lucide-react';

export interface FileTypeLook {
  icon: LucideIcon;
  /** Color of the icon on its own. */
  color: string;
  /** Color of the icon on a tile, with the same color as a light tint behind it. */
  tile: string;
}

const NOTE: FileTypeLook = { icon: FileText, color: 'text-feature-notes', tile: 'bg-feature-notes/13 text-feature-notes' };
const ERD: FileTypeLook = { icon: Database, color: 'text-feature-erd', tile: 'bg-feature-erd/13 text-feature-erd' };
const FLOWCHART: FileTypeLook = { icon: Network, color: 'text-feature-flowchart', tile: 'bg-feature-flowchart/13 text-feature-flowchart' };
const DRAWING: FileTypeLook = { icon: PenTool, color: 'text-feature-drawing', tile: 'bg-feature-drawing/13 text-feature-drawing' };
const DB_CLIENT: FileTypeLook = { icon: DatabaseZap, color: 'text-feature-db-client', tile: 'bg-feature-db-client/13 text-feature-db-client' };

/**
 * The icon and the color of each file type: the only map, so that a type looks the same on every screen.
 * It knows every name the app and the API use for a type.
 */
export const FILE_TYPE_LOOK = {
  note: NOTE, notes: NOTE,
  erd: ERD, diagram: ERD, diagrams: ERD,
  flowchart: FLOWCHART, flowcharts: FLOWCHART,
  drawing: DRAWING, drawings: DRAWING,
  'db-client': DB_CLIENT,
} satisfies Record<string, FileTypeLook>;

export type FileTypeName = keyof typeof FILE_TYPE_LOOK;

export const isFileTypeName = (name: string): name is FileTypeName => Object.hasOwn(FILE_TYPE_LOOK, name);
