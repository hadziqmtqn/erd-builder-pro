import { useId, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export const EntryHint = ({ className, ...props }: ComponentProps<'p'>) => (
  <p className={cn('text-[13px] leading-[1.4] text-muted-foreground', className)} {...props} />
);

interface EntryFieldProps extends Omit<ComponentProps<typeof Input>, 'id' | 'ref'> {
  label: string;
  inputRef?: Ref<HTMLInputElement>;
  /** What is wrong, below the field. It takes the place of the hint. */
  error?: string;
  hint?: string;
  /** Inside the field, at its end. */
  end?: ReactNode;
}

/** While its form is being sent, give `readOnly`: the field keeps its text and its focus. */
export function EntryField({ label, inputRef, error, hint, end, className, ...props }: EntryFieldProps) {
  const id = useId();
  const note = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <Input
          ref={inputRef}
          id={id}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={note}
          className={cn('read-only:opacity-70', end && 'pr-10', className)}
          {...props}
        />
        {end}
      </div>
      {error && <p id={note} role="alert" className="text-[13px] leading-5 text-destructive">{error}</p>}
      {!error && hint && <EntryHint id={note} className="leading-5">{hint}</EntryHint>}
    </Field>
  );
}

interface PasswordFieldProps extends Omit<EntryFieldProps, 'type' | 'end'> {
  /** Give both when several fields show and hide their text together. */
  shown?: boolean;
  onShownChange?: (shown: boolean) => void;
}

export function PasswordField({ shown, onShownChange, ...props }: PasswordFieldProps) {
  const [ownShown, setOwnShown] = useState(false);
  const isShown = shown ?? ownShown;
  const setShown = onShownChange ?? setOwnShown;
  return (
    <EntryField
      {...props}
      type={isShown ? 'text' : 'password'}
      autoCapitalize="none"
      spellCheck={false}
      end={
        <Button
          variant="ghost" size="icon-sm" className="absolute top-1/2 right-1 -translate-y-1/2"
          aria-label={isShown ? 'Hide password' : 'Show password'} aria-pressed={isShown}
          onClick={() => setShown(!isShown)}
        >
          {isShown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </Button>
      }
    />
  );
}

/** The one main button of a card. `busy` is what it says while the form is being sent. */
export function EntrySubmit({ busy, children, ...props }: ComponentProps<typeof Button> & { busy?: string | false }) {
  return (
    <Button type="submit" size="lg" className="w-full" disabled={Boolean(busy)} {...props}>
      {busy ? <><Loader2 aria-hidden className="size-4 animate-spin" />{busy}</> : children}
    </Button>
  );
}
