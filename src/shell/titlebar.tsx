import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BriefcaseIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  MoonIcon,
  PanelLeftIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { flushSync } from "react-dom";

import type { ShellCalls, ShellState } from "#contract/shell.ts";
import { wholePoint } from "#core/context-menu.ts";
import { TITLEBAR_HEIGHT } from "#core/layout.ts";
import { endsTomorrow } from "#core/notification-gate.ts";
import { selectProfileCommandId } from "#core/profile-shortcuts.ts";
import { appButtonsFit } from "#core/titlebar-apps.ts";
import {
  marksOutOfOffice,
  titlebarButtonsShown,
} from "#core/titlebar-buttons.ts";
import { titlebarInsets } from "#core/titlebar.ts";
import { useNowByTheDay } from "#shared/now-by-the-day.ts";
import { Button } from "#ui/button.tsx";

import { isKeyMadeMenu, isMenuKey } from "./context-menu.ts";
import { DownloadsButton } from "./downloads.tsx";
import { InboxButton } from "./inbox.tsx";
import { keepInViewBy } from "./keep-in-view.ts";
import { MenuButton } from "./menu-button.tsx";
import { OpenAppTitlebarButton } from "./open-app.tsx";
import { shellPlatform } from "./platform.ts";
import { SavedSearchesButton } from "./saved-searches.tsx";
import { useShortcutTitle } from "./shortcut-title.ts";
import { shellCalls, useShellState } from "./sync.ts";
import { TitlebarApps } from "./titlebar-apps.tsx";
import { TitlebarButton } from "./titlebar-button.tsx";
import { UnreadBadge } from "./unread-badge.tsx";

type Shortcuts = ShellState["shortcuts"];

/** Shows the sidebar or hides it, pressed while it shows. */
const SidebarToggle = ({
  shown,
  shortcuts,
}: {
  shown: boolean;
  shortcuts: Shortcuts | undefined;
}) => {
  const { t } = useLingui();

  return (
    <TitlebarButton
      pressed={shown}
      label={t({
        message: "Sidebar",
        context: "title bar button",
        comment:
          "Accessible name of the title bar button that shows or hides the list of tabs down the left of the window, read by screen readers with whether it is pressed",
      })}
      tooltip={
        shown
          ? t({
              message: "Hide sidebar",
              comment:
                "Tooltip of the title bar button that hides the list of tabs down the left of the window",
            })
          : t({
              message: "Show sidebar",
              comment:
                "Tooltip of the title bar button that shows the list of tabs down the left of the window",
            })
      }
      shortcut={shortcuts?.["sidebar.toggle"]}
      onClick={() => {
        shellCalls().toggleSidebar({});
      }}
    >
      <PanelLeftIcon />
    </TitlebarButton>
  );
};

type NavigateAction = Parameters<ShellCalls["navigate"]>[0]["action"];

/**
 * Back, Forward and Reload on a page, none while there is no page. Reload
 * spins while the page loads, and is Stop then, which hovering or focusing
 * it shows.
 */
