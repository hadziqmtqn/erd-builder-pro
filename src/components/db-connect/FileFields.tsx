import { useId } from 'react';
import { Folder } from 'lucide-react';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { FileProject } from '@/hooks/useFileProject';
import { TextField } from './TextField';

/** The DB Client that is made: its name and its Project. */
export function FileFields({ name, onNameChange, project }: { name: string; onNameChange: (name: string) => void; project: FileProject }) {
  const id = useId();
  return (
    <div className="grid shrink-0 grid-cols-2 gap-3 border-t p-4">
      <TextField label="File name" placeholder="Same as the database" value={name} onChange={onNameChange} />
      <Field className="min-w-0">
        <FieldLabel htmlFor={id}>Project</FieldLabel>
        <Select items={project.items} value={project.value} onValueChange={value => project.choose(String(value))}>
          <SelectTrigger id={id}>
            <span className="flex min-w-0 items-center gap-2"><Folder aria-hidden="true" className="text-muted-foreground" /><SelectValue className="truncate" /></span>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {project.items.map(({ value, label }) => <SelectItem key={value} value={value}><span className="truncate">{label}</span></SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
