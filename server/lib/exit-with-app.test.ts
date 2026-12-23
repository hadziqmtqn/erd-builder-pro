import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exitWithApp } from "./exit-with-app.js";

describe("exitWithApp", () => {
  let exit: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  });
  afterEach(() => {
    exit.mockRestore();
  });

  it("keeps running while the app holds the pipe, and stops when it closes", async () => {
    const stdin = new PassThrough();
    exitWithApp(stdin);

    stdin.write("ignored");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(exit).not.toHaveBeenCalled();

    stdin.end();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(0));
  });

  it("stops when the pipe breaks", async () => {
    const stdin = new PassThrough();
    exitWithApp(stdin);

    stdin.destroy(new Error("EPIPE"));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(0));
  });
});