export const NavigationButtons = ({
  shortcuts,
  navigation,
  reloadWakes,
  navigate,
}: {
  shortcuts: Shortcuts | undefined;
  navigation: ShellState["navigation"];
  /** Whether Reload wakes a sleeping tab, which has no page. */
  reloadWakes: boolean;
  navigate: (action: NavigateAction) => void;
}) => {
  const { t } = useLingui();
  const loading = navigation?.loading ?? false;
  const reloadLabel = loading
    ? t({
        message: "Stop",
        comment:
          "Accessible name and tooltip of the title bar button that stops the page loading, shown in place of Reload while it loads",
      })
    : t({
        message: "Reload",
        comment:
          "Accessible name and tooltip of the title bar button that loads the page again",
      });

  return (
    <>
      <TitlebarButton
        label={t({
          message: "Back",
          comment:
            "Accessible name and tooltip of the title bar button that goes to the page the tab showed before",
        })}
        shortcut={shortcuts?.["tab.back"]}
        disabled={!navigation?.canGoBack}
        onClick={() => {
          navigate("back");
        }}
      >
        <ArrowLeftIcon />
      </TitlebarButton>
      <TitlebarButton
        label={t({
          message: "Forward",
          comment:
            "Accessible name and tooltip of the title bar button that goes to the page the tab left by going back",
        })}
        shortcut={shortcuts?.["tab.forward"]}
        disabled={!navigation?.canGoForward}
        onClick={() => {
          navigate("forward");
        }}
      >
        <ArrowRightIcon />
      </TitlebarButton>
      <TitlebarButton
        label={reloadLabel}
        shortcut={loading ? undefined : shortcuts?.["tab.reload"]}
        disabled={navigation === null && !reloadWakes}
        onClick={() => {
          navigate(loading ? "stop" : "reload");
        }}
      >
        {loading ? (
          <>
            <LoaderCircleIcon
              aria-hidden
              className="animate-spin group-hover/button:hidden group-focus-visible/button:hidden"
            />
            <XIcon
              aria-hidden
              className="hidden group-hover/button:block group-focus-visible/button:block"
            />
          </>
        ) : (
          <RotateCwIcon aria-hidden />
        )}
      </TitlebarButton>
    </>
  );
};

/** The navigation buttons on the front tab's page. */
const FrontNavigationButtons = ({
  shortcuts,
}: {
  shortcuts: Shortcuts | undefined;
}) => {
  const navigation = useShellState("navigation") ?? null;
  const tabs = useShellState("tabs");

  return (
    <NavigationButtons
      shortcuts={shortcuts}
      navigation={navigation}
      // Reload wakes a sleeping selected tab, which has no page.
      reloadWakes={tabs?.selectedAsleep ?? false}
      navigate={(action) => {
        shellCalls().navigate({ action });
      }}
    />
  );
};

/**
 * The profile row's width, none until first measured, and which of its ends
 * are clipped.
 */
const useClippedEnds = (scroller: HTMLElement | null) => {
  const [clipped, setClipped] = useState<{
    width: number | undefined;
    start: boolean;
    end: boolean;
  }>({ width: undefined, start: false, end: false });

  useEffect(() => {
    if (!scroller) {
      return;
    }

    const measure = () => {
      const { scrollLeft, scrollWidth, clientWidth } = scroller;

      setClipped({
        width: clientWidth,
        start: scrollLeft > 0.5,
        end: scrollLeft + clientWidth < scrollWidth - 0.5,
      });
    };
    const observer = new ResizeObserver(measure);

    observer.observe(scroller);

    for (const child of scroller.children) {
      observer.observe(child);
    }

    scroller.addEventListener("scroll", measure, { passive: true });

    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  }, [scroller]);

  return clipped;
};

/**
 * The selected profile scrolls clear of the fade over a clipped end, `w-10`,
 * as far as the row leaves room for, and stays so as a profile before it
 * widens with its sign-in mark.
 */
const keepClearOfFades = keepInViewBy(40, true);

/** The narrowest the profile row draws its arrows and fades at. */
const ARROWS_FROM = 80;

/** Left and Right, Home and End, move focus within the row. */
const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
  const buttons = [
    ...(event.currentTarget
      .closest("fieldset")
      ?.querySelectorAll<HTMLElement>("[aria-pressed]") ?? []),
  ];
  const index = buttons.indexOf(event.currentTarget);
  const last = buttons.length - 1;
  const next = {
    ArrowLeft: Math.max(0, index - 1),
    ArrowRight: Math.min(last, index + 1),
    Home: 0,
    End: last,
  }[event.key];

  if (index !== -1 && next !== undefined) {
    event.preventDefault();
    buttons[next]?.focus();
  }
};

type ShellProfile = ShellState["profiles"]["profiles"][number];

