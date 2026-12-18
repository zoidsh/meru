/**
 * Electron names a partition's folder after its name lowercased and
 * URL-escaped, but leaves `/` and `..` as they are, so `persist:x/y` sits
 * two levels down and `persist:..` is the user data folder itself (Electron
 * 45.2.3); and a filesystem may give `work/`, `./work` or `work.` the folder
 * `work`. Only a name that is its own folder name, as `crypto.randomUUID`'s
 * ids are, is ever deleted.
 */
const FOLDER_NAME = /^[a-z0-9-]{1,64}$/u;

/** Whether the profile's folder under `Partitions` is named its id, and Meru may delete it. */
export const isFolderName = (profileId: string) => FOLDER_NAME.test(profileId);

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
}) => folder === `${partitions}${separator}${name}`;
