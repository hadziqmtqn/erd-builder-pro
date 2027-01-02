import { useEffect, useId, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { DialogField } from '@/hooks/useNewDbClient';
import { automaticName, optionsSummary, type ConnectionDraft } from '@/lib/connection-draft';
import { ENVIRONMENTS, SAFE_MODES, SSL_MODES } from '@/lib/connections';
import { cn } from '@/lib/utils';
import { TextField, type DraftProps } from './TextField';

function ChoiceField<T extends string>({ label, choices, value, onChange, invalid, field }: {
  label: string; choices: Record<T, string>; value: T; onChange: (value: T) => void; invalid?: boolean; field?: string;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select items={choices} value={value} onValueChange={next => onChange(next as T)}>
        <SelectTrigger id={id} data-field={field} aria-invalid={invalid || undefined}><SelectValue /></SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {(Object.keys(choices) as T[]).map(choice => <SelectItem key={choice} value={choice}>{choices[choice]}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  );
}

const CERTIFICATES = [['sslCa', 'CA certificate'], ['sslCert', 'Client certificate'], ['sslKey', 'Client private key']] as const;

/** What most connections leave as it is. */
export function ConnectionOptions({ draft, onChange, hasTlsProblem, focus }: DraftProps & { hasTlsProblem: boolean; focus: { field: DialogField } | null }) {
  const [isOpen, setIsOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const answered = useRef<object | null>(null);
  // The TLS field is not there while this is closed, so it opens first and takes the focus after that, once.
  useEffect(() => {
    if (focus?.field !== 'tls' || answered.current === focus) return;
    if (!isOpen) return setIsOpen(true);
    answered.current = focus;
    box.current?.querySelector<HTMLElement>('[data-field="tls"]')?.focus();
  }, [focus, isOpen]);
  const set = (change: Partial<ConnectionDraft>) => onChange({ ...draft, ...change });
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} render={<div ref={box} />} className="rounded-lg border">
      <CollapsibleTrigger className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/45 pointer-coarse:h-11">
        <ChevronRight aria-hidden="true" className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-90')} />
        <span className="shrink-0 font-medium">More options</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{optionsSummary(draft)}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="grid grid-cols-2 items-start gap-3 p-3 pt-1">
        <ChoiceField label="Environment" choices={ENVIRONMENTS} value={draft.environment} onChange={environment => set({ environment })} />
        <ChoiceField label="Safe mode" choices={SAFE_MODES} value={draft.safeMode} onChange={safeMode => set({ safeMode })} />
        <ChoiceField label="TLS" choices={SSL_MODES} value={draft.sslMode} onChange={sslMode => set({ sslMode })} invalid={hasTlsProblem} field="tls" />
        <TextField label="Query timeout, seconds" inputMode="numeric" value={draft.timeout} onChange={timeout => set({ timeout })} />
        {draft.sslMode !== 'disable' && CERTIFICATES.map(([key, label]) => (
          <TextField key={key} className="col-span-2" label={label} placeholder="Path of the file, if the server asks for it" value={draft[key]} onChange={path => set({ [key]: path })} />
        ))}
        <TextField className="col-span-2" label="Connection name" placeholder={automaticName(draft)} value={draft.name} onChange={name => set({ name })} />
      </CollapsibleContent>
    </Collapsible>
  );
}
