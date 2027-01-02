import { useId, type ComponentProps } from 'react';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { ConnectionDraft } from '@/lib/connection-draft';

export interface DraftProps { draft: ConnectionDraft; onChange: (draft: ConnectionDraft) => void }

interface TextFieldProps extends Omit<ComponentProps<typeof Input>, 'id' | 'onChange' | 'className'> {
  label: string;
  className?: string;
  onChange: (value: string) => void;
}

/** A field of the connection dialog. Names and addresses are neither corrected nor filled in by the browser. */
export function TextField({ label, className, onChange, ...props }: TextFieldProps) {
  const id = useId();
  return (
    <Field className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} className="text-ellipsis" autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => onChange(event.target.value)} {...props} />
    </Field>
  );
}
