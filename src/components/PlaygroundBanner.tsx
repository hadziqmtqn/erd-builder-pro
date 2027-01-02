import { useState } from 'react';
import { ArrowUpRight, Download, FlaskConical } from 'lucide-react';
import { GuestExportDialog } from '@/components/settings/GuestExportDialog';
import { Button } from '@/components/ui/button';

// This page follows the release stage by itself (a sign-up form or the plans), while /register needs an invitation.
const SIGN_UP_URL = 'https://www.erdbuilderpro.com/beta';

/** Tells Playground visitors where their files are and how to keep them (ERD-012.1). */
export function PlaygroundBanner() {
  const [exportOpen, setExportOpen] = useState(false);

  return (
    <div role="note" aria-label="Playground" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 relative z-11 mx-3 mb-2 max-md:mt-2 rounded-tile border border-pane-line bg-pane px-3.5 py-1.5 text-xs text-muted-foreground">
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2">
        <FlaskConical className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <span>
          <span className="font-medium text-foreground">Playground</span> · Your files stay in this browser only. Clearing its site data deletes them, so export what you want to keep.
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="ghost" size="xs" onClick={() => setExportOpen(true)}><Download />Export</Button>
        <Button variant="outline" size="xs" nativeButton={false} render={<a href={SIGN_UP_URL} target="_blank" rel="noopener noreferrer" />}>Sign up<ArrowUpRight /></Button>
      </div>
      <GuestExportDialog open={exportOpen} onOpenChange={setExportOpen} />
    </div>
  );
}
