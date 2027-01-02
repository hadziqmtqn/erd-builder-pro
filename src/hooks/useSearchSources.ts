import { useMemo } from 'react';
import { Folder, SunMoon, Table2, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { NEW_FILE_NAME, NEW_FILE_TYPES, type NewFileType } from '@/components/file-tabs/types';
import { useSettledERDCanvas } from '@/contexts/ERDCanvasContext';
import { openAppearance } from '@/lib/appearance';
import { findFilePane, requestFilePane, type PaneFile } from '@/lib/file-panes';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import type { FileTypeKey } from '@/lib/file-types';
import { shortFileTime } from '@/lib/file-time';
import { goToTable } from '@/lib/go-to-table';
import { fileKey, filePath } from '@/lib/listed-file';
import type { FoundFile, SearchAnswer } from '@/lib/search-answer';
import type { SearchFile, SearchItem, SearchSources } from '@/lib/search-groups';
import { INSTANCE_PAGES, settingsSections } from '@/lib/settings-pages';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { getSchemaCache } from './useDataViewerHelpers';
import { useSettingsAccess } from './useSettingsAccess';

/** The file that is in use, in split view the one that has the focus. */
export interface FileInUse { type: FileTypeKey; uid: string; name: string; projectId: string | null; /** Only for a DB Client: the saved database whose tables it shows. */ databaseId?: number }
interface NamedTable { id: string; name: string; columns: number }

const NEW: Record<NewFileType, { name: string; words: string }> = {
  erd: { name: 'New ERD', words: 'create diagram database' },
  notes: { name: 'New note', words: 'create document' },
  flowchart: { name: 'New flowchart', words: 'create' },
  drawings: { name: 'New drawing', words: 'create sketch' },
};
const count = (number: number, one: string) => `${number} ${one}${number === 1 ? '' : 's'}`;
/** Two files only fit beside each other from this width on, as in `FileWorkspace`. */
const canSplit = () => window.matchMedia('(min-width: 1024px)').matches;
const fileUrl = (file: FoundFile) => `${filePath(file)}${file.project ? `?pid=${encodeURIComponent(file.project.id)}` : ''}`;

/** Everything that Search can show, made from the answer of the server and from what this page already has. */
export function useSearchSources({ answer, isOpen, inUse, newIn, newTypes, onCreate }: {
  answer: SearchAnswer;
  isOpen: boolean;
  inUse: FileInUse | null;
  /** The name of the Project that a new file goes to. */
  newIn: string;
  /** Empty where nothing can be created now. */
  newTypes: readonly NewFileType[];
  onCreate: (type: NewFileType, name: string) => void;
}): SearchSources {
  const navigate = useNavigate();
  const { nodes } = useSettledERDCanvas();
  const { isERDItemLoading, setIsSettingsOpen, setSettingsTab } = useWorkspace();
  const access = useSettingsAccess();

  const files = useMemo(() => !isOpen ? [] : answer.files.map((file): SearchFile => {
    const { type, uid, name, project } = file;
    const isInUse = inUse?.type === type && inUse.uid === uid;
    const isShown = isInUse || Boolean(findFilePane(file));
    const pane: PaneFile | null = type !== 'db-client' && project ? { type, uid, title: name, projectId: project.id } : null;
    const fitsBeside = pane && !isShown && inUse && inUse.type !== 'db-client' && inUse.projectId === pane.projectId && canSplit();
    return {
      key: fileKey(file), type, name, icon: FILE_TYPE_LOOK[type].icon, iconColor: FILE_TYPE_LOOK[type].color, isOpen: isShown,
      detail: isShown ? 'Open now' : project?.name ?? 'Unassigned',
      time: isShown ? undefined : shortFileTime(file.updatedAt),
      open: isInUse ? undefined : () => { if (!isShown) navigate(fileUrl(file)); else if (pane) requestFilePane(pane); },
      openBeside: fitsBeside ? () => requestFilePane(pane) : undefined,
    };
  }), [answer.files, isOpen, inUse, navigate]);

  const tables = useMemo((): SearchItem[] => {
    if (!isOpen || !inUse) return [];
    let found: NamedTable[] = [];
    if (inUse.type === 'erd' && !isERDItemLoading) found = nodes.map(({ id, data }) => ({ id, name: data.name, columns: data.columns?.length ?? 0 }));
    if (inUse.databaseId) {
      found = (getSchemaCache(inUse.databaseId)?.schema ?? []).map((table: any) => ({ id: table.table_name, name: table.table_name, columns: table.columns?.length ?? 0 }));
    }
    const file = fileKey(inUse);
    return found.map(({ id, name, columns }) => ({
      key: `table:${id}`, name, icon: Table2, detail: count(columns, 'column'), open: () => goToTable({ file, table: id }),
    }));
  }, [isOpen, inUse, isERDItemLoading, nodes]);

  const projects = useMemo(() => answer.projects.map((project): SearchItem => ({
    key: `project:${project.uid}`, name: project.name, icon: Folder, detail: count(project.files, 'file'),
    open: () => navigate(`/projects/${encodeURIComponent(project.uid)}`),
  })), [answer.projects, navigate]);

  const settings = useMemo((): SearchItem[] => {
    const page = (name: string, icon: LucideIcon, words: string, open: () => void): SearchItem => ({ key: `settings:${name}`, name, icon, words, detail: 'Settings', open });
    // Cloud manages its members itself, and an installed app has one user.
    const hasInstancePages = access.isSuperAdmin && !access.isDesktopApp && !access.isGuest;
    return [
      // Not a page of Settings: a panel of its own in the top bar.
      page('Appearance', SunMoon, 'theme dark light color accent font effects', openAppearance),
      ...settingsSections(access).flatMap(({ pages }) => pages).map(({ id, label, icon, words }) =>
        page(label, icon, words, () => { setSettingsTab(id); setIsSettingsOpen(true); })),
      ...(hasInstancePages ? INSTANCE_PAGES.map(({ path, label, icon, words }) => page(label, icon, words, () => navigate(path))) : []),
    ];
  }, [access, navigate, setIsSettingsOpen, setSettingsTab]);

  const create = NEW_FILE_TYPES.filter(type => newTypes.includes(type)).map((type): SearchItem => ({
    key: `new:${type}`, ...NEW[type], icon: FILE_TYPE_LOOK[type].icon, iconColor: FILE_TYPE_LOOK[type].color, detail: `In ${newIn}`,
    open: () => onCreate(type, NEW_FILE_NAME[type]),
  }));

  return { files, tables, tablesTitle: `Tables in ${inUse?.name ?? 'this file'}`, projects, settings, create };
}
