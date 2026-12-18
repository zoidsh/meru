/** Every build that is not a release, whatever its version. */
export const DEV_IDENTITY = {
  productName: "Meru Dev",
  appId: "sh.zoid.meru.dev",
} as const;

const RELEASE_IDENTITY = { productName: "Meru", appId: "sh.zoid.meru" };

/**
 * Whether a build of this id is the installed Meru, a release or a beta: the
 * only build that may change what the system does for Meru, as its login item.
 */
export const isReleaseAppId = (appId: string) =>
  appId === RELEASE_IDENTITY.appId;

const isDevVersion = (version: string) =>
  /^\d+\.\d+\.\d+-dev(?:[.+]|$)/iu.test(version);

/**
 * The name and id a build is known by. The name is the folder Electron keeps
 * user data in by default, so a development build never opens an installed
 * Meru's profiles; the id is the macOS bundle id and Windows AppUserModelId,
 * so the system never takes a development build for the installed Meru or
 * hands it Meru's links and mail. A beta is a release: it shares the
 * installed Meru's data, which the in-place upgrade from v3 depends on.
 */
export const appIdentity = ({
  version,
  isRelease,
}: {
  version: string;
  isRelease: boolean;
}) => (isRelease && !isDevVersion(version) ? RELEASE_IDENTITY : DEV_IDENTITY);

/**
 * Linux's window icon, a file beside main's bundle: one for every build, as
 * `build/icons` holds no development build's own.
 */
export const WINDOW_ICON = "icon.png";
