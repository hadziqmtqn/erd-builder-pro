import { logger } from "./logger.js";

/**
 * Stops the server once the Desktop app that started it is gone (BUG-141). The app holds the other end of stdin, so
 * stdin ends however the app ended. The Windows updater, for one, ends the app without stopping the server, which then
 * kept port 3099 and left the new version without a server.
 */
export function exitWithApp(stdin: NodeJS.ReadableStream = process.stdin): void {
  const stop = () => {
    logger.info("The app that started this server is gone; stopping");
    process.exit(0);
  };
  stdin.once("end", stop);
  stdin.once("error", stop);
  stdin.resume();
}
