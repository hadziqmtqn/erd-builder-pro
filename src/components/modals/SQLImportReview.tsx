import { ArrowRight, ArrowUpDown, FileCode, Plus } from 'lucide-react';
import { Button } from "@/components/ui/button";
import type { SQLImportTable } from '@/lib/sql-import-merge';

interface SQLImportReviewProps {
  /** Tables on the canvas that the SQL changes. */
  updated: SQLImportTable[];
  /** Names of the tables the SQL adds. */
  added: string[];
  onCancel: () => void;
  onApply: () => void;
}

export function SQLImportReview({ updated, added, onCancel, onApply }: SQLImportReviewProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-4 max-h-85 overflow-y-auto custom-scrollbar">
        {updated.map((table, idx) => (
          <div key={idx} className="bg-muted/20 border border-border/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-3">
              <div className="size-2 rounded-full bg-amber-500" />
              <span className="text-xs font-semibold">{table.name}</span>
              <span className="text-[10px] text-muted-foreground">
                — {table.changes.length} change(s)
              </span>
            </div>

            <div className="space-y-1.5">
              {table.changes.map((change, ci) => (
                <div key={ci} className="flex items-start gap-2.5 text-xs bg-background/60 rounded-md px-3 py-2 border border-border/30">
                  {change.before === undefined ? (
                    <Plus className="size-3.5 text-emerald-500 mt-0.5 shrink-0" />
                  ) : (
                    <ArrowUpDown className="size-3.5 text-amber-500 mt-0.5 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0 wrap-anywhere">
                    <div className="font-medium">{change.name}</div>
                    {change.before === undefined ? (
                      <div className="text-[10px] text-muted-foreground mt-0.5">{change.after}</div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5 flex-wrap">
                        <span className="line-through text-destructive/60">{change.before}</span>
                        <ArrowRight className="size-3 text-muted-foreground/40" />
                        <span className="text-emerald-600 dark:text-emerald-400">{change.after}</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}

        {added.length > 0 && (
          <div className="bg-muted/20 border border-border/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-2">
              <div className="size-2 rounded-full bg-emerald-500" />
              <span className="text-xs font-semibold">New Tables</span>
              <span className="text-[10px] text-muted-foreground">
                — {added.length} brand new table(s)
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {added.map((name, ni) => (
                <span key={ni} className="text-[11px] bg-background/60 border border-border/30 rounded-md px-2 py-1">
                  {name}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={onApply} className="font-bold min-w-30">
          <FileCode className="w-4 h-4 mr-2" />
          Apply Changes
        </Button>
      </div>
    </div>
  );
}
