import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EXPORT_FORMAT_GROUPS, exportFormat, type ExportFormat } from '@/lib/export-formats';

const NAMES = Object.fromEntries(EXPORT_FORMAT_GROUPS.flatMap(group => group.formats.map(format => [format.id, format.label])));

/** One list for every format. `omit` leaves out a format that has its own place. */
export function ExportFormatSelect<T extends ExportFormat>({ id, value, onChange, omit, className }: {
  id?: string; value: T; onChange: (format: T) => void; omit?: ExportFormat; className?: string;
}) {
  const groups = EXPORT_FORMAT_GROUPS.map(group => ({ ...group, formats: group.formats.filter(format => format.id !== omit) })).filter(group => group.formats.length > 0);
  return (
    <Select items={NAMES} value={value} onValueChange={next => onChange(exportFormat(String(next)).id as T)}>
      <SelectTrigger id={id} aria-label={id ? undefined : 'Format'} className={className}><SelectValue /></SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {groups.map(group => (
          <SelectGroup key={group.label}>
            <SelectLabel>{group.label}</SelectLabel>
            {group.formats.map(format => (
              <SelectItem key={format.id} value={format.id}>
                {format.label}<span className="ml-auto font-mono text-xs text-muted-foreground">.{format.extension}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
