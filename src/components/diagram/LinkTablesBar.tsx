import { useEffect, useId, useRef } from 'react';
import { Spline } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CutName } from '@/components/ui/cut-name';
import { Input } from '@/components/ui/input';
import type { LinkTables } from '@/hooks/useLinkTables';

/** What to do next while two tables are linked. Only its controls take clicks, so the tables under it stay reachable. */
export function LinkTablesBar({ link }: { link: LinkTables }) {
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { text, naming, addId } = link;
  const nameFor = naming?.plan.child.id;
  useEffect(() => { if (nameFor) inputRef.current?.focus({ preventScroll: true }); }, [nameFor]);
  if (!text) return null;

  const cancel = <Button ref={cancelRef} type="button" size="sm" variant="outline" onClick={link.cancel} className="pointer-events-auto pointer-coarse:h-11 pointer-coarse:px-3.5">Cancel</Button>;
  return (
    <div className="pointer-events-none absolute inset-x-3 top-3 z-20 mx-auto grid max-w-148 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-lg bg-popover py-2.5 pr-2.5 pl-4 text-sm text-popover-foreground shadow-float">
      <Spline aria-hidden="true" className="size-4" />
      <div role="status" className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5 py-0.5 ${naming ? 'col-span-2' : ''}`}>
        {/* The name is a word of the sentence: it goes to the next line as a whole, and is cut only when it is longer than one. */}
        <p className="font-medium">{text.title}{text.table && <> <CutName name={text.table} className="inline-flex max-w-full align-bottom" /></>}</p>
        <p className="text-muted-foreground wrap-anywhere">
          {text.parts.map((part, index) => typeof part === 'string' ? part
            : 'table' in part ? <span key={index} className="font-medium text-foreground">{part.table}</span>
              : <span key={index} className="font-mono text-foreground">{part.column}</span>)}
        </p>
      </div>
      {naming ? (
        <form className="col-span-2 col-start-2 flex items-start gap-2" onSubmit={event => { event.preventDefault(); link.saveName(); }}>
          <div className="grid min-w-0 flex-1 gap-1">
            <Input
              ref={inputRef} aria-label="Column name" placeholder={naming.example} autoComplete="off" autoCapitalize="none" spellCheck={false}
              value={link.typed} onChange={event => link.setText(event.target.value)}
              aria-invalid={naming.error !== ''} aria-describedby={naming.error ? errorId : undefined}
              className="pointer-events-auto h-7 font-mono pointer-coarse:h-11"
            />
            {naming.error && <p id={errorId} role="alert" className="text-[13px] leading-snug text-destructive wrap-anywhere">{naming.error}</p>}
          </div>
          <Button type="submit" size="sm" disabled={!naming.canLink} className="pointer-events-auto pointer-coarse:h-11 pointer-coarse:px-3.5">Link</Button>
          {cancel}
        </form>
      ) : (
        <div className="flex items-center gap-2">
          {addId && <Button type="button" size="sm" onClick={() => { addId(); cancelRef.current?.focus(); }} className="pointer-events-auto pointer-coarse:h-11 pointer-coarse:px-3.5">Add id</Button>}
          {cancel}
        </div>
      )}
    </div>
  );
}
