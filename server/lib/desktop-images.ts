import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { isDesktopMode, R2_BUCKET_NAME, s3Client } from "./config.js";
import { logger } from "./logger.js";
import { prisma } from "./prisma.js";
import { getStorageClientForUser } from "./storage.js";

/**
 * Deletes the images of a file that was deleted for good. Desktop and CLI own their bucket and share nothing, so they
 * do it at once; PostgreSQL modes leave objects to background cleanup, because other documents may still use them
 * (CLD-010 S0). An image that cannot be deleted is logged and never keeps the file.
 */
export async function deleteDesktopImages(userId: string, keys: string[]): Promise<void> {
  if (!isDesktopMode() || keys.length === 0) return;
  const own = await getStorageClientForUser(userId, prisma);
  const client = own?.client ?? s3Client;
  const bucket = own?.bucketName ?? R2_BUCKET_NAME;
  if (!client || !bucket) return;
  await Promise.all(keys.map((key) =>
    client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
      .catch((err: unknown) => logger.error({ err }, "Failed to delete an image from storage"))));
}
