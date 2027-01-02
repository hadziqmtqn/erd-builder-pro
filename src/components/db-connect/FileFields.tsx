import { useId } from 'react';
import { Folder } from 'lucide-react';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TextField } from './TextField';

export interface ProjectChoice {
  /** `none` for the default Project, which is made when a file first needs it. */
  value: string;
  onChange: (value: string) => void;
  items: { value: string; label: string }[];
}

/** The DB Client that is made: its name and its Project. */
export function FileFields({ name, onNameChange, project }: { name: string; onNameChange: (name: string) => void; project: ProjectChoice }) {
  const id = useId();
  return (
    <div className="grid shrink-0 grid-cols-2 gap-3 border-t p-4">
      <TextField label="File name" placeholder="Same as the database" value={name} onChange={onNameChange} />
      <Field className="min-w-0">
        <FieldLabel htmlFor={id}>Project</FieldLabel>
        <Select items={project.items} value={project.value} onValueChange={value => project.onChange(String(value))}>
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