/**
 * A profile button's accessible name and tooltip: its name, then "asleep" and
 * "sign in required" as they apply, and for the name its unread count.
 */
const useProfileLabels = (
  profileName: string,
  asleep: boolean,
  signedOut: boolean,
  count: number,
  outOfOffice: boolean
) => {
  const { t } = useLingui();
  // Said first, after the name, so each of the other names below carries it.
  const name = outOfOffice
    ? t({
        message: `${profileName}, out of office`,
        comment:
          "A profile's name as its button in the title bar says it while the profile's Gmail has an out-of-office reply on, which the other names of the button put where they put the name; {profileName} is the profile's name",
      })
    : profileName;

  if (asleep && signedOut) {
    return {
      label: t({
        message: `${name}, asleep, sign in required`,
        comment:
          "Accessible name of a profile's button in the title bar, read by screen readers, while the profile sleeps and its Google account is signed out; {name} is the profile's name",
      }),
      tooltip: t({
        message: `${name} · asleep · sign in required`,
        comment:
          "Tooltip of a profile's button in the title bar while the profile sleeps and its Google account is signed out; {name} is the profile's name",
      }),
    };
  }

  if (signedOut) {
    const label = t({
      message: `${name}, sign in required`,
      comment:
        "Accessible name and tooltip of a profile's button in the title bar while its Google account is signed out; {name} is the profile's name",
    });

    return { label, tooltip: label };
  }

  const tooltip = asleep
    ? t({
        message: `${name} · asleep`,
        comment:
          "Tooltip of a profile's button in the title bar while the profile sleeps: its pages are closed, its mail still checked; {name} is the profile's name",
      })
    : name;

  if (count > 0) {
    return {
      label: asleep
        ? t({
            message: plural(count, {
              one: `${name}, asleep, # unread message`,
              other: `${name}, asleep, # unread messages`,
            }),
            comment:
              "Accessible name of a profile's button in the title bar, read by screen readers, while the profile sleeps and its inbox has unread mail; {name} is the profile's name, # how many messages are unread",
          })
        : t({
            message: plural(count, {
              one: `${name}, # unread message`,
              other: `${name}, # unread messages`,
            }),
            comment:
              "Accessible name of a profile's button in the title bar, read by screen readers, while its inbox has unread mail; {name} is the profile's name, # how many messages are unread",
          }),
      tooltip,
    };
  }

  if (asleep) {
    return {
      label: t({
        message: `${name}, asleep`,
        comment:
          "Accessible name of a profile's button in the title bar, read by screen readers, while the profile sleeps: its pages are closed, its mail still checked; {name} is the profile's name",
      }),
      tooltip,
    };
  }

  // The button's text is the bare name, which says nothing of the mark.
  return { label: outOfOffice ? name : undefined, tooltip };
};

/** Asks for the profile's menu at a point of the window. */
const openProfileMenu = (profileId: string, x: number, y: number) => {
  shellCalls().openProfileMenu({ profileId, ...wholePoint(x, y) });
};

