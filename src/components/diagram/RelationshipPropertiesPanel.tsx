import React from 'react';
import { Trash2, Link2, ArrowLeftRight } from 'lucide-react';
import { Edge, Node } from '@xyflow/react';
import { RELATIONSHIP_TYPES } from '../../lib/utils';
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Entity } from '../../types';
import { CARDINALITY_HINTS, describeRelationship, FK_ACTION_HINTS, type FkAction, type RelationEnd } from '@/lib/erd-plain-labels';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const FK_ACTIONS: FkAction[] = ['NO ACTION', 'CASCADE', 'SET NULL', 'SET DEFAULT', 'RESTRICT'];

const normalizeFkAction = (value: unknown): FkAction => {
  const action = String(value || '').trim().toUpperCase();
  return (FK_ACTIONS as string[]).includes(action) ? action as FkAction : 'NO ACTION';
};

interface RelationshipPropertiesPanelProps {
  selectedEdge: Edge | null;
  nodes: Node<Entity>[];
  onUpdateEdge: (edgeId: string, update: string | { label?: string; data?: Record<string, any> }) => void;
  onFlipEdge: (edgeId: string) => void;
  onDeleteEdge: (id: string) => void;
  moveOnly?: boolean;
  /** Shows the relationship with every control disabled and no Move or Delete, for a user who cannot edit the file (BUG-051). */
  readOnly?: boolean;
}

export default function RelationshipPropertiesPanel({ 
  selectedEdge, 
  nodes,
  onUpdateEdge, 
  onFlipEdge,
  onDeleteEdge,
  moveOnly = false,
  readOnly = false,
}: RelationshipPropertiesPanelProps) {
  if (!selectedEdge) return null;
  if (moveOnly && !readOnly) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="w-full h-9 text-xs font-bold gap-2 bg-background border-border"
        onClick={() => onFlipEdge(selectedEdge.id)}
      >
        <ArrowLeftRight className="w-3.5 h-3.5" />
        Move Edge Side
      </Button>
    );
  }
  const relationData = (selectedEdge.data || {}) as Record<string, any>;

  const endOf = (nodeId: string, handleId: string | undefined | null): RelationEnd => {
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return { table: nodeId };
    if (!handleId) return { table: node.data.name };
    const colId = handleId.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
    const column = node.data.columns.find(c => c.id === colId);
    return { table: node.data.name, column: column ? column.name : colId };
  };
  const getDisplayName = (nodeId: string, handleId: string | undefined | null) => {
    const end = endOf(nodeId, handleId);
    return end.column ? `${end.table}.${end.column}` : end.table;
  };
  const child = endOf(selectedEdge.source, selectedEdge.sourceHandle);
  const parent = endOf(selectedEdge.target, selectedEdge.targetHandle);
  const cardinality = RELATIONSHIP_TYPES.find(t => t.shortLabel === selectedEdge.label) || RELATIONSHIP_TYPES[1];
  const onDelete = normalizeFkAction(relationData.on_delete);
  const onUpdate = normalizeFkAction(relationData.on_update);
  const preview = describeRelationship(cardinality.shortLabel, child, parent, onDelete, onUpdate);

  return (
    <div className="space-y-6 py-2">
      <div className="space-y-4">
        <div className="space-y-2">
          <Label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <Link2 className="w-3 h-3" />
            How many rows link (cardinality)
          </Label>
          <Select
            disabled={readOnly}
            value={RELATIONSHIP_TYPES.find(t => t.shortLabel === selectedEdge.label)?.value || RELATIONSHIP_TYPES[1].value}
            onValueChange={(value) => {
              const type = RELATIONSHIP_TYPES.find(t => t.value === value);
              if (type) onUpdateEdge(selectedEdge.id, type.shortLabel);
            }}
          >
            <SelectTrigger className="w-full h-10 bg-background border-border text-sm">
              <SelectValue placeholder="Select type">
                {RELATIONSHIP_TYPES.find(t => t.shortLabel === selectedEdge.label)?.label || RELATIONSHIP_TYPES[1].label}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="bg-popover border-border text-popover-foreground">
              {RELATIONSHIP_TYPES.map((type) => (
                <SelectItem key={type.value} value={type.value} className="text-xs focus:bg-muted focus:text-foreground">
                  {type.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-border/40 bg-muted/20 p-4">
        <Label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">When linked rows change (foreign key actions)</Label>
        <div className="grid gap-2">
          {(['on_delete', 'on_update'] as const).map(field => {
            const selectedAction = field === 'on_delete' ? onDelete : onUpdate;
            const hints = FK_ACTION_HINTS[field];
            return (
              <div key={field} className="space-y-1">
                <Label className="text-[10px]">{field === 'on_delete' ? `When a row in ${parent.table} is deleted` : `When ${getDisplayName(selectedEdge.target, selectedEdge.targetHandle)} changes`}</Label>
                <Select
                  disabled={readOnly}
                  value={selectedAction}
                  onValueChange={value => onUpdateEdge(selectedEdge.id, { data: { [field]: normalizeFkAction(value) } })}
                >
                  <SelectTrigger className="h-9 w-full font-mono text-xs" title={hints[selectedAction]}><SelectValue>{selectedAction}</SelectValue></SelectTrigger>
                  <SelectContent>
                    {FK_ACTIONS.map(action => (
                      <SelectItem key={action} value={action}>
                        <span className="flex flex-col gap-0.5">
                          <span className="font-mono text-xs">{action}</span>
                          <span className="text-[11px] text-muted-foreground">{hints[action]}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
        </div>
        <Label htmlFor={`constraint-${selectedEdge.id}`} className="text-[10px]">Constraint name (optional)</Label>
        <Input
          id={`constraint-${selectedEdge.id}`}
          disabled={readOnly}
          value={relationData.constraint_name || ''}
          placeholder="e.g. fk_orders_user"
          onChange={event => onUpdateEdge(selectedEdge.id, { data: { constraint_name: event.target.value } })}
        />
      </div>

      <div role="note" aria-label="In plain words" className="space-y-1.5 rounded-xl border border-border/40 bg-muted/20 p-4">
        <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">In plain words · {CARDINALITY_HINTS[cardinality.shortLabel]}</span>
        {preview.map(sentence => <p key={sentence} className="text-xs leading-relaxed text-foreground">{sentence}</p>)}
      </div>
      
      <div className="rounded-xl bg-muted/20 p-4 border border-border/40">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Foreign key</span>
            <span className="text-[11px] font-mono text-foreground font-bold">{getDisplayName(selectedEdge.source, selectedEdge.sourceHandle)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Points to</span>
            <span className="text-[11px] font-mono text-foreground font-bold">{getDisplayName(selectedEdge.target, selectedEdge.targetHandle)}</span>
          </div>
        </div>
      </div>

      {!readOnly && <div className="pt-4">
        <Button 
          variant="outline" 
          size="sm" 
          className="w-full h-9 text-xs font-bold gap-2 mb-2 bg-background border-border"
          onClick={() => onFlipEdge(selectedEdge.id)}
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          Move Edge Side
        </Button>
        <Button 
          variant="destructive" 
          size="sm" 
          className="w-full h-9 text-xs font-bold gap-2"
          onClick={() => onDeleteEdge(selectedEdge.id)}
        >
          <Trash2 className="w-3.5 h-3.5" />
          Delete Relationship
        </Button>
      </div>}
    </div>
  );
}
