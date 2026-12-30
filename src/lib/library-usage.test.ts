import { describe, expect, it } from "vitest";

import { libraryUsageMessage } from "./library-usage";

describe("libraryUsageMessage", () => {
  it("names the files the server sent and marks the ones in the Trash", () => {
    expect(libraryUsageMessage({ in_use: true, documents: [{ title: "Spec", is_deleted: false }, { title: "Sketch", is_deleted: true }] }))
      .toBe("This image is still used by: Spec, Sketch (in Trash). Remove it from those documents first.");
  });

  it("explains an image that is in use without a file to name", () => {
    expect(libraryUsageMessage({ in_use: true, documents: [] })).toMatch(/still in use, so it cannot be deleted/);
  });

  it("says nothing about an image that is not used, or when the answer could not be read", () => {
    expect(libraryUsageMessage({ in_use: false, documents: [] })).toBeNull();
    expect(libraryUsageMessage({})).toBeNull();
  });
});
