/** The class Windows' choice for `mailto` names when the person chose Meru. */
export const MAILTO_PROG_ID = "Meru.mailto";

/**
 * The class Windows' choice for `http` and `https` names when the person
 * chose Meru. v3's name, which a v3 user's choice of Meru as their browser
 * still names after the upgrade.
 */
export const BROWSER_PROG_ID = "Meru.url";

/**
 * Windows 11 22H2, from which Default apps opens at an app's own page;
 * earlier builds get the list of every app.
 */
const APP_PAGE_BUILD = 22_621;

// A `.reg` string escapes only `\` and `"`, as JSON does; JSON's other
// escapes are for control characters, which no Windows path can hold.
const regString = (value: string) => JSON.stringify(value);

/**
 * The per-user keys that make the executable at `executablePath` one of the
 * apps Default apps offers for `mailto`, `http` and `https`, and the one that
 * opens `meru:` links, as a `.reg` file for `reg import`: the `Meru.mailto`
 * class that opens an email link, `Clients\Mail\Meru` with its capabilities
 * and their one URL association, the `Meru.url` class that opens a web link,
 * `Clients\StartMenuInternet\Meru` with its capabilities and their two,
 * Meru's two entries under `RegisteredApplications`, and the `meru` scheme's
 * class, which electron-builder writes only on macOS and Linux. The browser's
 * key and value names are v3's, which wrote the same at each launch, so an
 * upgraded install's keys are overwritten rather than doubled. Importing it
 * again changes nothing.
 */
export const windowsLinkRegistration = (executablePath: string) => {
  const icon = regString(`${executablePath},0`);
  const openLink = regString(`"${executablePath}" "%1"`);
  const open = regString(`"${executablePath}"`);

  return [
    "Windows Registry Editor Version 5.00",
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\Meru.mailto]`,
    '@="Meru Email Link"',
    '"FriendlyTypeName"="Meru Email Link"',
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\Meru.mailto\DefaultIcon]`,
    `@=${icon}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\Meru.mailto\shell\open\command]`,
    `@=${openLink}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\Mail\Meru]`,
    '@="Meru"',
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\Mail\Meru\shell\open\command]`,
    `@=${open}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\Mail\Meru\Capabilities]`,
    '"ApplicationName"="Meru"',
    '"ApplicationDescription"="The Gmail experience you deserve"',
    `"ApplicationIcon"=${icon}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\Mail\Meru\Capabilities\URLAssociations]`,
    `"mailto"="${MAILTO_PROG_ID}"`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\Meru.url]`,
    '@="Meru Web Link"',
    '"FriendlyTypeName"="Meru Web Link"',
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\Meru.url\DefaultIcon]`,
    `@=${icon}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\Meru.url\shell\open\command]`,
    `@=${openLink}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\StartMenuInternet\Meru]`,
    '@="Meru"',
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\StartMenuInternet\Meru\DefaultIcon]`,
    `@=${icon}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\StartMenuInternet\Meru\shell\open\command]`,
    `@=${open}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\StartMenuInternet\Meru\Capabilities]`,
    '"ApplicationName"="Meru"',
    '"ApplicationDescription"="The Gmail experience you deserve"',
    `"ApplicationIcon"=${icon}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\StartMenuInternet\Meru\Capabilities\StartMenu]`,
    '"StartMenuInternet"="Meru"',
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Clients\StartMenuInternet\Meru\Capabilities\URLAssociations]`,
    `"http"="${BROWSER_PROG_ID}"`,
    `"https"="${BROWSER_PROG_ID}"`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\RegisteredApplications]`,
    String.raw`"Meru"="Software\\Clients\\Mail\\Meru\\Capabilities"`,
    String.raw`"${BROWSER_PROG_ID}"="Software\\Clients\\StartMenuInternet\\Meru\\Capabilities"`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\meru]`,
    '@="URL:Meru Link"',
    '"URL Protocol"=""',
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\meru\DefaultIcon]`,
    `@=${icon}`,
    "",
    String.raw`[HKEY_CURRENT_USER\Software\Classes\meru\shell\open\command]`,
    `@=${openLink}`,
    "",
  ].join("\r\n");
};

const PROG_ID_VALUE = "ProgId";
const STRING_TYPE = "REG_SZ";

/**
 * Every `ProgId` string in what `reg query /s` prints, a line of name, type
 * and data per value, the subkeys searched too. Only that value's name is
 * read: a key's unnamed value prints in the system's language with a
 * translated "not set" as its data, which must never pass for a choice.
 */
export const choiceProgIds = (output: string) =>
  output.split(/\r?\n/u).flatMap((line) => {
    const [name, type, ...data] = line.trim().split(/\s+/u);

    return name === PROG_ID_VALUE && type === STRING_TYPE && data.length > 0
      ? [data.join(" ")]
      : [];
  });

/**
 * Whether the person chose Meru's class `progId` for a scheme, from `reg
 * query` of its `UserChoiceLatest` and of its `UserChoice`. Where both hold a
 * choice they can disagree, and the newer key is the one Windows acts on.
 */
export const choseMeru = (progId: string, latest: string, legacy: string) => {
  const newer = choiceProgIds(latest);

  return (newer.length > 0 ? newer : choiceProgIds(legacy)).includes(progId);
};

/** Default apps, at Meru's own page where the build has one. */
export const defaultAppsUrl = (osRelease: string) =>
  Number(osRelease.split(".")[2]) >= APP_PAGE_BUILD
    ? "ms-settings:defaultapps?registeredAppUser=Meru"
    : "ms-settings:defaultapps";