const ProfileButton = ({
  profile: { id, name, color, mail, asleep },
  marked,
  selected,
  focusable,
  shortcut,
  onFocus,
  onLeave,
}: {
  profile: ShellProfile;
  /** Whether it carries the out-of-office mark. */
  marked: boolean;
  selected: boolean;
  /** The one profile of the row the Tab key reaches. */
  focusable: boolean;
  shortcut: string | undefined;
  onFocus: () => void;
  /** Focus moved out of the row. */
  onLeave: () => void;
}) => {
  const shortcutTitle = useShortcutTitle();
  const signedOut = mail.status === "signedOut";
  const count = mail.unreadCount ?? 0;
  const { label, tooltip } = useProfileLabels(
    name,
    asleep,
    signedOut,
    count,
    marked
  );

  return (
    <Button
      variant={selected ? "secondary" : "ghost"}
      size="sm"
      aria-pressed={selected}
      aria-label={label}
      title={shortcutTitle(tooltip, shortcut)}
      tabIndex={focusable ? 0 : -1}
      data-profile-id={id}
      ref={selected ? keepClearOfFades : undefined}
      // A long name is cut short, so other profiles stay in reach; the
      // tooltip has it whole.
      // Filled to its edge, under its transparent border, so the selected
      // one's fill lines up with the page below it.
      className={cn(
        "max-w-40 flex-none bg-clip-border",
        asleep && "opacity-50"
      )}
      onFocus={onFocus}
      onBlur={(event) => {
        if (
          !event.currentTarget
            .closest("fieldset")
            ?.contains(event.relatedTarget)
        ) {
          onLeave();
        }
      }}
      onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
        if (isMenuKey(event)) {
          event.preventDefault();

          const { left, bottom } = event.currentTarget.getBoundingClientRect();

          openProfileMenu(id, left, bottom);

          return;
        }

        moveFocus(event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();

        if (isKeyMadeMenu(event)) {
          return;
        }

        openProfileMenu(id, event.clientX, event.clientY);
      }}
      onClick={() => {
        shellCalls().selectProfile({ profileId: id });
      }}
    >
      <span
        aria-hidden
        className="mr-0.5 size-2 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
      />
      {marked && <BriefcaseIcon aria-hidden className="size-3.5 shrink-0" />}
      <span className="truncate">{name}</span>
      {signedOut ? (
        <CircleAlertIcon aria-hidden className="size-3.5 text-destructive" />
      ) : (
        <UnreadBadge count={count} />
      )}
    </Button>
  );
};

/**
 * One button per profile, drawn only with two or more, scrolling sideways
 * when they do not fit, with an arrow over each clipped end. It is no drag
 * region, so the gap after it drags the window.
 */
const ProfileRow = ({
  profiles,
  shortcuts,
}: {
  profiles: ShellState["profiles"];
  shortcuts: Shortcuts | undefined;
}) => {
  const { t } = useLingui();
  const [scroller, setScroller] = useState<HTMLFieldSetElement | null>(null);
  const clipped = useClippedEnds(scroller);
  const arrowsShown =
    clipped.width === undefined || clipped.width >= ARROWS_FROM;
  const [focused, setFocused] = useState<string>();
  const ids = profiles.profiles.map(({ id }) => id);
  // The selected profile, or the focused one while focus is in the row.
  const focusable =
    focused !== undefined && ids.includes(focused)
      ? focused
      : profiles.selectedProfileId;

  const scrollBy = (direction: -1 | 1) => {
    if (scroller) {
      scroller.scrollBy({
        left: direction * scroller.clientWidth * 0.8,
        behavior: "smooth",
      });
    }
  };

  const arrows = [
    {
      direction: -1 as const,
      shown: arrowsShown && clipped.start,
      label: t({
        message: "Scroll profiles left",
        comment:
          "Accessible name and tooltip of the arrow over the left end of the title bar's row of profiles, when some do not fit",
      }),
      icon: <ChevronLeftIcon />,
    },
    {
      direction: 1 as const,
      shown: arrowsShown && clipped.end,
      label: t({
        message: "Scroll profiles right",
        comment:
          "Accessible name and tooltip of the arrow over the right end of the title bar's row of profiles, when some do not fit",
      }),
      icon: <ChevronRightIcon />,
    },
  ];

  return (
    // At zero width no profile is seen, tabbed to or read; the row stays laid
    // out, since its width is what the title bar takes back from it.
    <div
      className={cn(
        "relative flex min-w-0 [app-region:no-drag]",
        clipped.width === 0 && "invisible"
      )}
    >
      {/* A fieldset is a group, which a screen reader names. */}
      <fieldset
        ref={setScroller}
        aria-label={t({
          message: "Profiles",
          comment:
            "Accessible name of the row of profile buttons in the title bar, read by screen readers",
        })}
        data-tab-scroller
        className="flex min-w-0 [scrollbar-width:none] items-center gap-1 overflow-x-auto"
      >
        {profiles.profiles.map((profile, index) => (
          <ProfileButton
            key={profile.id}
            profile={profile}
            marked={marksOutOfOffice(
              profiles.profiles.length,
              profile.outOfOffice
            )}
            selected={profile.id === profiles.selectedProfileId}
            focusable={profile.id === focusable}
            shortcut={shortcuts?.[selectProfileCommandId(index + 1)]}
            onFocus={() => {
              setFocused(profile.id);
            }}
            onLeave={() => {
              setFocused(undefined);
            }}
          />
        ))}
      </fieldset>
      {arrows.map(
        ({ direction, shown, label, icon }) =>
          shown && (
            <div
              key={direction}
              className={cn(
                "absolute inset-y-0 flex w-10 items-center from-shell to-transparent",
                direction < 0
                  ? "left-0 justify-start bg-linear-to-r"
                  : "right-0 justify-end bg-linear-to-l"
              )}
            >
              <Button
                variant="ghost"
                size="icon-xs"
                tabIndex={-1}
                // Its title names it; an equal aria-label would be read
                // twice, as name and description.
                title={label}
                className="text-muted-foreground"
                onClick={() => {
                  scrollBy(direction);
                }}
              >
                {icon}
              </Button>
            </div>
          )
      )}
    </div>
  );
};

