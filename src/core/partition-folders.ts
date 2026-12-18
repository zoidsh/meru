/**
 * Electron names a partition's folder after its name lowercased and
 * URL-escaped, but leaves `/` and `..` as they are, so `persist:x/y` sits
 * two levels down and `persist:..` is the user data folder itself (Electron
 * 45.2.3). Only a name that is its own folder name, as `crypto.randomUUID`'s
 * ids are, is ever deleted.
 */
const FOLDER_NAME = /^[a-z0-9-]{1,64}$/u;

/** The folder under `Partitions` that the profile's session alone uses, if Meru may delete it. */
export const partitionFolderName = (profileId: string) =>
  FOLDER_NAME.test(profileId) ? profileId : undefined;

/**
 * Whether `folder`, a real path with every link resolved, is `name` directly
 * inside `partitions`, the real path of the `Partitions` folder.
 */
export const isPartitionFolder = ({
  partitions,
  folder,
  name,
  separator,
}: {
  partitions: string;
  folder: string;
  name: string;
  separator: string;
}) =>
  partitionFolderName(name) === name &&
  partitions !== "" &&
  folder === `${partitions}${separator}${name}`;
