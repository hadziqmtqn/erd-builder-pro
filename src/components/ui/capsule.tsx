import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const capsuleVariants = cva(
  'pointer-events-auto flex min-w-0 shrink-0 items-center gap-0.5 rounded-full border border-pane-line bg-pane shadow-pane pointer-coarse:h-12.5 pointer-coarse:p-0.5',
  {
    variants: { size: { bar: 'h-10.5 p-1', row: 'h-9.5 p-0.75' } },
    defaultVariants: { size: 'bar' },
  },
);

/** A group of controls that floats over the page: in the top bar (`bar`) or in the row of a file (`row`). */
const Capsule = React.forwardRef<HTMLDivElement, React.ComponentProps<'div'> & VariantProps<typeof capsuleVariants>>(
  ({ className, size, ...props }, ref) => (
    <div ref={ref} data-slot="capsule" role="group" className={cn(capsuleVariants({ size }), className)} {...props} />
  ),
);
Capsule.displayName = 'Capsule';

const capsuleButtonVariants = cva(
  'gap-1.75 rounded-full aria-pressed:bg-muted data-popup-open:bg-muted pointer-coarse:h-11',
  {
    variants: {
      size: {
        bar: 'h-8.5 px-2.75',
        'bar-icon': 'size-8.5 px-0 pointer-coarse:size-11',
        row: 'h-7.5 px-2.5 text-[13px]',
        'row-icon': 'size-7.5 px-0 pointer-coarse:size-11',
      },
    },
    defaultVariants: { size: 'bar' },
  },
);

/** A button in a capsule. It has no surface of its own until it is hovered, pressed or open. */
const CapsuleButton = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentProps<typeof Button>, 'size' | 'variant' | 'className'> & VariantProps<typeof capsuleButtonVariants> & { className?: string }
>(({ className, size, ...props }, ref) => (
  <Button ref={ref} type="button" variant="ghost" className={cn(capsuleButtonVariants({ size }), className)} {...props} />
));
CapsuleButton.displayName = 'CapsuleButton';

/** A thin line between two groups in one capsule. */
const CapsuleLine = () => <span aria-hidden="true" className="mx-1 h-4.5 w-px shrink-0 bg-border" />;

export { Capsule, CapsuleButton, CapsuleLine };
