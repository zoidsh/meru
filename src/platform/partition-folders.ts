import { realpath, rm } from "node:fs/promises";
import path from "node:path";

import { isFolderName, isPartitionFolder } from "#core/partition-folders.ts";

import { RETRIES } from "./user-data-files.ts";

export type PartitionFolderRemoval = "deleted" | "missing" | "refused";

/** The folders profiles' sessions keep under the user data folder's `Partitions`. */
export interface PartitionFolders {
  /**
   * Deletes the folder `name` with all it holds; `refused`, touching nothing,
   * for a name no partition of Meru's has, or one whose real path is not
   * directly inside `Partitions`, as through a link. Rejects when it will
   * not go.
   */
  remove: (name: string) => Promise<PartitionFolderRemoval>;
}

const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

export const createPartitionFolders = (
  userDataPath: string
): PartitionFolders => ({
  remove: async (name) => {
    if (!isFolderName(name)) {
      return "refused";
    }

    let partitions: string;
    let folder: string;

    try {
      partitions = await realpath(path.join(userDataPath, "Partitions"));
      folder = await realpath(path.join(partitions, name));
    } catch (error) {
      if (isMissing(error)) {
        return "missing";
      }

      throw error;
    }

    if (!isPartitionFolder({ partitions, folder, name, separator: path.sep })) {
      return "refused";
    }

    // `rm` removes a link inside the folder, never what it points to.
    await rm(folder, { recursive: true, force: true, ...RETRIES });

    return "deleted";
  },
});
