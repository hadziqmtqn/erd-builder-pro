interface AccountForm {
  type: string;
  name: string;
  host: string;
  erdName?: string;
  /** `none` while no Project is chosen. */
  projectId?: string;
}

/**
 * Whether the database account form cannot be saved yet. For a new SQLite account the same step creates its DB Client,
 * and the server refuses a new file without a Project, after the account was already made (BUG-137).
 */
export function missingForAccount(form: AccountForm, isEditing: boolean): boolean {
  if (!form.name.trim()) return true;
  if (form.type !== 'sqlite') return false;
  if (!form.host.trim()) return true;
  return !isEditing && (!form.erdName?.trim() || !form.projectId || form.projectId === 'none');
}
