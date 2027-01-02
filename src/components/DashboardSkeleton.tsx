import { FileRowsSkeleton } from '@/components/FileListSkeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const COLUMNS = 'grid lg:grid-cols-[minmax(0,1.35fr)_minmax(250px,0.65fr)]';

/** The Dashboard while its files load for the first time, in the places that they will take. */
export function DashboardSkeleton() {
  return (
    <main aria-busy="true" className="flex w-full flex-col gap-5 px-5 py-5">
      <p role="status" className="sr-only">Loading your files</p>
      <div className={`${COLUMNS} gap-4`}>
        {['Continue working', 'Create something new'].map(title => (
          <section key={title} className="flex min-h-41 flex-col justify-between rounded-xl border bg-card p-4">
            <h2 className="text-sm font-semibold">{title}</h2>
            <div aria-hidden="true" className="flex items-center gap-2.5">
              <Skeleton className="size-9 shrink-0 rounded-lg" />
              <div className="grid flex-1 gap-2"><Skeleton className="h-3.5 w-3/5 rounded-full" /><Skeleton className="h-3 w-2/5 rounded-full" /></div>
            </div>
            <Skeleton aria-hidden="true" className="h-8 w-32 rounded-md" />
          </section>
        ))}
      </div>
      <div className={`${COLUMNS} gap-5`}>
        <section className="min-w-0">
          <h2 className="mb-2 text-sm font-semibold">Recent files</h2>
          <div className="overflow-hidden rounded-lg border bg-card">
            <Table>
              <TableHeader><TableRow>{['File', 'Project', 'Updated'].map(column => <TableHead key={column}>{column}</TableHead>)}</TableRow></TableHeader>
              <TableBody><FileRowsSkeleton rows={5} columns={3} /></TableBody>
            </Table>
          </div>
        </section>
        <section>
          <h2 className="mb-2 text-sm font-semibold">Projects</h2>
          <div aria-hidden="true" className="space-y-2">
            {['w-2/5', 'w-3/5', 'w-1/2'].map(width => (
              <div key={width} className="flex h-13 items-center gap-2.5 rounded-lg border bg-card p-2.5"><Skeleton className="size-7 shrink-0 rounded-md" /><Skeleton className={`h-3 rounded-full ${width}`} /></div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
