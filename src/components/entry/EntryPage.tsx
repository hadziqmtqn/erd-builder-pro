import type { ComponentProps, ReactNode } from 'react';
import { Alert, AlertText } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * The page of everything that comes before the app: login, linking an account, a required password change, a failed
 * start and the MCP consent. The body never scrolls, so this page does.
 */
export function EntryPage({ footer, className, children }: { footer?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <main className="flex h-svh w-full flex-col overflow-y-auto bg-background p-6 max-md:px-5 max-md:pt-[15%]">
      <div className={cn('m-auto flex w-full max-w-sm shrink-0 flex-col gap-6 max-md:mt-0', className)}>
        <p className="flex shrink-0 items-center justify-center gap-2 text-base font-semibold">
          <img src="/favicon.svg" alt="" className="size-8" />ERD Builder Pro
        </p>
        {children}
        {footer && <div className="flex justify-center">{footer}</div>}
      </div>
    </main>
  );
}

export function EntryTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <h1 className="text-lg leading-snug font-semibold">{title}</h1>
      {children && <p className="text-sm text-muted-foreground wrap-anywhere">{children}</p>}
    </div>
  );
}

/** One card with a title. Put the fields and buttons in an `EntryForm`. */
export function EntryCard({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Card className="gap-5 p-6">
      <EntryTitle title={title}>{description}</EntryTitle>
      {children}
    </Card>
  );
}

/** The browser's own messages are off: each field shows what is wrong below itself. */
export function EntryForm({ className, ...props }: ComponentProps<'form'>) {
  return <form noValidate className={cn('grid gap-5', className)} {...props} />;
}

export type EntryNotice = { title: string; text: string };

export const EntryProblem = ({ title, text }: EntryNotice) => (
  <Alert variant="destructive" className="wrap-anywhere"><AlertText title={title}>{text}</AlertText></Alert>
);
