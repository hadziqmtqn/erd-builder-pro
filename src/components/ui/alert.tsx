import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';

const alertVariants = cva(
  'flex w-full items-start gap-2.5 rounded-bubble bg-card py-2.5 pr-3 pl-3.5 text-sm text-card-foreground ring-1 [&>[data-slot=button]]:self-center [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'ring-border [&>svg]:text-muted-foreground',
        info: 'bg-[color-mix(in_oklab,var(--info)_8%,var(--card))] ring-info/24 [&>svg]:text-info',
        success: 'bg-[color-mix(in_oklab,var(--success)_8%,var(--card))] ring-success/26 [&>svg]:text-success',
        warning: 'bg-[color-mix(in_oklab,var(--warning)_8%,var(--card))] ring-warning/28 [&>svg]:text-warning',
        destructive: 'bg-[color-mix(in_oklab,var(--destructive)_8%,var(--card))] ring-destructive/28 [&>svg]:text-destructive',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

const ICON = { default: Info, info: Info, success: CircleCheck, warning: TriangleAlert, destructive: CircleAlert } as const;

/**
 * A state that goes on, in its place until it ends. Something that has just happened is a toast instead (`notify`).
 * At most one button; no close button while the state lasts.
 */
function Alert({ className, variant, icon: Icon, children, ...props }: React.ComponentProps<'div'> & VariantProps<typeof alertVariants> & { icon?: React.ComponentType<{ 'aria-hidden'?: boolean }> }) {
  const Mark = Icon ?? ICON[variant ?? 'default'];
  return (
    <div data-slot="alert" role={variant === 'destructive' ? 'alert' : 'status'} className={cn(alertVariants({ variant }), className)} {...props}>
      <Mark aria-hidden />
      {children}
    </div>
  );
}

const AlertText = ({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) => (
  <div className="grid min-w-0 flex-1 gap-0.5">
    <p className="font-medium">{title}</p>
    {children && <p className="text-muted-foreground">{children}</p>}
  </div>
);

export { Alert, AlertText };
