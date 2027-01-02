import { cn } from '@/lib/utils';

const PARTS = ['bg-primary', 'bg-ring'] as const;

/** How much of a limit is used, in up to two parts. A part that is not empty is always wide enough to see. */
export function Meter({ parts, limit, className, ...props }: { parts: readonly number[]; limit: number; className?: string } & ({ label: string; valueText: string } | { label?: undefined; valueText?: undefined })) {
  const { label, valueText, ...rest } = props;
  const used = parts.reduce((sum, part) => sum + part, 0);
  const whole = Math.max(limit, used, 1);
  const meaning = label === undefined ? { 'aria-hidden': true } : {
    role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.min(100, Math.round((used / Math.max(limit, 1)) * 100)), 'aria-valuetext': valueText,
  };
  return (
    <span {...meaning} {...rest} className={cn('flex h-1.25 gap-0.5 overflow-hidden rounded-full bg-track', className)}>
      {parts.map((part, index) => part > 0 && <span key={index} className={cn('h-full shrink-0', PARTS[index])} style={{ width: `max(4px, ${((part / whole) * 100).toFixed(2)}%)` }} />)}
    </span>
  );
}
