import { plural, t } from "@lingui/core/macro";

import { drawSignInBadge, drawUnreadBadge } from "#core/badge-image.ts";
import type { Platform } from "#core/platform.ts";
import { MAX_SHOWN_UNREAD, totalUnread } from "#core/unread.ts";
import type { Badge, BadgeContent } from "#platform/badge.ts";

/** Windows' overlay is 16 logical pixels; the second is for a 200% display. */
const OVERLAY_SIZES = [16, 32];

/**
 * What the Dock shows for the sign-in mark: AppKit takes an empty label as
 * none, and draws a blank one as the red badge with nothing in it.
 */
const SIGN_IN_TEXT = " ";

/** A count as a badge or a menu shows it, capped as the title bar's is. */
export const unreadText = (count: number) =>
  count > MAX_SHOWN_UNREAD
    ? t({
        message: `${MAX_SHOWN_UNREAD}+`,
        comment:
          "Shown on an unread badge when more messages are unread than the number before the plus",
      })
    : String(count);

export interface UnreadBadgeDeps {
  badge: Badge;
  platform: Platform;
  /** The listed profiles' ids. */
  profiles: () => readonly string[];
  /** The profile's unread count, `null` while it is not known. */
  unread: (profileId: string) => number | null;
  /**
   * Whether the profile's unread mail adds to the badge, read at each update
   * so turning it off takes the profile's mail off at once.
   */
  counted: (profileId: string) => boolean;
  /** Whether the profile is turned on; one turned off never marks the badge. */
  enabled: (profileId: string) => boolean;
  /** Whether the profile's account is signed out, as its sign-in mark shows. */
  signedOut: (profileId: string) => boolean;
}

/**
 * Shows the unread count of the profiles that count toward it on the app's
 * icon; with none shown, a plain red badge while an enabled profile needs
 * signing in, whatever the unread settings say, and else nothing.
 */
export const createUnreadBadge = ({
  badge,
  platform,
  profiles,
  unread,
  counted,
  enabled,
  signedOut,
}: UnreadBadgeDeps) => {
  /** The count shown, `0` for the sign-in mark, `null` for nothing. */
  let shown: number | null = null;
  let closed = false;

  const content = (count: number): BadgeContent | undefined => {
    if (count > 0) {
      return {
        count,
        text: unreadText(count),
        overlay:
          platform === "win32"
            ? OVERLAY_SIZES.map((size) => drawUnreadBadge(count, size))
            : [],
        description: t({
          message: plural(count, {
            one: "# unread message",
            other: "# unread messages",
          }),
          comment:
            "Read out by a screen reader for the unread badge on Meru's taskbar button on Windows",
        }),
      };
    }

    if (platform === "linux") {
      return undefined;
    }

    return {
      count: 0,
      text: SIGN_IN_TEXT,
      overlay:
        platform === "win32"
          ? OVERLAY_SIZES.map((size) => drawSignInBadge(size))
          : [],
      description: t({
        message: "A profile needs you to sign in",
        comment:
          "Read out by a screen reader for the plain red badge on Meru's taskbar button on Windows, shown while no unread count is",
      }),
    };
  };

  /** Called whenever a count, a sign-in or a setting may have changed. */
  const update = () => {
    if (closed) {
      return;
    }

    const listed = profiles();
    const count = totalUnread(listed.filter(counted).map(unread));
    const marked = listed.some(
      (profileId) => enabled(profileId) && signedOut(profileId)
    );
    const next = count > 0 || marked ? count : null;

    if (next === shown) {
      return;
    }

    shown = next;
    badge.show(next === null ? undefined : content(next));
  };

  return {
    update,
    /** Draws the badge again, as on a Dock icon just put back. */
    redraw: () => {
      shown = null;
      update();
    },
    /**
     * On quit: clears the badge for good, so no late poll sets it again and
     * none is left on a launcher that keeps it.
     */
    close: () => {
      closed = true;
      shown = null;
      badge.show(undefined);
    },
  };
};
