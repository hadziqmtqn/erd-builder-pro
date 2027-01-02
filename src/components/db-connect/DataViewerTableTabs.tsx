import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

type DataViewerTableTabsProps = {
  activeTable: string | null;
  openTabs: any[];
  onCloseTable: (tableName: string) => void;
  onSelectTable: (tableName: string) => void;
  onPinTable: (tableName: string) => void;
  rightActions?: ReactNode;
};

export function DataViewerTableTabs({
  activeTable,
  openTabs,
  onCloseTable,
  onSelectTable,
  onPinTable,
  rightActions,
}: DataViewerTableTabsProps) {
  if (openTabs.length === 0) return null;

  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-muted/50 px-2 py-1">
      <Tabs value={activeTable} onValueChange={name => onSelectTable(String(name))} className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden scrollbar-hide">
        <TabsList variant="line" aria-label="Open tables" className="gap-1">
          {openTabs.map(tab => {
            const label = tab.label || tab.name;
            const isActive = activeTable === tab.name;
            return (
              <div key={tab.name} role="presentation" className={cn('flex h-8 max-w-48 shrink-0 items-center rounded-full pr-1 pointer-coarse:h-11', isActive ? 'bg-card text-foreground shadow-segment' : 'text-muted-foreground hover:bg-accent')}>
                <TabsTrigger value={tab.name} onDoubleClick={() => onPinTable(tab.name)} title={tab.pinned ? `${label} (pinned)` : `${label} (double click to pin)`}
                  className="min-w-0 pr-1! pl-3! text-xs! group-data-[variant=line]/tabs-list:data-active:bg-transparent">
                  <span className={cn('truncate', !tab.pinned && 'italic')}>{label}</span>
                </TabsTrigger>
                <Button type="button" variant="ghost" size="icon-xs" className="rounded-full opacity-60 hover:opacity-100" aria-label={`Close table ${label}`} title="Close table" onClick={() => onCloseTable(tab.name)}><X /></Button>
              </div>
            );
          })}
        </TabsList>
      </Tabs>
      {rightActions}
    </div>
  );
}
