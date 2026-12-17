import { t } from "@lingui/core/macro";
import { noop } from "es-toolkit";

import type { Log } from "#core/log.ts";
import { decideNotification, momentOf } from "#core/notification-gate.ts";
import type { QuietWindow } from "#core/notification-gate.ts";
import type { DownloadNotificationClick } from "#core/settings.ts";
import type { DoNotDisturb } from "#core/state.ts";

import type { EndedDownload } from "./downloads.ts";
import type { SoundingNotifier } from "./notification-sounds.ts";

export interface DownloadNotificationsDeps {
  /** Shared with every other kind, so their sounds keep one quiet period. */
  notifier: SoundingNotifier;
  isMacOS: boolean;
  /** Download notifications' switch, read as each download ends. */
  enabled: () => boolean;
  /** What a finished download's click or button does, read as it ends. */
  click: () => DownloadNotificationClick;
  /** The profile's own, else the app's; the app's for a download of no profile. */
  quietHours: (profileId: string | undefined) => readonly QuietWindow[];
  /** As the state holds it; one that has ended holds nothing. */
  doNotDisturb: () => DoNotDisturb | undefined;
  now: () => Date;
  /** Shows the finished download's file in its folder. */
  showInFolder: (id: string) => void;
  /** Opens the finished download's file in its default app. */
  openFile: (id: string) => void;
  /** Shows the Downloads card, its window brought forward. */
  showList: () => void;
  log: Log;
}

/**
 * Tells of each download that finished, "Downloaded" and its name, choosing
 * which shows the file in its folder or opens it, as the setting says, and
 * of each that failed, which shows the list; one cancelled tells nothing. Each plays the sound of every
 * notification that is not new mail. The switch, the download's profile's
 * quiet hours and Do Not Disturb hold both, sound and all.
 */
export const createDownloadNotifications = ({
  notifier,
  isMacOS,
  enabled,
  click,
  quietHours,
  doNotDisturb,
  now,
  showInFolder,
  openFile,
  showList,
  log,
}: DownloadNotificationsDeps) => ({
  ended: ({ id, fileName, end, profileId }: EndedDownload) => {
    if (end === "cancelled") {
      return;
    }

    const decision = decideNotification({
      kind: "download",
      notifications: enabled(),
      quietHours: quietHours(profileId),
      doNotDisturb: doNotDisturb(),
      now: momentOf(now()),
    });

    if (!decision.show) {
      log("download-notification-held", { reason: decision.reason });

      return;
    }

    if (end === "failed") {
      notifier.show(
        {
          title: t({
            message: "Download failed",
            comment:
              "Title of the system notification when a download stops before it is done; the file's name is its text",
          }),
          body: fileName,
        },
        { onClick: showList, onGone: noop },
        { role: "other" }
      );

      return;
    }

    const opensFile = click() === "openFile";
    const act = () => {
      if (opensFile) {
        openFile(id);
      } else {
        showInFolder(id);
      }
    };
    let button: string;

    if (opensFile) {
      button = t({
        message: "Open",
        comment:
          "Button on the system notification of a finished download that opens the file in its default app",
      });
    } else if (isMacOS) {
      button = t({
        message: "Show in Finder",
        comment:
          "Button on the macOS notification of a finished download that shows the file in Finder",
      });
    } else {
      button = t({
        message: "Show in folder",
        comment:
          "Button on the Windows and Linux notification of a finished download that shows the file in its folder",
      });
    }

    notifier.show(
      {
        title: t({
          message: `Downloaded ${fileName}`,
          comment:
            "Title of the system notification when a download is done; {fileName} is the file's name",
        }),
        body: "",
        actions: [button],
      },
      { onClick: act, onAction: act, onGone: noop },
      { role: "other" }
    );
  },
});
