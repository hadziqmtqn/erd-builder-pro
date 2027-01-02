import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogBody,
  DialogFooter,
  DialogClose,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { SearchableSelect } from '@/components/SearchableSelect';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { FileUp, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import type { DbAccountFormData, DbEnvironment, DbSafeMode, DbSslMode, DbType, TestResult, DbAccount } from '@/hooks/useConnections';
import { missingForAccount, preselectedProject } from '@/lib/sqlite-db-client';
import { ConnectionSecurityFields } from './ConnectionSecurityFields';

const DB_OPTIONS: { value: DbType; label: string; defaultPort: number }[] = [
  { value: 'postgresql', label: 'PostgreSQL', defaultPort: 5432 },
  { value: 'mysql', label: 'MySQL', defaultPort: 3306 },
  { value: 'sqlite', label: 'SQLite', defaultPort: 0 },
];

interface ConnectionFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing?: DbAccount | null;
  onSave: (data: DbAccountFormData) => Promise<DbAccount | null>;
  onTest: (data: DbAccountFormData) => Promise<TestResult>;
  getDefaultPort: (type: DbType) => number;
  projects?: any[];
  /** Project preselected for a new SQLite DB Client. */
  defaultProjectId?: string | null;
}

export function ConnectionForm({
  open,
  onOpenChange,
  editing,
  onSave,
  onTest,
  getDefaultPort,
  projects = [],
  defaultProjectId,
}: ConnectionFormProps) {
  const [type, setType] = useState<DbType>(editing?.type || 'postgresql');
  const [name, setName] = useState(editing?.name || '');
  const [host, setHost] = useState(editing?.host || '');
  const [port, setPort] = useState(String(editing?.port ?? getDefaultPort(type)));
  const [user, setUser] = useState(editing?.user || '');
  const [password, setPassword] = useState('');
  const [removesPassword, setRemovesPassword] = useState(false);
  const [environment, setEnvironment] = useState<DbEnvironment>(editing?.environment || 'development');
  const [safeMode, setSafeMode] = useState<DbSafeMode>(editing?.safeMode || 'protected');
  const [sslMode, setSslMode] = useState<DbSslMode>(editing?.sslMode || 'disable');
  const [sslCa, setSslCa] = useState(editing?.sslCa || '');
  const [sslCert, setSslCert] = useState(editing?.sslCert || '');
  const [sslKey, setSslKey] = useState(editing?.sslKey || '');
  const [queryTimeoutMs, setQueryTimeoutMs] = useState(String(editing?.queryTimeoutMs || 30000));
  const [erdName, setErdName] = useState('');
  // Not set when the form opens: the Projects can load later, and that must not empty the form.
  const [chosenProjectId, setChosenProjectId] = useState<string | null>(null);
  const selectedProjectId = chosenProjectId ?? preselectedProject(defaultProjectId, projects);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const isEditing = !!editing;
  const hasSavedPassword = !!editing?.password;

  useEffect(() => {
    if (open) {
      setChosenProjectId(null);
      if (editing) {
        setType(editing.type);
        setName(editing.name);
        setHost(editing.host || '');
        setPort(String(editing.port ?? getDefaultPort(editing.type)));
        setUser(editing.user || '');
        setPassword('');
        setEnvironment(editing.environment || 'development');
        setSafeMode(editing.safeMode || 'protected');
        setSslMode(editing.sslMode || 'disable');
        setSslCa(editing.sslCa || '');
        setSslCert(editing.sslCert || '');
        setSslKey(editing.sslKey || '');
        setQueryTimeoutMs(String(editing.queryTimeoutMs || 30000));
        setErdName('');
      } else {
        setType('postgresql');
        setName('');
        setHost('localhost');
        setPort('5432');
        setUser('postgres');
        setPassword('');
        setEnvironment('development');
        setSafeMode('protected');
        setSslMode('disable');
        setSslCa(''); setSslCert(''); setSslKey(''); setQueryTimeoutMs('30000');
        setErdName('');
      }
      setRemovesPassword(false);
      setTestResult(null);
    }
  }, [open, editing, getDefaultPort]);

  const handleTypeChange = (val: string | null) => {
    if (!val) return;
    const t = val as DbType;
    setType(t);
    setPort(String(getDefaultPort(t)));
    if (t === 'sqlite') {
      setHost('');
      setUser('');
      setPassword('');
      setErdName(name);
    } else if (!host) {
      setHost('localhost');
    }
    setTestResult(null);
  };

  const buildFormData = (): DbAccountFormData => ({
    name,
    type,
    host,
    port: Number(port),
    user,
    password: type === 'sqlite' || (removesPassword && !password) ? null : password,
    database: type === 'sqlite' ? host : undefined,
    erdName: type === 'sqlite' ? erdName : undefined,
    projectId: type === 'sqlite' ? selectedProjectId : undefined,
    environment,
    safeMode,
    sslMode,
    sslCa: sslCa || undefined,
    sslCert: sslCert || undefined,
    sslKey: sslKey || undefined,
    queryTimeoutMs: Number(queryTimeoutMs) || 30000,
  });

  const pickSqliteFile = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        multiple: false,
        filters: [{ name: 'SQLite database', extensions: ['db', 'sqlite', 'sqlite3'] }],
      });
      if (typeof selected === 'string') {
        setHost(selected);
        if (!name.trim()) setName(selected.split(/[\\/]/).pop()?.replace(/\.(db|sqlite3?|sqlite)$/i, '') || 'SQLite database');
        if (!erdName.trim()) setErdName(selected.split(/[\\/]/).pop()?.replace(/\.(db|sqlite3?|sqlite)$/i, '') || 'SQLite ERD');
      }
    } catch {
      setTestResult({ success: false, message: 'File picker is unavailable. Enter the SQLite file path manually.' });
    }
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    const result = await onTest(buildFormData());
    setTestResult(result);
    setIsTesting(false);
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    setIsSaving(true);
    const result = await onSave(buildFormData());
    setIsSaving(false);
    if (result) {
      onOpenChange(false);
    }
  };

  const isSqlite = type === 'sqlite';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Edit Server Account' : 'New Server Account'}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {/* Type */}
          <Field>
            <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
              Database Type
            </FieldLabel>
            <Select value={type} onValueChange={handleTypeChange}>
              <SelectTrigger aria-label="Database type" className="h-8.5">
                <SelectValue>
                  {DB_OPTIONS.find(o => o.value === type)?.label || type}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DB_OPTIONS.map(opt => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {/* Name */}
          <Field>
            <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
              Server Name
            </FieldLabel>
            <Input
              aria-label="Server name"
              className="h-8.5"
              placeholder="My Production DB"
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </Field>

          {/* Host + Port (hidden for SQLite) */}
          {isSqlite ? (
            <Field>
              <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
                SQLite File Path
              </FieldLabel>
              <div className="flex gap-2">
                <Input
                  aria-label="SQLite file path"
                  className="h-8.5"
                  placeholder="/path/to/database.sqlite"
                  value={host}
                  onChange={e => setHost(e.target.value)}
                />
                <Button type="button" variant="outline" className="h-8.5 shrink-0" onClick={pickSqliteFile}>
                  <FileUp className="mr-1.5 h-3.5 w-3.5" />
                  Choose
                </Button>
              </div>
            </Field>
          ) : (
            <div className="grid grid-cols-3 gap-3">
              <Field className="col-span-2">
                <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
                  Host
                </FieldLabel>
                <Input
                  aria-label="Host"
                  className="h-8.5"
                  placeholder="localhost"
                  value={host}
                  onChange={e => setHost(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
                  Port
                </FieldLabel>
                <Input
                  aria-label="Port"
                  className="h-8.5"
                  type="number"
                  value={port}
                  onChange={e => setPort(e.target.value)}
                />
              </Field>
            </div>
          )}

          {/* User + Password (hidden for SQLite) */}
          {!isSqlite && (
            <div className="grid grid-cols-2 items-start gap-3">
              <Field>
                <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
                  User
                </FieldLabel>
                <Input
                  aria-label="User"
                  className="h-8.5"
                  placeholder={type === 'postgresql' ? 'postgres' : 'root'}
                  value={user}
                  onChange={e => setUser(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
                  Password
                </FieldLabel>
                <Input
                  aria-label="Password"
                  className="h-8.5"
                  type="password"
                  placeholder={removesPassword ? '(none)' : hasSavedPassword ? '(saved)' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
                {hasSavedPassword && !password && (
                  <Button type="button" variant="link" size="xs" className="h-auto justify-start px-1" onClick={() => setRemovesPassword(removes => !removes)}>
                    {removesPassword ? 'Keep saved password' : 'Remove saved password'}
                  </Button>
                )}
              </Field>
            </div>
          )}

          {!isSqlite && <ConnectionSecurityFields environment={environment} safeMode={safeMode} sslMode={sslMode} sslCa={sslCa} sslCert={sslCert} sslKey={sslKey} queryTimeoutMs={queryTimeoutMs} onEnvironmentChange={setEnvironment} onSafeModeChange={setSafeMode} onSslModeChange={setSslMode} onSslCaChange={setSslCa} onSslCertChange={setSslCert} onSslKeyChange={setSslKey} onQueryTimeoutChange={setQueryTimeoutMs} />}

          {isSqlite && !isEditing && (
            <>
              <Field>
                <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
                  ERD New Name
                </FieldLabel>
                <Input
                  aria-label="ERD name"
                  className="h-8.5"
                  placeholder="SQLite ERD name"
                  value={erdName}
                  onChange={e => setErdName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel className="text-xs font-bold uppercase text-muted-foreground px-1">
                  Project
                </FieldLabel>
                <SearchableSelect
                  aria-label="Project"
                  value={selectedProjectId}
                  onChange={setChosenProjectId}
                  items={projects}
                  placeholder="Select project"
                  searchPlaceholder="Search project..."
                  emptyMessage="No project found"
                  getItemValue={(project) => String(project.id)}
                  getItemLabel={(project) => project.name}
                  filterItem={(project, q) => project.name.toLowerCase().includes(q.toLowerCase())}
                  className="h-8.5 text-sm"
                />
              </Field>
            </>
          )}

          {/* Test result */}
          {testResult && (
            <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
              testResult.success
                ? 'border-success/30 bg-success/5 text-success'
                : 'border-destructive/30 bg-destructive/5 text-destructive'
            }`}>
              {testResult.success ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}
        </DialogBody>
        <DialogFooter className="gap-2">
          <Button variant="outline" className="h-8.5" onClick={handleTest} disabled={isTesting}>
            {isTesting ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : null}
            Test Connection
          </Button>
          <DialogClose render={<Button variant="ghost" className="h-8.5" />}>
            Cancel
          </DialogClose>
          <Button
            className="h-8.5 px-6"
            disabled={missingForAccount({ type, name, host, erdName, projectId: selectedProjectId }, isEditing) || isSaving}
            onClick={handleSave}
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : null}
            {isEditing ? 'Save' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
