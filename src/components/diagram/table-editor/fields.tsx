import type { ComponentProps, ReactNode } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import type { CommonDefault } from '@/lib/column-defaults';
import { cn } from '@/lib/utils';

/** A field of a panel: its label above it. */
export const Field = ({ label, htmlFor, className, children }: { label: ReactNode; htmlFor?: string; className?: string; children: ReactNode }) => (
  <div className={cn('grid min-w-0 content-start gap-1.75', className)}>
    <Label htmlFor={htmlFor} className="leading-tight">{label}</Label>
    {children}
  </div>
);

/** A setting that is on or off. The whole row is the switch, so that it is easy to touch. */
export function SwitchRow({ children, checked, onClick, onCheckedChange, ...props }: Omit<ComponentProps<'button'>, 'onClick'> & {
  checked: boolean; onClick?: () => void; onCheckedChange?: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => { onClick?.(); onCheckedChange?.(!checked); }}
      className="group/switch flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-1 py-2 text-left text-sm leading-tight font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/45 disabled:opacity-50"
      {...props}
    >
      {children}
      {/* The look of `Switch`. */}
      <span aria-hidden="true" className={cn('flex h-6 w-11 shrink-0 items-center rounded-full transition-colors forced-colors:border', checked ? 'bg-primary' : 'bg-track')}>
        <span className={cn('block h-5 w-6.25 rounded-full shadow-segment transition-transform duration-200 forced-colors:bg-[CanvasText]!', checked ? 'translate-x-4.25 bg-primary-foreground' : 'translate-x-0.5 bg-knob')} />
      </span>
    </button>
  );
}

/** A secondary button with an icon, which is its child, and its name. */
export const LabelledButton = ({ label, children, ...props }: Omit<ComponentProps<typeof Button>, 'children'> & { label: string; children: ReactNode }) => (
  <Button type="button" variant="secondary" {...props}>{children}{label}</Button>
);

/** The values that are often used as a default, in a button inside the field. */
export function CommonValues({ values, onPick }: { values: CommonDefault[]; onPick: (value: string | null) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Common values"
        title="Common values"
        className="absolute top-1 right-1 grid size-6.5 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/45 data-popup-open:bg-muted pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11"
      >
        <ChevronsUpDown className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {values.map(({ label, value }) => (
          <DropdownMenuItem key={label} onClick={() => onPick(value)}>
            <span className="min-w-0 flex-1">{label}</span>
            {value && value !== label && <span className="font-mono text-xs text-muted-foreground">{value}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
