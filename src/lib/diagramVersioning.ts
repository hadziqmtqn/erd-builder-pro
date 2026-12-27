/**
 * Diagram version management for optimistic locking
 * Prevents race conditions between concurrent saves
 */

const VERSION_STORAGE_KEY = 'diagram_versions';

export interface DiagramVersion {
  diagramId: number | string;
  version: number;
  timestamp: number;
  /** Versions made by this browser's own renames; see `followRenames`. */
  renames?: number[];
}

const MAX_RENAMES = 20;

/**
 * Get cached version for a diagram
 */
export async function getCachedDiagramVersion(diagramId: number | string): Promise<number | null> {
  try {
    const stored = localStorage.getItem(VERSION_STORAGE_KEY);
    if (!stored) return null;
    
    const versions: DiagramVersion[] = JSON.parse(stored);
    const versionInfo = versions.find(v => String(v.diagramId) === String(diagramId));
    
    return versionInfo?.version ?? null;
  } catch (err) {
    console.warn('Failed to get cached version:', err);
    return null;
  }
}

/**
 * Update cached version after successful save
 */
export async function updateCachedDiagramVersion(
  diagramId: number | string,
  newVersion: number,
  rename = false,
): Promise<void> {
  try {
    let versions: DiagramVersion[] = [];
    const stored = localStorage.getItem(VERSION_STORAGE_KEY);
    if (stored) {
      versions = JSON.parse(stored);
    }
    
    const renames = versions.find(v => String(v.diagramId) === String(diagramId))?.renames ?? [];
    // Remove old version for this diagram
    versions = versions.filter(v => String(v.diagramId) !== String(diagramId));
    
    // Add new version
    versions.push({
      diagramId,
      version: newVersion,
      timestamp: Date.now(),
      renames: rename ? [...renames, newVersion].slice(-MAX_RENAMES) : renames,
    });
    
    // Keep only last 100 versions
    if (versions.length > 100) {
      versions = versions.slice(-100);
    }
    
    localStorage.setItem(VERSION_STORAGE_KEY, JSON.stringify(versions));
  } catch (err) {
    console.warn('Failed to update cached version:', err);
  }
}

/**
 * Clear version cache for a diagram (e.g., on conflict)
 */
export async function clearCachedDiagramVersion(diagramId: number | string): Promise<void> {
  try {
    const stored = localStorage.getItem(VERSION_STORAGE_KEY);
    if (!stored) return;
    
    let versions: DiagramVersion[] = JSON.parse(stored);
    versions = versions.filter(v => String(v.diagramId) !== String(diagramId));
    
    localStorage.setItem(VERSION_STORAGE_KEY, JSON.stringify(versions));
  } catch (err) {
    console.warn('Failed to clear cached version:', err);
  }
}

/**
 * A rename raises the version by one and leaves the content as it was, so content based on the version just before this
 * browser's own rename is still up to date. Any other version in between is someone else's save and stops here.
 */
export async function followRenames(diagramId: number | string, version: number): Promise<number> {
  try {
    const versions: DiagramVersion[] = JSON.parse(localStorage.getItem(VERSION_STORAGE_KEY) ?? '[]');
    const renames = versions.find(v => String(v.diagramId) === String(diagramId))?.renames ?? [];
    while (renames.includes(version + 1)) version++;
  } catch { /* unreadable: the save is checked against the older version */ }
  return version;
}

/** ERD versions are cached by plain id (legacy); every other document type is prefixed so ids never collide. */
export function documentVersionKey(draftType: string, id: number | string): string {
  return draftType === 'erd' ? String(id) : `${draftType}:${id}`;
}
