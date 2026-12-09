import path from "node:path";

import type { Log } from "#core/log.ts";
import { isNotificationSound } from "#core/sounds.ts";
import { nodeBinaryFiles } from "#platform/binary-files.ts";
import { createCommandRunner } from "#platform/command-runner.ts";

import type { Profiles } from "../profiles.ts";
import type { SettingsStore } from "../settings.ts";
import {
  createSoundFiles,
  grantAppPackagesRead,
  windowsSoundFileNaming,
} from "../sound-files.ts";
import type { SoundFiles, WantedSound } from "../sound-files.ts";

/** The folder in the user data the Windows toast's sounds are kept in. */
export const SOUND_FILES_FOLDER = "notification-sounds";

const SOUND_SETTINGS = [
  "notificationSound",
  "otherNotificationSound",
  "notificationSoundVolume",
] as const;

/**
 * Each of Meru's sounds a notification may play now, at the volume: the
 * app's and each profile's new mail sound and the other notifications', as
 * the run reads them, so a sound Meru Pro gates reads as its free one.
 */
export const wantedSounds = (
  settings: Pick<SettingsStore, "get">,
  profiles: { get: () => { profiles: readonly { id: string }[] } }
): WantedSound[] => {
  const volume = settings.get("notificationSoundVolume");
  const choices = [
    settings.get("notificationSound"),
    ...profiles
      .get()
      .profiles.map(({ id }) => settings.get("notificationSound", id)),
    settings.get("otherNotificationSound"),
  ];

  return choices
    .filter((choice) => isNotificationSound(choice))
    .map((sound) => ({ sound, volume }));
};

/**
 * The files Windows plays with a toast, so its Do Not Disturb silences
 * Meru's sound: kept for each sound and volume the settings name, at launch
 * and after each change, and the unused removed at launch. None under the
 * background flag or in the suite's build, which write and play nothing,
 * nor on another system.
 */
export const wireSoundFiles = ({
  userDataPath,
  background,
  settings,
  profiles,
  log,
}: {
  userDataPath: string;
  background: boolean;
  settings: Pick<SettingsStore, "get" | "onChange">;
  profiles: Pick<Profiles, "get">;
  log: Log;
}): SoundFiles | undefined => {
  if (MERU_E2E_BUILD || background || process.platform !== "win32") {
    return undefined;
  }

  const keeper = createSoundFiles({
    folder: path.join(userDataPath, SOUND_FILES_FOLDER),
    files: nodeBinaryFiles,
    source: (sound) =>
      nodeBinaryFiles.read(
        // The shell's own copy, which the build puts beside its page.
        path.join(import.meta.dirname, "shell", "sounds", `${sound}.wav`)
      ),
    naming: windowsSoundFileNaming,
    grant: grantAppPackagesRead(
      createCommandRunner(),
      process.env.SystemRoot ?? "C:\\Windows"
    ),
    log,
  });

  const wanted = () => wantedSounds(settings, profiles);

  void keeper.keep(wanted());
  void keeper.removeUnused();

  for (const key of SOUND_SETTINGS) {
    settings.onChange(key, () => {
      void keeper.keep(wanted());
    });
  }

  return keeper;
};