/**
 * Do Not Disturb's button: a click turns it on until turned off, or off, and
 * the context menu, as the app menu's submenu, offers how long.
 */
const DoNotDisturbButton = () => {
  const { i18n, t } = useLingui();
  const doNotDisturb = useShellState("doNotDisturb");
  const now = useNowByTheDay();
  const timeFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.locale, {
        hour: "numeric",
        minute: "2-digit",
      }),
    [i18n.locale]
  );

  if (!doNotDisturb) {
    return null;
  }

  const { on, until } = doNotDisturb;
  let tooltip = t({
    message: "Do Not Disturb is off",
    comment:
      "Tooltip of the moon button in the title bar while new mail notifications show; a click turns Do Not Disturb on",
  });

  if (on && until === null) {
    tooltip = t({
      message: "Do Not Disturb is on until turned off",
      comment:
        "Tooltip of the moon button in the title bar while it holds new mail notifications until the person turns it off",
    });
  } else if (on && until !== null) {
    const time = timeFormat.format(until);

    tooltip = endsTomorrow(until, now)
      ? t({
          message: `Do Not Disturb is on until tomorrow, ${time}`,
          comment:
            "Tooltip of the moon button in the title bar while it holds new mail notifications until a time tomorrow; {time} is the time of day it ends, such as 8:00",
        })
      : t({
          message: `Do Not Disturb is on until ${time}`,
          comment:
            "Tooltip of the moon button in the title bar while it holds new mail notifications; {time} is the time of day it ends, such as 14:30",
        });
  }

  return (
    <TitlebarButton
      pressed={on}
      label={t({
        message: "Do Not Disturb",
        comment:
          "Accessible name of the moon button in the title bar that holds new mail notifications, read by screen readers with whether it is pressed",
      })}
      tooltip={tooltip}
      onClick={() => {
        shellCalls().toggleDoNotDisturb({});
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        shellCalls().openDoNotDisturbMenu(
          wholePoint(event.clientX, event.clientY)
        );
      }}
    >
      <MoonIcon
        className={cn(
          on && "fill-current text-violet-600 dark:text-violet-400"
        )}
      />
    </TitlebarButton>
  );
};

/**
 * Stands for Gmail's out-of-office banner while its hide takes it away, and
 * opens Gmail's settings, where the reply is turned off.
 */
