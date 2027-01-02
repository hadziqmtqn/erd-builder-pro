import { useState, type ReactElement, type ReactNode } from 'react';
import { CodeXml, Download, Ellipsis, FileInput, FolderGit2, LoaderCircle, Maximize, Plus, Redo2, RefreshCw, Spline, Table2, Undo2, WandSparkles, type LucideIcon } from 'lucide-react';
import { BottomSheet, BottomSheetItem } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Capsule, CapsuleButton, CapsuleLine } from '@/components/ui/capsule';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useIsTouch } from '@/hooks/useIsTouch';
import { useRightPanelInset } from '@/hooks/useRightPanelInset';
import { isInstalledApp } from '@/lib/api';
import { ERDZoomBar, type ERDZoom } from './ERDZoomBar';

interface ERDToolbarProps {
  isReadOnly: boolean;
  isProductionDb: boolean;
  isPhone: boolean;
  tableCount: number;
  onOpenTables: () => void;
  addEntity: () => void;
  isLinking: boolean;
  /** Starts Link tables, or stops it. */
  onLinkTables: () => void;
  onImportSQL?: () => void;
  onAutoLayout?: () => void;
  isTextOpen: boolean;
  onOpenDBML: () => void;
  onOpenRepository: () => void;
  handleSync: () => void;
  isSyncing: boolean;
  handleExportImage: () => void;
  undo?: () => void;
  redo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  zoom: ERDZoom;
}

export interface Tool { label: string; icon: LucideIcon; onClick?: () => void; disabled?: boolean; isOn?: boolean }

const Tip = ({ label, children }: { label: string; children: ReactElement<{ disabled?: boolean }> }) => (
  <Tooltip>
    <TooltipTrigger render={children.props.disabled ? <span className="inline-flex">{children}</span> : children} />
    <TooltipContent side="top" sideOffset={8}>{label}</TooltipContent>
  </Tooltip>
);
export const ToolButton = ({ label, icon: Icon, onClick, disabled, isOn }: Tool) => (
  <Tip label={label}>
    <CapsuleButton size="bar-icon" aria-label={label} aria-pressed={isOn} disabled={disabled} onClick={onClick}><Icon /></CapsuleButton>
  </Tip>
);

/** The place of the tools at the bottom of a canvas. `data-bottom-bar` keeps messages above it. */
export function CanvasTools({ children }: { children: ReactNode }) {
  const { ref, inset } = useRightPanelInset();
  return (
    <div ref={ref} className="pointer-events-none absolute bottom-3 left-0 z-10 @container/tools" style={{ right: inset }}>
      <div data-bottom-bar className="mx-auto flex w-fit max-w-full justify-center gap-2 px-3">{children}</div>
    </div>
  );
}

/** Undo and Redo, with their keys on a computer. */
export function historyTools(isPhone: boolean, { undo, redo, canUndo, canRedo }: { undo?: () => void; redo?: () => void; canUndo?: boolean; canRedo?: boolean }): [Tool, Tool] {
  const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
  return [
    { label: isPhone ? 'Undo' : `Undo (${isMac ? '⌘Z' : 'Ctrl+Z'})`, icon: Undo2, onClick: undo, disabled: !canUndo },
    { label: isPhone ? 'Redo' : `Redo (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})`, icon: Redo2, onClick: redo, disabled: !canRedo },
  ];
}

