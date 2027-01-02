export type FileSort = "created" | "updated";

/** The order of a file list: the newest file first, or the one that changed last. */
export const fileOrder = (sort: FileSort = "created") => sort === "updated"
  ? [{ updatedAt: { sort: "desc" as const, nulls: "last" as const } }, { id: "desc" as const }]
  : { createdAt: "desc" as const };