const OutOfOfficeButton = () => {
  const { t } = useLingui();

  return (
    <TitlebarButton
      label={t({
        message: "Open Gmail settings to turn off out of office",
        comment:
          "Name and tooltip of the briefcase button in the title bar, shown while Gmail's out-of-office reply is on and its banner hidden; a click opens Gmail's settings, where the reply is turned off",
      })}
      onClick={() => {
        shellCalls().openOutOfOfficeSettings({});
      }}
    >
      <BriefcaseIcon />
    </TitlebarButton>
  );
};

/** Whether the selected profile's Gmail shows its out-of-office banner. */
const selectedOutOfOffice = (profiles: ShellState["profiles"] | undefined) =>
  profiles?.profiles.find(
    (profile) => profile.id === profiles.selectedProfileId
  )?.outOfOffice ?? false;

/** Before the first snapshot, as the defaults have them. */
const ALL_SHOWN = {
  sidebar: true,
  newTab: true,
  unifiedInbox: true,
  savedSearches: true,
  downloads: true,
  doNotDisturb: true,
  outOfOffice: false,
};

/**
 * The titlebar's right-hand buttons, each of which Settings may hide, its
 * command still working.
 */
const TitlebarButtons = ({
  sidebarShown,
  buttonsFit,
  groupRef,
}: {
  sidebarShown: boolean;
  buttonsFit: boolean;
  groupRef: (group: HTMLDivElement | null) => void;
}) => {
  const profiles = useShellState("profiles");
  const inbox = useShellState("inbox");
  const shortcuts = useShellState("shortcuts");
  const downloads = useShellState("downloads");
  const tabs = useShellState("tabs");
  const profileCount = profiles?.profiles.length ?? 0;
  const shown = titlebarButtonsShown(
    useShellState("appearance")?.buttons ?? ALL_SHOWN,
    {
      sidebarShown,
      profileCount,
      gmailActive:
        tabs?.tabs.find((tab) => tab.id === tabs.selectedTabId)?.app ===
        "gmail",
      doNotDisturbOn: useShellState("doNotDisturb")?.on ?? false,
      outOfOffice: selectedOutOfOffice(profiles),
    }
  );

  return (
    <div ref={groupRef} className="flex items-center gap-1">
      {shown.newTab && <OpenAppTitlebarButton />}
      <TitlebarApps buttonsFit={buttonsFit} />
      {shown.unifiedInbox && (
        <InboxButton
          open={inbox?.open ?? false}
          profileCount={profileCount}
          shortcut={shortcuts?.["inbox.toggle"]}
        />
      )}
      {shown.savedSearches && <SavedSearchesButton />}
      {shown.outOfOffice && <OutOfOfficeButton />}
      {shown.downloads && <DownloadsButton downloads={downloads} />}
      {shown.doNotDisturb && <DoNotDisturbButton />}
      <MenuButton />
    </div>
  );
};

/** A computed length in pixels, `normal` or anything else none. */
const pixels = (length: string) => Number(length.replace(/px$/u, "")) || 0;

/**
 * Whether the selected profile's app buttons fit the title bar. It is
 * measured when first observed and whenever the title bar, its left group
 * or its right-hand group changes size, which a resize, the sidebar shown
 * or hidden and the control moving into the title bar all do; the answer
 * is drawn within the observer's callback, before the frame is painted,
 * so the buttons are never seen overflowing.
 */
