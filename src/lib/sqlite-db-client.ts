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

/** The open Project, or `none` when the form does not offer it (still loading, or in the Trash). */
export function preselectedProject(defaultProjectId: string | null | undefined, projects: { id: number | string }[]): string {
  return defaultProjectId && projects.some(project => String(project.id) === defaultProjectId) ? defaultProjectId : 'none';
}

interface DbClientSteps {
  createCatalog: () => Promise<{ id: number } | null>;
  importCatalog: (catalogId: number) => Promise<{ dbClient?: { uid?: string } } | null>;
  /** Whether the account is really gone. */
  deleteAccount: () => Promise<boolean>;
}

/**
 * Makes the DB Client of a SQLite account that was created a moment ago. When that fails, the account goes again:
 * Edit changes only the account, not the file its database points to, so nobody could repair it (BUG-137).
 */
export async function addSqliteDbClient(steps: DbClientSteps): Promise<{ uid: string } | { accountRemoved: boolean }> {
  const catalog = await steps.createCatalog();
  const uid = catalog && (await steps.importCatalog(catalog.id))?.dbClient?.uid;
  return uid ? { uid } : { accountRemoved: await steps.deleteAccount() };
}