/** The tools of an ERD, at the bottom of its canvas. */
export function ERDToolbar({ isReadOnly, isProductionDb, isPhone, tableCount, onOpenTables, addEntity, isLinking, onLinkTables, onImportSQL, onAutoLayout, isTextOpen,
  onOpenDBML, onOpenRepository, handleSync, isSyncing, handleExportImage, undo, redo, canUndo, canRedo, zoom }: ERDToolbarProps) {
  const isTouch = useIsTouch();
  const [undoTool, redoTool] = historyTools(isPhone, { undo, redo, canUndo, canRedo });
  const tools: Tool[] = isReadOnly ? [] : [
    { label: 'Import SQL', icon: FileInput, onClick: onImportSQL },
    { label: 'Edit as text (DBML)', icon: CodeXml, onClick: onOpenDBML, isOn: isTextOpen },
    ...(isInstalledApp() ? [{ label: 'Repository', icon: FolderGit2, onClick: onOpenRepository }] : []),
  ];
  const databaseTools: Tool[] = isProductionDb ? [
    { label: isSyncing ? 'Syncing' : 'Sync', icon: isSyncing ? LoaderCircle : RefreshCw, onClick: handleSync, disabled: isSyncing },
    { label: 'Export SVG', icon: Download, onClick: handleExportImage },
  ] : [];
  const layoutTool: Tool[] = onAutoLayout && (!isReadOnly || isProductionDb) ? [{ label: 'Auto Layout', icon: WandSparkles, onClick: onAutoLayout }] : [];

  const bar = (children: ReactNode) => <CanvasTools>{children}</CanvasTools>;
  const addTable = (
    <Button type="button" onClick={addEntity} className="h-8.5 rounded-full px-3.5 pointer-coarse:h-11 @max-[21rem]/tools:px-2.5">
      <Plus /><span className="@max-[21rem]/tools:sr-only">Add table</span>
    </Button>
  );

  const linkButton = (
    <CapsuleButton aria-label="Link tables" aria-pressed={isLinking} disabled={tableCount === 0} onClick={onLinkTables} data-link-tables
      className={isPhone ? 'px-2.5' : '@max-[40rem]/tools:size-8.5 @max-[40rem]/tools:px-0 pointer-coarse:@max-[40rem]/tools:size-11'}>
      <Spline /><span className={isPhone ? '@max-[23.5rem]/tools:hidden' : '@max-[40rem]/tools:hidden'}>Link tables</span>
    </CapsuleButton>
  );
  // After a tap the tooltip would stay over the tables that are tapped next.
  const linkTables = isTouch ? linkButton : <Tip label="Link tables">{linkButton}</Tip>;

  if (isPhone) {
    const tablesTool: Tool = { label: 'Tables and relationships', icon: Table2, onClick: onOpenTables };
    const more = isReadOnly ? [...databaseTools, ...layoutTool] : [tablesTool, redoTool, ...tools, ...layoutTool];
    return bar(
      <Capsule role="toolbar" aria-label="ERD tools" className="gap-0.5">
        {isReadOnly
          ? <CapsuleButton onClick={onOpenTables}><Table2 />Tables <span className="text-muted-foreground tabular-nums">{tableCount}</span></CapsuleButton>
          : <>{addTable}{linkTables}<ToolButton {...undoTool} /></>}
        <ToolButton label="Fit View" icon={Maximize} onClick={zoom.fitView} />
        {more.length > 0 && <MoreTools tools={more} />}
      </Capsule>,
    );
  }
  return bar(<>
    {!isReadOnly && <Capsule role="toolbar" aria-label="ERD tools">
      {addTable}{linkTables}
      <CapsuleLine />
      {[...tools, ...layoutTool].map(tool => <ToolButton key={tool.label} {...tool} />)}
      <CapsuleLine />
      <ToolButton {...undoTool} /><ToolButton {...redoTool} />
    </Capsule>}
    {isProductionDb && <Capsule role="toolbar" aria-label="Database">
      <Tip label="Read the tables from the database again">
        <CapsuleButton onClick={handleSync} disabled={isSyncing}>{isSyncing ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}{isSyncing ? 'Syncing' : 'Sync'}</CapsuleButton>
      </Tip>
      {[...layoutTool, databaseTools[1]].map(tool => <ToolButton key={tool.label} {...tool} />)}
    </Capsule>}
    <ERDZoomBar zoom={zoom} />
  </>);
}

/** What has no place in the toolbar of a phone. */
export function MoreTools({ tools }: { tools: Tool[] }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <CapsuleButton size="bar-icon" aria-label="More tools" aria-haspopup="dialog" aria-expanded={isOpen} onClick={() => setIsOpen(true)}><Ellipsis /></CapsuleButton>
      <BottomSheet open={isOpen} onOpenChange={setIsOpen} title="More tools">
        {tools.map(({ label, icon, disabled, onClick }) => (
          <BottomSheetItem key={label} icon={icon} disabled={disabled} onClick={() => { setIsOpen(false); onClick?.(); }}>{label}</BottomSheetItem>
        ))}
      </BottomSheet>
    </>
  );
}
