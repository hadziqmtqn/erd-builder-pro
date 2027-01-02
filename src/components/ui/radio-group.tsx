import { Radio } from '@base-ui/react/radio';
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group';
import { cn } from '@/lib/utils';

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return <RadioGroupPrimitive data-slot="radio-group" className={cn('grid gap-2', className)} {...props} />;
}

/** The round mark of one choice. Put it in a `label` together with its text. */
function RadioGroupItem({ className, ...props }: Radio.Root.Props) {
  return (
    <Radio.Root
      data-slot="radio-group-item"
      className={cn(
        'flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full bg-card inset-ring-[1.25px] inset-ring-input outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/55 data-checked:bg-primary data-checked:inset-ring-0 data-disabled:cursor-not-allowed data-disabled:opacity-50 forced-colors:border',
        className,
      )}
      {...props}
    >
      <Radio.Indicator className="size-1.75 rounded-full bg-primary-foreground forced-colors:bg-[CanvasText]!" />
    </Radio.Root>
  );
}

export { RadioGroup, RadioGroupItem };
