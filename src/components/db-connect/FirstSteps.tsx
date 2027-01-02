import { cn } from '@/lib/utils';

/** In the place of the list while there is no connection yet: what comes after this form. */
export function FirstSteps({ projectName }: { projectName: string }) {
  const steps = [
    ['Connect', 'Enter the address and account of your server.'],
    ['Choose a database', 'Pick one from the list, or create a new one.'],
    ['Start working', `It opens as a file in ${projectName}.`],
  ];
  return (
    <>
      <ol className="grid content-start gap-5 p-5 max-md:gap-3">
        {steps.map(([title, text], index) => (
          <li key={title} aria-current={index === 0 ? 'step' : undefined} className="flex gap-3">
            <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium', index === 0 ? 'bg-primary text-primary-foreground' : 'border text-muted-foreground')}>{index + 1}</span>
            <span className="grid min-w-0 gap-0.5 pt-0.5">
              <span className={index === 0 ? 'font-medium' : 'text-muted-foreground'}>{title}</span>
              <span className="text-xs leading-4.5 wrap-anywhere text-muted-foreground">{text}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-auto border-t p-5 text-xs leading-4.5 text-muted-foreground max-md:hidden">Next time you start at step 2. This connection will be listed here.</p>
    </>
  );
}
