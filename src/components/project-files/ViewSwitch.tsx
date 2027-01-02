import { LayoutGrid, List } from 'lucide-react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';

export type FilesView = 'list' | 'cards';
const VIEWS = [{ value: 'list', label: 'List', icon: List }, { value: 'cards', label: 'Cards', icon: LayoutGrid }] as const;

/** The same files as a table or as cards. The view that the page starts with comes first. */
export function ViewSwitch({ value, onChange, first = 'list' }: { value: FilesView; onChange: (view: FilesView) => void; first?: FilesView }) {
  const views = first === 'list' ? VIEWS : [...VIEWS].reverse();
  return (
    <RadioGroup aria-label="View" value={value} onValueChange={next => onChange(next as FilesView)} className="flex h-8 shrink-0 items-center rounded-lg bg-muted p-0.5 pointer-coarse:h-11">
      {views.map(({ value: view, label, icon: Icon }) => (
        <Radio.Root key={view} value={view} aria-label={label} title={label}
          className="flex h-full w-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/55 data-checked:bg-card data-checked:text-foreground data-checked:shadow-segment dark:data-checked:bg-foreground/16 pointer-coarse:w-11">
          <Icon aria-hidden="true" className="size-4" />
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
