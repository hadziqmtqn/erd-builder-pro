import { Columns, PanelRightOpen, RefreshCw, Search, TableIcon, TerminalSquare } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export type DataViewerMode = 'data' | 'erd' | 'query';

type DataViewerModeToolbarProps = {
  activeMode: DataViewerMode;
  dbType?: string | null;
  onModeChange: (mode: DataViewerMode) => void;
};

const modes: { value: DataViewerMode; label: string; icon: typeof TableIcon }[] = [
  { value: 'data', label: 'Data', icon: TableIcon },
  { value: 'erd', label: 'ERD', icon: Columns },
  { value: 'query', label: 'Query', icon: TerminalSquare },
];

function DriverBadge({ dbType }: { dbType?: string | null }) {
  if (!dbType) return null;
  const label = dbType === 'postgresql' ? 'PG' : dbType === 'mysql' ? 'MySQL' : dbType === 'sqlite' ? 'SQLite' : dbType;
  return <Badge variant="secondary">{label}</Badge>;
}

export function DataViewerModeToolbar({ activeMode, dbType, onModeChange }: DataViewerModeToolbarProps) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b bg-pane shrink-0">
      <Tabs value={activeMode} onValueChange={value => onModeChange(value as DataViewerMode)}>
        <TabsList aria-label="DB Client views">
          {modes.map(({ value, label, icon: Icon }) => <TabsTrigger key={value} value={value}><Icon />{label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {activeMode === 'data' && (
        <div className="flex items-center gap-1">
          <DriverBadge dbType={dbType} />
          <Button aria-label="Refresh records" variant="ghost" size="icon-sm" onClick={() => window.dispatchEvent(new Event('db-connect-refresh-records'))} title="Refresh records">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button aria-label="Toggle record filters" variant="ghost" size="icon-sm" onClick={() => window.dispatchEvent(new Event('db-connect-toggle-filters'))} title="Toggle record filters">
            <Search className="h-4 w-4" />
          </Button>
          <Button aria-label="Toggle record panel" variant="ghost" size="icon-sm" onClick={() => window.dispatchEvent(new Event('db-connect-toggle-details'))} title="Toggle record panel">
            <PanelRightOpen className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
