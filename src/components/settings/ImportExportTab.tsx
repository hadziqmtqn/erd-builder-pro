import { DataExport } from '@/components/settings/DataExport';
import { DataImport } from '@/components/settings/DataImport';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

// The look of the tabs in Database Backup.
const LIST = 'gap-1 border border-border p-1 group-data-horizontal/tabs:h-auto';
const TAB = 'h-auto flex-none border-0 px-3.5 py-2 text-xs font-semibold text-muted-foreground dark:data-active:bg-background';

/** Import Data and Export Data, two tabs of one Settings page (DATA-011). */
export function ImportExportTab() {
  return (
    <Tabs defaultValue="import" className="gap-4 p-4 md:p-6">
      <TabsList className={LIST}>
        <TabsTrigger value="import" className={TAB}>Import Data</TabsTrigger>
        <TabsTrigger value="export" className={TAB}>Export Data</TabsTrigger>
      </TabsList>

      {/* Both stay mounted: DataImport holds the progress and the result of an import in its own state. */}
      <TabsContent value="import" keepMounted>
        <div className="mb-6">
          <h2 className="text-lg font-semibold">Import Data</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Restore data from a JSON backup or replace the local database from a .db file.
          </p>
        </div>
        <DataImport />
      </TabsContent>
      <TabsContent value="export" keepMounted>
        <DataExport />
      </TabsContent>
    </Tabs>
  );
}
