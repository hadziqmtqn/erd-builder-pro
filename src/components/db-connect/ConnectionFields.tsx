import { useId, useState } from 'react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { FolderOpen } from 'lucide-react';
import { PasswordField } from '@/components/entry/EntryField';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { getInstallMode } from '@/lib/api';
import { automaticName, isPort, withHost, withType, withUrlRead, type ConnectionDraft } from '@/lib/connection-draft';
import type { DialogField } from '@/hooks/useNewDbClient';
import type { ConnectionProblem } from '@/lib/connection-problems';
import { DB_TYPES, type DbType } from '@/lib/connections';
import { ConnectionOptions } from './ConnectionOptions';
import { TextField, type DraftProps } from './TextField';

interface FieldsProps extends DraftProps { problemField: ConnectionProblem['field'] }

const HINT = 'text-xs leading-4.5 text-muted-foreground';
const URL_HINT = 'Have a connection URL, such as DATABASE_URL in a .env file? Paste it here.';

/** PostgreSQL, MySQL or SQLite. A saved connection keeps its type, so only a new one asks. */
export function DatabaseType({ draft, onChange }: DraftProps) {
  return (
    <RadioGroup aria-label="Database type" value={draft.type} onValueChange={type => onChange(withType(draft, type as DbType))} className="flex h-8 w-full rounded-lg bg-muted p-0.5 pointer-coarse:h-11">
      {(Object.keys(DB_TYPES) as DbType[]).map(type => (
        <Radio.Root
          key={type} value={type} nativeButton render={<button type="button" />}
          className="flex h-full flex-1 cursor-pointer items-center justify-center rounded-md px-2.75 text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/55 data-checked:bg-card data-checked:text-foreground data-checked:shadow-segment dark:data-checked:bg-foreground/16"
        >
          {DB_TYPES[type].name}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

interface ServerFieldsProps extends FieldsProps {
  /** The server never sends the password itself. */
  savedPassword: boolean;
  focus: { field: DialogField } | null;
}

export function ServerFields({ draft, onChange, problemField, savedPassword, focus }: ServerFieldsProps) {
  const hostId = useId();
  const set = (change: Partial<ConnectionDraft>) => onChange({ ...draft, ...change });
  const hasHostProblem = problemField === 'host' || undefined;
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <Field>
            <FieldLabel htmlFor={hostId}>Host</FieldLabel>
            <Input
              id={hostId} data-field="host" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={`${hostId}-hint`} aria-invalid={hasHostProblem}
              value={draft.host} onChange={event => onChange(withHost(draft, event.target.value))} onBlur={() => { const read = withUrlRead(draft); if (read !== draft) onChange(read); }}
            />
          </Field>
          <TextField label="Port" inputMode="numeric" aria-invalid={hasHostProblem || !isPort(draft.port) || undefined} aria-describedby={`${hostId}-hint`} value={draft.port} onChange={port => set({ port })} />
        </div>
        <p id={`${hostId}-hint`} role="status" className={HINT}>{!isPort(draft.port) ? 'The port has to be a number from 1 to 65535.' : draft.isFromUrl ? 'Filled in from the connection URL.' : URL_HINT}</p>
      </div>
      <div className="grid grid-cols-2 items-start gap-3">
        <TextField label="User" value={draft.user} onChange={user => set({ user })} />
        <div className="grid gap-1.5">
          <PasswordField
            label="Password" data-field="password" autoComplete="new-password" aria-invalid={problemField === 'password' || undefined}
            placeholder={!savedPassword ? undefined : draft.removesPassword ? 'No password' : 'Unchanged'} value={draft.password} onChange={event => set({ password: event.target.value })}
          />
          {savedPassword && !draft.password && (
            <Button type="button" variant="link" size="xs" className="h-auto justify-self-start px-0" onClick={() => set({ removesPassword: !draft.removesPassword })}>
              {draft.removesPassword ? 'Keep saved password' : 'Remove saved password'}
            </Button>
          )}
        </div>
      </div>
      <ConnectionOptions draft={draft} onChange={onChange} hasTlsProblem={problemField === 'tls'} focus={focus} />
    </div>
  );
}

const SQLITE_FILES = [{ name: 'SQLite database', extensions: ['db', 'sqlite', 'sqlite3'] }];

export function SqliteFields({ draft, onChange, problemField, isEdited }: FieldsProps & { isEdited: boolean }) {
  const id = useId();
  const [hasPickerFailed, setHasPickerFailed] = useState(false);
  const choose = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const file = await open({ multiple: false, filters: SQLITE_FILES });
      if (typeof file === 'string') onChange({ ...draft, file });
      setHasPickerFailed(false);
    } catch {
      setHasPickerFailed(true);
    }
  };
  return (
    <div className="grid gap-4">
      <Field>
        <FieldLabel htmlFor={id}>Database file</FieldLabel>
        <div className="flex gap-2">
          <Input
            id={id} data-field="file" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="/data/stock.sqlite" aria-describedby={`${id}-hint`} aria-invalid={problemField === 'file' || undefined}
            value={draft.file} onChange={event => onChange({ ...draft, file: event.target.value })}
          />
          {/* A browser does not tell a page where a file is, so in the CLI the path is typed. */}
          {getInstallMode() === 'desktop' && <Button variant="outline" onClick={() => void choose()}><FolderOpen aria-hidden="true" />Choose file</Button>}
        </div>
        <p id={`${id}-hint`} className={HINT}>
          {hasPickerFailed ? 'The file picker did not open. Type the path of the file instead.'
            : 'A .db, .sqlite, or .sqlite3 file on this computer. The file is the database, so there is nothing else to choose.'}
        </p>
      </Field>
      {isEdited && <TextField label="Connection name" placeholder={automaticName(draft)} value={draft.name} onChange={name => onChange({ ...draft, name })} />}
    </div>
  );
}
