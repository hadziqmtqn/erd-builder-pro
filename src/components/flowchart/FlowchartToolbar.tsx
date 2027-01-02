import { Ellipsis, Eraser, Maximize, Move, Plus, Spline, WandSparkles, Workflow } from 'lucide-react';
import { CanvasTools, historyTools, MoreTools, ToolButton, type Tool } from '@/components/diagram/ERDToolbar';
import { ERDZoomBar, type ERDZoom } from '@/components/diagram/ERDZoomBar';
import { Button } from '@/components/ui/button';
import { Capsule, CapsuleButton, CapsuleLine } from '@/components/ui/capsule';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { FlowchartShape } from '../FlowchartNode';
import { SYMBOL_SHAPES } from './flowchartConstants';
import { FlowchartShapeIcon } from './FlowchartShapeIcon';

interface FlowchartToolbarProps {
  canEdit: boolean;
  isPhone: boolean;
  symbolCount: number;
  onOpenSymbols: () => void;
  isAdding: boolean;
  onAddingChange: (isAdding: boolean) => void;
  onAdd: (shape: FlowchartShape) => void;
  isConnecting: boolean;
  onConnect: () => void;
  onTidy: () => void;
  groups: string[];
  onMoveGroup: (title: string) => void;
  onClear: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  zoom: ERDZoom;
}

/** The tools of a flowchart, at the bottom of its canvas, in the same places as those of an ERD. */
export function FlowchartToolbar({ canEdit, isPhone, symbolCount, onOpenSymbols, isAdding, onAddingChange, onAdd, isConnecting, onConnect, onTidy,
  groups, onMoveGroup, onClear, undo, redo, canUndo, canRedo, zoom }: FlowchartToolbarProps) {
  const [undoTool, redoTool] = historyTools(isPhone, { undo, redo, canUndo, canRedo });
  const connectTool: Tool = { label: 'Connect', icon: Spline, onClick: onConnect, disabled: symbolCount < 2, isOn: isConnecting };
  const tidyTool: Tool = { label: 'Auto Layout', icon: WandSparkles, onClick: onTidy, disabled: symbolCount === 0 };
  const rareTools: Tool[] = [
    ...groups.map(title => ({ label: `Move group ${title}`, icon: Move, onClick: () => onMoveGroup(title) })),
    { label: 'Clear canvas', icon: Eraser, onClick: onClear, disabled: symbolCount === 0 },
  ];

  const addSymbol = (
    <DropdownMenu open={isAdding} onOpenChange={onAddingChange}>
      <DropdownMenuTrigger render={
        <Button type="button" className="h-8.5 rounded-full px-3.5 pointer-coarse:h-11 @max-[21rem]/tools:px-2.5"><Plus /><span className="@max-[21rem]/tools:sr-only">Add symbol</span></Button>
      } />
      {/* The text of the new symbol takes the focus, so the button must not take it back. */}
      <DropdownMenuContent side="top" align="center" sideOffset={10} finalFocus={false} className="grid w-72 grid-cols-2">
        {SYMBOL_SHAPES.map(({ shape, name }) => <DropdownMenuItem key={shape} onClick={() => onAdd(shape)}><FlowchartShapeIcon shape={shape} /><span className="truncate">{name}</span></DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (isPhone) {
    return (
      <CanvasTools>
        <Capsule role="toolbar" aria-label="Flowchart tools" className="gap-0.5">
          {canEdit
            ? <>{addSymbol}<ToolButton {...undoTool} /></>
            : <CapsuleButton onClick={onOpenSymbols}><Workflow />Symbols <span className="text-muted-foreground tabular-nums">{symbolCount}</span></CapsuleButton>}
          <ToolButton label="Fit View" icon={Maximize} onClick={zoom.fitView} />
          {canEdit && <MoreTools tools={[{ label: 'Symbols and connectors', icon: Workflow, onClick: onOpenSymbols }, connectTool, redoTool, tidyTool, ...rareTools]} />}
        </Capsule>
      </CanvasTools>
    );
  }
  return (
    <CanvasTools>
      {canEdit && (
        <Capsule role="toolbar" aria-label="Flowchart tools">
          {addSymbol}
          <CapsuleButton onClick={onConnect} disabled={connectTool.disabled} aria-pressed={isConnecting} title="Connect two symbols">
            <Spline /><span className="@max-[32rem]/tools:sr-only">Connect</span>
          </CapsuleButton>
          <ToolButton {...tidyTool} />
          <CapsuleLine />
          <ToolButton {...undoTool} /><ToolButton {...redoTool} />
          <DropdownMenu>
            <DropdownMenuTrigger render={<CapsuleButton size="bar-icon" aria-label="More tools" title="More tools"><Ellipsis /></CapsuleButton>} />
            <DropdownMenuContent side="top" align="end" sideOffset={10} className="w-60">
              {rareTools.slice(0, -1).map(({ label, icon: Icon, onClick }) => <DropdownMenuItem key={label} onClick={onClick}><Icon /><span className="truncate">{label}</span></DropdownMenuItem>)}
              {groups.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem variant="destructive" disabled={symbolCount === 0} onClick={onClear}><Eraser />Clear canvas</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Capsule>
      )}
      <ERDZoomBar zoom={zoom} />
    </CanvasTools>
  );
}

/** Opens the panel again after it was closed. */
export const FlowchartOpenPanel = ({ count, onOpen }: { count: number; onOpen: () => void }) => (
  <Capsule size="row" className="absolute top-3 left-3 z-10">
    <CapsuleButton size="row" onClick={onOpen} title="Show the symbols"><Workflow />Symbols <span className="text-muted-foreground tabular-nums">{count}</span></CapsuleButton>
  </Capsule>
);

/** What to do next while two symbols are being connected. */
export const ConnectBanner = ({ from, onCancel }: { from: string | null; onCancel: () => void }) => (
  <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-3">
    <Capsule size="row" className="max-w-full gap-2 pl-3.5 pointer-coarse:pl-3.5">
      <span role="status" className="min-w-0 truncate text-sm">{from === null ? 'Click the symbol to start from' : `Now click the symbol that comes after ${from}`}</span>
      <CapsuleButton size="row" onClick={onCancel}>Cancel</CapsuleButton>
    </Capsule>
  </div>
);
