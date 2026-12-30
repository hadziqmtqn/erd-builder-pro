export type LibraryUsage = { in_use?: boolean; documents?: { title: string; is_deleted: boolean }[] };

/**
 * Why an image cannot be deleted from the Library, or null when nothing uses it. The server names only files of the
 * active workspace; without a name it does not say whether an older version or a file elsewhere uses the image.
 */
export function libraryUsageMessage(usage: LibraryUsage): string | null {
  if (usage.documents?.length) {
    const names = usage.documents.map((doc) => doc.title + (doc.is_deleted ? " (in Trash)" : "")).join(", ");
    return `This image is still used by: ${names}. Remove it from those documents first.`;
  }
  if (!usage.in_use) return null;
  return "This image is still in use, so it cannot be deleted. It may be in an older version of a file, or in a file that you cannot open from this workspace.";
}
