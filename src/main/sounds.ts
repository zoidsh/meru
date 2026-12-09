import { SHELL_CHANNELS } from "#contract/shell-channels.ts";
import { soundPlayedSchema } from "#contract/shell-sound.ts";
import type { SoundRequest } from "#contract/shell-sound.ts";
import type { Log } from "#core/log.ts";
import { SOUND_QUIET_PERIOD } from "#core/sounds.ts";
import type { NotificationSound } from "#core/sounds.ts";
import type { Ipc, IpcSender } from "#platform/ipc.ts";
import type { SystemQuiet } from "#platform/system-quiet.ts";

/**
 * How long the shell has to say a sound started. `play()` of a bundled file
 * on the app's own scheme resolves well within it, and it ends well inside
 * the quiet period, so a sound found unheard still frees the next mail.
 */
export const SOUND_REPLY_MS = 2000;

/**
 * Told `false` when the sound went unheard: unsent, failed, or unanswered in
 * time. Told `true` only when one already counted unheard starts late.
 */
export type SoundSettle = (heard: boolean) => void;

export interface SoundOutput {
  /** Every notification shown silent, so the system's sound never plays either. */
  quiet: boolean;
  /** A sound `asked` for by the person plays whatever the desktop's Do Not Disturb says. */
  play: (request: SoundRequest, settle?: SoundSettle, asked?: boolean) => void;
}

interface Pending {
  sound: NotificationSound;
  settle: SoundSettle | undefined;
  /** Past `SOUND_REPLY_MS`, so already counted unheard. */
  late: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Plays a sound in the shell's page while its main frame is on the shell's
 * origin, and nothing when it is gone or elsewhere, and learns from the
 * shell's reply whether it started. While `systemQuiet` reads the desktop's
 * Do Not Disturb as on, it holds the sound as unheard, so the first after it
 * ends can sound. Under the background flag, for a desktop other sessions
 * share, it only logs and keeps every notification silent.
 */
export const createSoundOutput = ({
  ipc,
  shellId,
  shellOrigin,
  background,
  systemQuiet,
  log,
}: {
  ipc: Pick<Ipc, "send" | "on">;
  shellId: number;
  shellOrigin: string;
  background: boolean;
  systemQuiet?: SystemQuiet | undefined;
  log: Log;
}): SoundOutput => {
  if (background) {
    return {
      quiet: true,
      play: (request) => {
        log("sound-held", { sound: request.sound, reason: "background" });
      },
    };
  }

  const pending = new Map<number, Pending>();
  let nextId = 0;
  /** Whether a sound was held for the desktop's quiet since one was last sent. */
  let loggedQuiet = false;
  let loggedReadFailure = false;

  const unheard = (
    sound: NotificationSound,
    reason: "unsent" | "failed" | "unanswered",
    settle: SoundSettle | undefined
  ) => {
    log("sound-unheard", { sound, reason });
    settle?.(false);
  };

  const isFromShell = (sender: IpcSender) =>
    sender.webContentsId === shellId &&
    sender.isMainFrame &&
    sender.origin === shellOrigin;

  ipc.on(SHELL_CHANNELS.soundPlayed, (sender, payload) => {
    const reply = soundPlayedSchema.safeParse(payload);

    if (!isFromShell(sender) || !reply.success) {
      return;
    }

    const { id, played, stale } = reply.data;
    const entry = pending.get(id);

    if (!entry) {
      return;
    }

    clearTimeout(entry.timer);
    pending.delete(id);

    // Refused for arriving late, as from a renderer frozen by sleep: it gives
    // nothing back, so a pile at wake frees no later sound.
    if (stale) {
      log("sound-stale", { sound: entry.sound });
    } else if (entry.late) {
      if (played) {
        log("sound-late", { sound: entry.sound });
        entry.settle?.(true);
      }
    } else if (!played) {
      unheard(entry.sound, "failed", entry.settle);
    }
  });

  const send = (request: SoundRequest, settle: SoundSettle | undefined) => {
    const id = nextId;

    nextId += 1;
    loggedQuiet = false;

    const sent = ipc.send(
      shellId,
      SHELL_CHANNELS.sound,
      { id, ...request, sentAt: Date.now() },
      { mainFrameOrigin: shellOrigin }
    );

    if (!sent) {
      unheard(request.sound, "unsent", settle);

      return;
    }

    const entry: Pending = {
      sound: request.sound,
      settle,
      late: false,
      timer: setTimeout(() => {
        unheard(request.sound, "unanswered", settle);
        entry.late = true;
        // A start after the quiet period has nothing left to restore.
        entry.timer = setTimeout(() => {
          pending.delete(id);
        }, SOUND_QUIET_PERIOD - SOUND_REPLY_MS);
      }, SOUND_REPLY_MS),
    };

    pending.set(id, entry);
  };

  const sendUnlessQuiet = async (
    quiet: SystemQuiet,
    request: SoundRequest,
    settle: SoundSettle | undefined
  ) => {
    const reading = await quiet.read();

    if (reading.failure && !loggedReadFailure) {
      loggedReadFailure = true;
      log("system-quiet-unread", {
        desktop: quiet.desktop,
        reason: reading.failure,
      });
    }

    if (!reading.quiet) {
      send(request, settle);

      return;
    }

    if (!loggedQuiet) {
      loggedQuiet = true;
      log("sound-held", { sound: request.sound, reason: "system-quiet" });
    }

    settle?.(false);
  };

  return {
    quiet: false,
    play: (request, settle, asked) => {
      if (systemQuiet && !asked) {
        void sendUnlessQuiet(systemQuiet, request, settle);
      } else {
        send(request, settle);
      }
    },
  };
};