const useAppButtonsFit = (
  header: HTMLElement | null,
  left: HTMLElement | null,
  right: HTMLElement | null
) => {
  const shown = useShellState("titlebarApps")?.apps.length ?? 0;
  const [fit, setFit] = useState(true);

  useLayoutEffect(() => {
    if (!header || !left || !right) {
      return;
    }

    const measure = () => {
      const contentRight =
        header.getBoundingClientRect().right -
        pixels(getComputedStyle(header).paddingRight);
      const leftEnd =
        left.getBoundingClientRect().right +
        pixels(getComputedStyle(left).marginRight);
      const gapFloor = pixels(
        getComputedStyle(header.querySelector("[data-drag-gap]") ?? header)
          .minWidth
      );
      // Every title bar button is one size, and the navigation's are
      // always drawn.
      const button = left.querySelector("button")?.getBoundingClientRect();
      const drawn = right.querySelector("[data-opens='titlebar-apps']")
        ? 1
        : right.querySelectorAll("[data-titlebar-app]").length;

      return appButtonsFit({
        spare:
          contentRight -
          leftEnd -
          gapFloor -
          right.getBoundingClientRect().width,
        shown,
        drawn,
        step: (button?.width ?? 0) + pixels(getComputedStyle(right).columnGap),
      });
    };
    const observer = new ResizeObserver(() => {
      // React would draw an observer's update after this frame is painted.
      flushSync(() => {
        setFit(measure());
      });
    });

    // Observing delivers each element's first size before the next paint.
    for (const element of [header, left, right]) {
      observer.observe(element);
    }

    return () => {
      observer.disconnect();
    };
  }, [header, left, right, shown]);

  return fit;
};

/**
 * The row across the top, which drags the window but for its controls.
 * With `profilesFrom`, the content area's left edge while the sidebar is
 * wide, the profiles start there, the left group widening to reach it; where
 * the group is wider, they follow it a button gap after.
 */
export const Titlebar = ({
  sidebarShown,
  profilesFrom,
}: {
  sidebarShown: boolean;
  profilesFrom?: number | undefined;
}) => {
  const { t } = useLingui();
  const profiles = useShellState("profiles");
  const shortcuts = useShellState("shortcuts");
  const profileCount = profiles?.profiles.length ?? 0;
  const sidebarAllowed =
    useShellState("appearance")?.buttons.sidebar ?? ALL_SHOWN.sidebar;
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const [left, setLeft] = useState<HTMLDivElement | null>(null);
  const [right, setRight] = useState<HTMLDivElement | null>(null);
  const buttonsFit = useAppButtonsFit(header, left, right);

  return (
    // The traffic lights take the left end on macOS, the window controls
    // either end elsewhere.
    <header
      ref={setHeader}
      aria-label={t({
        message: "Title bar",
        comment:
          "Accessible name of the strip across the top of the window, read by screen readers",
      })}
      data-frame
      style={
        {
          height: TITLEBAR_HEIGHT,
          ...titlebarInsets(shellPlatform()),
        } as CSSProperties
      }
      className="flex shrink-0 items-center bg-shell pr-(--titlebar-end) pl-(--titlebar-start) [app-region:drag]"
    >
      {/* Wide, the navigation's buttons on macOS end 4px short of the
          page, so the profiles come one button gap after them there. */}
      <div
        ref={setLeft}
        style={
          profilesFrom === undefined
            ? undefined
            : {
                minWidth: `calc(${profilesFrom}px - var(--titlebar-start) - 0.25rem)`,
              }
        }
        className={cn(
          "flex shrink-0 items-center gap-1",
          profilesFrom === undefined ? "mr-2" : "mr-1"
        )}
      >
        {sidebarAllowed && (
          <SidebarToggle shown={sidebarShown} shortcuts={shortcuts} />
        )}
        <FrontNavigationButtons shortcuts={shortcuts} />
      </div>
      {/* The drag gap keeps 64px until the profile row has yielded all its
          width, then 8px at least: 56px of it sit beside the row, clipped
          only once the row is gone. */}
      <div className="flex h-full min-w-0 items-center overflow-x-clip">
        {profiles && profileCount >= 2 && (
          <ProfileRow profiles={profiles} shortcuts={shortcuts} />
        )}
        <div aria-hidden className="h-full w-14 shrink-0" />
      </div>
      <div aria-hidden data-drag-gap className="h-full min-w-2 flex-1" />
      <TitlebarButtons
        sidebarShown={sidebarShown}
        buttonsFit={buttonsFit}
        groupRef={setRight}
      />
    </header>
  );
};
