import { createContext, Fragment, memo, useContext, useMemo } from 'react';
import { Handle, Position, NodeResizer } from '@xyflow/react';
import { MessageSquare, Trash2 } from 'lucide-react';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { CommentMarker, OPEN_COMMENT_EVENT } from '@/components/diagram/ERDComments';
import { symbolInk } from './flowchart/flowchartConstants';
import { FlowchartShapeBody } from './flowchart/FlowchartShapeBody';

export type FlowchartShape = 'rectangle' | 'oval' | 'diamond' | 'parallelogram' | 'database' | 'document' | 'cloud' | 'circle';

export interface FlowchartNodeData extends Record<string, unknown> {
  label: string;
  shape: FlowchartShape;
  color: string;
  section?: string;
  groupId?: string;
  _commentsEnabled?: boolean;
  /** View-only file: no resize handles (DATA-004). */
  _readOnly?: boolean;
  /** The panel shows this symbol. */
  _isOpen?: boolean;
}

/** Actions the canvas offers from a symbol's context menu; absent on view-only canvases. */
export const FlowchartNodeActions = createContext<{ requestDelete?: (id: string) => void }>({});

const SIDES = [['top', Position.Top], ['bottom', Position.Bottom], ['right', Position.Right], ['left', Position.Left]] as const;
/** The dots to draw a connector from, see `src/index.css`. */
const HANDLE = 'flowchart-handle';

const FlowchartNode = ({ data, id, selected, isConnectable }: { data: FlowchartNodeData, id: string, selected?: boolean, isConnectable?: boolean }) => {
  const { requestDelete } = useContext(FlowchartNodeActions);
  const ink = symbolInk(data.color);

  // Different padding/width based on shape to ensure text doesn't overflow
  const containerClasses = useMemo(() => {
    switch (data.shape) {
      case 'diamond':
        return 'min-w-[130px] min-h-[130px] p-8';
      case 'circle':
        return 'min-w-[110px] min-h-[110px] p-4';
      case 'cloud':
        return 'min-w-[160px] max-w-[240px] min-h-[90px] px-10 py-6';
      case 'database':
        return 'min-w-[140px] max-w-[220px] min-h-[100px] px-6 pt-10 pb-6';
      case 'parallelogram':
        return 'min-w-[160px] max-w-[240px] min-h-[80px] px-12 py-4';
      case 'oval':
        return 'min-w-[140px] max-w-[240px] min-h-[80px] px-10 py-4';
      case 'document':
        return 'min-w-[140px] max-w-[220px] min-h-[90px] px-8 pt-4 pb-10';
      case 'rectangle':
      default:
        return 'min-w-[140px] max-w-[240px] min-h-[80px] px-8 py-4';
    }
  }, [data.shape]);

  const minDimensions = useMemo(() => {
    switch (data.shape) {
      case 'diamond': return { width: 100, height: 100 };
      case 'circle': return { width: 80, height: 80 };
      default: return { width: 100, height: 60 };
    }
  }, [data.shape]);

  const content = (
    <div 
      className={`relative group flex h-full w-full items-center justify-center cursor-pointer ${containerClasses}`}
      style={{ aspectRatio: data.shape === 'circle' ? '1 / 1' : 'auto' }}
    >
      {/* Always a boolean: React Flow shows the frame when it gets `undefined`, as in the export preview. */}
      <NodeResizer 
        isVisible={Boolean(!data._readOnly && (selected || data._isOpen))}
        keepAspectRatio={data.shape === 'circle'}
        minWidth={minDimensions.width}
        minHeight={minDimensions.height}
        handleStyle={{ 
          width: 8, 
          height: 8, 
          borderRadius: 0, 
          backgroundColor: 'var(--flowchart-node-handle)',
          border: `1.5px solid ${ink}`,
          zIndex: 50
        }}
        lineStyle={{ border: `1px dashed ${ink}` }}
      />
      
      <FlowchartShapeBody shape={data.shape} color={data.color} />

      {/* Above the resize handles (z-50) that share this corner, or they take the click and open its editor. */}
      {data._commentsEnabled && <div className="absolute -right-2 -top-2 z-60">
        <CommentMarker anchor={{ type: 'shape', id }} />
      </div>}

      {/* Every side can start a connector and receive one. */}
      {SIDES.map(([side, position]) => (
        <Fragment key={side}>
          <Handle id={side} type="target" position={position} isConnectable={isConnectable} className={HANDLE} />
          <Handle id={side} type="source" position={position} isConnectable={isConnectable} className={HANDLE} />
        </Fragment>
      ))}

      {/* Label Container: breaks long text and restricts it from touching edges */}
      <div className="relative z-10 text-center text-sm font-semibold text-foreground wrap-break-word whitespace-pre-wrap max-w-full flex-1">
        {data.label}
      </div>

      {/* Section/Group title badge for Start nodes */}
      {data.section && (
        <div className="absolute -top-7 left-1/2 -translate-x-1/2 z-20 whitespace-nowrap text-xs font-medium text-muted-foreground uppercase px-2 py-0.5 rounded-full bg-popover border border-border">
          {data.section}
        </div>
      )}
    </div>
  );

  if (!data._commentsEnabled && !requestDelete) return content;

  return (
    <ContextMenu>
      <ContextMenuTrigger className="contents">{content}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-36" positionerClassName="z-[210]">
        {data._commentsEnabled && (
          <ContextMenuItem onClick={(e) => {
            // The menu is portaled, but React still bubbles the click to the node, which would open its editor.
            e.preventDefault();
            e.stopPropagation();
            window.dispatchEvent(new CustomEvent(OPEN_COMMENT_EVENT, { detail: { type: "shape", id } }));
          }}>
            <MessageSquare aria-hidden="true" />
            Comment
          </ContextMenuItem>
        )}
        {requestDelete && (
          <ContextMenuItem variant="destructive" onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            requestDelete(id);
          }}>
            <Trash2 aria-hidden="true" />
            Delete
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
};

export default memo(FlowchartNode);
