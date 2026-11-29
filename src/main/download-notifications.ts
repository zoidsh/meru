import { t } from "@lingui/core/macro";
import { noop } from "es-toolkit";

import type { Log } from "#core/log.ts";
import { decideNotification, momentOf } from "#core/notification-gate.ts";
import type { QuietWindow } from "#core/notification-gate.ts";
import type { DoNotDisturb } from "#core/state.ts";

import type { EndedDownload } from "./downloads.ts";
import type { SoundingNotifier } from "./notification-sounds.ts";

export interface DownloadNotificationsDeps {
  /** Shared with every other kind, so their sounds keep one quiet period. */
  notifier: SoundingNotifier;
  isMacOS: boolean;
  /** Download notifications' switch, read as each download ends. */
  enabled: () => boolean;
  quietHours: () => readonly QuietWindow[];
  /** As the state holds it; one that has ended holds nothing. */
  doNotDisturb: () => DoNotDisturb | undefined;
  now: () => Date;
  /** Shows the finished download's file in its folder. */
  showInFolder: (id: string) => void;
  /** Shows the Downloads card, its window brought forward. */
  showList: () => void;
  log: Log;
}

/**
 * Tells of each download that finished, "Downloaded" and its name, choosing
 * which shows the file in its folder, and of each that failed, which shows
 * the list; one cancelled tells nothing. Each plays the sound of every
 * notification that is not new mail. The switch, quiet hours and Do Not
 * Disturb hold both, sound and all.
 */
export const createDownloadNotifications = ({
  notifier,
  isMacOS,
  enabled,
  quietHours,
  doNotDisturb,
  now,
  showInFolder,
  showList,
  log,
}: DownloadNotificationsDeps) => ({
  ended: ({ id, fileName, end }: EndedDownload) => {
    if (end === "cancelled") {
      return;
    }

    const decision = decideNotification({
      kind: "download",
      notifications: enabled(),
      quietHours: quietHours(),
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

    const show = () => {
      showInFolder(id);
    };

    notifier.show(
      {
        title: t({
          message: `Downloaded ${fileName}`,
          comment:
            "Title of the system notification when a download is done; {fileName} is the file's name",
        }),
        body: "",
        actions: [
          isMacOS
            ? t({
                message: "Show in Finder",
                comment:
                  "Button on the macOS notification of a finished download that shows the file in Finder",
              })
            : t({
                message: "Show in folder",
                comment:
                  "Button on the Windows and Linux notification of a finished download that shows the file in its folder",
              }),
        ],
      },
      { onClick: show, onAction: show, onGone: noop },
      { role: "other" }
    );
  },
});
