import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  ArchiveIcon,
  InboxIcon,
  MailOpenIcon,
  OctagonAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import type { ShellState } from "#contract/shell.ts";
import { inboxKeyCommand } from "#core/inbox-keys.ts";
import { dateForm, iconSenders, inboxKey, sendersText } from "#core/inbox.ts";
import type { MailAction } from "#core/mail-actions.ts";
import { TOAST_DURATION } from "#core/overlay.ts";
import { senderDomain } from "#core/sender-icons.ts";
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarImage,
} from "#ui/avatar.tsx";
import { Button } from "#ui/button.tsx";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "#ui/empty.tsx";
import { Spinner } from "#ui/spinner.tsx";
import {
  Toast as ToastRoot,
  ToastContent,
  ToastPortal,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  createToastManager,
  useToastManager,
} from "#ui/toast.tsx";

import { useListSelection } from "./list-selection.ts";
import type { ListRowProps } from "./list-selection.ts";
import { useShortcutTitle } from "./shortcut-title.ts";
import { shellCalls, useShellState } from "./sync.ts";
import { TitlebarButton } from "./titlebar-button.tsx";
import { TitledOverlay, TitledOverlayBody } from "./titled-overlay.tsx";

type InboxState = ShellState["inbox"];
type Row = InboxState["rows"][number];
type InboxProfile = InboxState["profiles"][number];

const keyOf = (row: Row) => inboxKey(row.profileId, row.messageId);

/** Each action's key, which `inboxKeyCommand` answers, as a person reads it. */
const ACTION_KEY_LABELS: Record<MailAction, string> = {
  archive: "E",
  markAsRead: "⇧I",
  delete: "#",
  markAsSpam: "!",
};

/** The same keys, as `aria-keyshortcuts` names them. */
const ACTION_SHORTCUTS: Record<MailAction, string> = {
  archive: "E",
  markAsRead: "Shift+I",
  delete: "#",
  markAsSpam: "!",
};

const ACTION_ICONS: Record<MailAction, ReactNode> = {
  archive: <ArchiveIcon />,
  markAsRead: <MailOpenIcon />,
  delete: <Trash2Icon />,
  markAsSpam: <OctagonAlertIcon />,
};

const ACTIONS = Object.keys(ACTION_KEY_LABELS) as MailAction[];

const useActionLabels = (): Record<MailAction, string> => {
  const { t } = useLingui();

  return {
    archive: t({
      message: "Archive",
      context: "inbox action",
      comment:
        "Button on a message in the unified inbox that archives it. Gmail's own word for the action",
    }),
    markAsRead: t({
      message: "Mark as read",
      context: "inbox action",
      comment:
        "Button on a message in the unified inbox that marks it read. Gmail's own words for the action",
    }),
    delete: t({
      message: "Delete",
      context: "inbox action",
      comment:
        "Button on a message in the unified inbox that moves it to Trash. Gmail's own word for the action",
    }),
    markAsSpam: t({
      message: "Report spam",
      context: "inbox action",
      comment:
        "Button on a message in the unified inbox that reports it as spam. Gmail's own words for the action",
    }),
  };
};

const useFailureText = (
  notice: InboxState["notice"],
  profiles: readonly InboxProfile[]
) => {
  const { t } = useLingui();

  if (!notice) {
    return "";
  }

  const name =
    profiles.find((profile) => profile.id === notice.profileId)?.name ?? "";
  const failed = {
    archive: t({
      message: "Couldn’t archive the message.",
      comment:
        "Said in the unified inbox when archiving a message failed; the message stays in the list",
    }),
    markAsRead: t({
      message: "Couldn’t mark the message as read.",
      comment:
        "Said in the unified inbox when marking a message read failed; the message stays in the list",
    }),
    delete: t({
      message: "Couldn’t move the message to Trash.",
      comment:
        "Said in the unified inbox when deleting a message failed; the message stays in the list",
    }),
    markAsSpam: t({
      message: "Couldn’t report the message as spam.",
      comment:
        "Said in the unified inbox when reporting a message as spam failed; the message stays in the list",
    }),
  }[notice.action];

  return notice.reason === "signedOut"
    ? `${failed} ${t({
        message: `${name} is signed out.`,
        comment:
          "Second sentence after an action in the unified inbox failed because the profile's Google account is signed out; {name} is the profile",
      })}`
    : failed;
};

type ToastManager = ReturnType<typeof createToastManager>;

const NoticeList = ({ manager }: { manager: ToastManager }) => {
  const { toasts } = useToastManager();

  return toasts.map((notice) => (
    <ToastRoot
      key={notice.id}
      toast={notice}
      // A press on it closes it alone, not the inbox, and leaves the
      // focus on the row the keys act from.
      data-overlay-card
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => {
        manager.close(notice.id);
      }}
    >
      <ToastContent>
        <ToastTitle className="line-clamp-2 min-w-0 flex-1" />
      </ToastContent>
    </ToastRoot>
  ));
};

/**
 * An action's failure, as a toast at the page area's bottom right, where
 * the main window's own toasts show, drawn in the inbox's document since
 * one overlay shows at a time; nothing in the card moves for it. A new
 * notice replaces it and its time starts again; it goes after
 * `TOAST_DURATION`, which nothing pauses, as a plain toast's does.
 */
const ActionNotice = ({
  id,
  text,
  target,
}: {
  id: number | undefined;
  text: string;
  target: Document;
}) => {
  const { t } = useLingui();
  const manager = useMemo(() => createToastManager(), []);

  useEffect(() => {
    if (id === undefined) {
      return;
    }

    const shown = manager.add({ title: text, timeout: 0 });
    const timer = setTimeout(() => {
      manager.close(shown);
    }, TOAST_DURATION);

    return () => {
      clearTimeout(timer);
      manager.close(shown);
    };
  }, [manager, id, text]);

  return (
    <ToastProvider toastManager={manager}>
      <ToastPortal container={target.body}>
        <ToastViewport
          aria-label={t({
            message: "Notifications",
            comment:
              "Accessible name of the region at the foot of the window that holds Meru's short notices, such as one saying there is not enough room to split",
          })}
        >
          <NoticeList manager={manager} />
        </ToastViewport>
      </ToastPortal>
    </ToastProvider>
  );
};

/**
 * The empty inbox's heading and description. Main lists only the profiles
 * shown in the inbox, and opens it only with more than one enabled, so none
 * listed means every one is left out. "No unread" only once a feed has been
 * read; before that, signed out, loading or offline, nothing is known.
 */
const useEmptyText = (profiles: InboxState["profiles"]) => {
  const { t } = useLingui();

  if (profiles.length === 0) {
    return {
      title: t({
        message: "No profiles in the Unified inbox",
        comment:
          "Heading of the unified inbox when every profile is set to stay out of it",
      }),
      description: t({
        message:
          "Turn on Show in Unified inbox on a profile's page in Settings to see its unread mail here.",
        comment:
          "Shown in the unified inbox when every profile is set to stay out of it; Show in Unified inbox is the switch's name on each profile's page in Settings",
      }),
    };
  }

  if (profiles.some((profile) => profile.status === "ok")) {
    return {
      title: t({
        message: "No unread messages",
        comment: "Heading of the unified inbox when no profile has unread mail",
      }),
      description: t({
        message:
          "Unread mail from all your profiles shows here. A message leaves the list once you read it.",
        comment: "Shown in the unified inbox when no profile has unread mail",
      }),
    };
  }

  return {
    title: t({
      message: "No mail to show yet",
      comment:
        "Heading of the unified inbox before any profile's mail has been read, as when none is signed in or Meru is offline",
    }),
    description: t({
      message: "Unread mail appears here once a profile is signed in to Gmail.",
      comment:
        "Shown in the unified inbox before any profile's mail has been read, as when none is signed in or Meru is offline",
    }),
  };
};

/**
 * What screen readers are told of the row that last started waiting, until
 * it stops; rows already waiting as the inbox opens are not told.
 */
const useWaitingText = (rows: readonly Row[]) => {
  const { t } = useLingui();
  const [seen, setSeen] = useState(rows);
  const [spoken, setSpoken] = useState<{
    key: string;
    action: MailAction;
  } | null>(null);

  if (rows !== seen) {
    const before = new Set(seen.filter((row) => row.waiting).map(keyOf));
    const started = rows.find((row) => row.waiting && !before.has(keyOf(row)));

    setSeen(rows);

    if (started?.waiting) {
      setSpoken({ key: keyOf(started), action: started.waiting });
    } else if (
      spoken &&
      !rows.some((row) => row.waiting && keyOf(row) === spoken.key)
    ) {
      setSpoken(null);
    }
  }

  if (!spoken) {
    return "";
  }

  return {
    archive: t({
      message: "Archiving…",
      comment:
        "Said to screen readers while the unified inbox waits for Gmail to archive a message",
    }),
    markAsRead: t({
      message: "Marking as read…",
      comment:
        "Said to screen readers while the unified inbox waits for Gmail to mark a message read",
    }),
    delete: t({
      message: "Moving to Trash…",
      comment:
        "Said to screen readers while the unified inbox waits for Gmail to move a message to Trash",
    }),
    markAsSpam: t({
      message: "Reporting as spam…",
      comment:
        "Said to screen readers while the unified inbox waits for Gmail to report a message as spam",
    }),
  }[spoken.action];
};

/** v3's three forms by the local clock, and the full date and time. */
const useDates = () => {
  const { i18n } = useLingui();

  return useMemo(() => {
    const forms = {
      time: new Intl.DateTimeFormat(i18n.locale, {
        hour: "numeric",
        minute: "2-digit",
      }),
      day: new Intl.DateTimeFormat(i18n.locale, {
        month: "short",
        day: "numeric",
      }),
      date: new Intl.DateTimeFormat(i18n.locale),
    };
    const full = new Intl.DateTimeFormat(i18n.locale, {
      dateStyle: "full",
      timeStyle: "short",
    });

    return (issued: number) => ({
      short: forms[dateForm(issued, new Date())].format(issued),
      full: full.format(issued),
    });
  }, [i18n.locale]);
};

/** Where a profile's feed lists fewer than are unread, as it does past 20. */
const MoreNotes = ({ profiles }: { profiles: readonly InboxProfile[] }) => {
  const { t } = useLingui();
  const more = profiles.flatMap(({ id, name, status, listed, unreadCount }) =>
    status === "ok" && unreadCount !== null && unreadCount > listed
      ? [{ id, name, listed, unreadCount }]
      : []
  );

  if (more.length === 0) {
    return null;
  }

  return (
    <ul className="flex flex-col gap-1 px-2 py-2 text-xs text-muted-foreground">
      {more.map(({ id, name, listed, unreadCount }) => (
        <li key={id}>
          {t({
            message: plural(unreadCount, {
              one: `${name}: the newest ${listed} of # unread`,
              other: `${name}: the newest ${listed} of # unread`,
            }),
            comment:
              "Below the unified inbox when a profile has more unread mail than the list shows, since Gmail lists only the newest; {name} is the profile, {listed} how many are shown, # how many are unread",
          })}
        </li>
      ))}
    </ul>
  );
};

type Dates = ReturnType<typeof useDates>;
type ActionLabels = ReturnType<typeof useActionLabels>;

/** A sender's website icon, or the neutral fallback where its domain has none. */
const SenderIcon = ({
  address,
  icons,
}: {
  address: string;
  icons: NonNullable<InboxState["senderIcons"]>;
}) => {
  const domain = senderDomain(address) ?? "";

  return (
    // The CLI's `data-[size=sm]:size-6` outranks a plain `size-4`.
    <Avatar size="sm" aria-hidden className="data-[size=sm]:size-4">
      <AvatarImage src={icons[domain]} alt={domain} />
      <AvatarFallback />
    </Avatar>
  );
};

const InboxRow = ({
  row,
  profileName,
  profileColor,
  senderIcons,
  dates,
  labels,
  selection,
  onKeyDown,
}: {
  row: Row;
  profileName: string;
  profileColor: string | undefined;
  senderIcons: InboxState["senderIcons"];
  dates: Dates;
  labels: ActionLabels;
  selection: ListRowProps;
  onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => void;
}) => {
  const { t } = useLingui();
  const { short, full } = dates(row.issued);
  const { line, title } = sendersText(
    row,
    t({
      message: ", ",
      comment:
        'Between the senders\' first names in a unified inbox row, and between the senders in its tooltip, as in "Ada, Ben, Cy"; keep the space if your language uses one',
    })
  );
  const iconed = iconSenders(row);
  // Each cell draws the row's fill, as a table row has no rounded corners,
  // in a selected CommandItem's colour and radius. A waiting row dims what
  // the cells hold, not the cells, so its fill stays as it is; the spinner
  // in place of its time and actions is not dimmed.
  const fill = "h-8 py-0 group-data-selected:bg-muted";
  const cell = cn(fill, row.waiting && "*:opacity-50");

  return (
    <tr
      {...selection}
      aria-busy={row.waiting ? true : undefined}
      className="group cursor-default text-sm outline-none"
      onKeyDown={onKeyDown}
      onClick={() => {
        shellCalls().openInboxMessage({
          profileId: row.profileId,
          messageId: row.messageId,
        });
      }}
    >
      {/* Named by the profile's name inside, which the rule does not read. */}
      {/* oxlint-disable-next-line jsx-a11y/control-has-associated-label */}
      <td className={cn(cell, "rounded-l-sm pl-2")}>
        <span className="flex items-center gap-3">
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: profileColor }}
          />
          <span className="truncate text-xs text-muted-foreground">
            {profileName}
          </span>
        </span>
      </td>
      <td
        dir="auto"
        title={title}
        // A right-to-left name keeps its own direction but lines up with the
        // column, as the subject does.
        className={cn(cell, "truncate pl-3 text-left font-medium")}
      >
        {senderIcons ? (
          <span className="flex items-center gap-2">
            {/* The names beside them say whose they are. */}
            {iconed.length === 1 ? (
              <SenderIcon address={row.senderAddress} icons={senderIcons} />
            ) : (
              // Ringed in the card's fill and a selected row's, which
              // the group's own `ring-background` is not.
              <AvatarGroup className="shrink-0 -space-x-1 *:data-[slot=avatar]:ring-1 *:data-[slot=avatar]:ring-card group-data-selected:*:data-[slot=avatar]:ring-muted">
                {iconed.map(({ address }) => (
                  <SenderIcon
                    key={address}
                    address={address}
                    icons={senderIcons}
                  />
                ))}
              </AvatarGroup>
            )}
            <span className="truncate">{line}</span>
          </span>
        ) : (
          <span>{line}</span>
        )}
      </td>
      <td className={cn(cell, "pl-3")}>
        <span className="flex min-w-0 gap-1">
          <span dir="auto" className="max-w-[60%] shrink-0 truncate text-left">
            {row.subject}
          </span>
          {row.summary && (
            <span
              dir="auto"
              className="min-w-0 truncate text-left text-muted-foreground before:mr-1 before:content-['-']"
            >
              {row.summary}
            </span>
          )}
        </span>
      </td>
      <td className={cn(fill, "relative rounded-r-sm pr-2 pl-3 text-right")}>
        {row.waiting ? (
          // The live region above the list says what it waits for.
          <span className="flex justify-end">
            <Spinner aria-hidden className="text-muted-foreground" />
          </span>
        ) : (
          <TimeAndActions row={row} short={short} full={full} labels={labels} />
        )}
      </td>
    </tr>
  );
};

/** A row's time, and in its place while selected, its action buttons. */
const TimeAndActions = ({
  row,
  short,
  full,
  labels,
}: {
  row: Row;
  short: string;
  full: string;
  labels: ActionLabels;
}) => {
  const shortcutTitle = useShortcutTitle();

  return (
    <>
      <time
        dateTime={new Date(row.issued).toISOString()}
        title={full}
        className="text-xs whitespace-nowrap text-muted-foreground tabular-nums group-data-selected:invisible"
      >
        {short}
      </time>
      {/* Not hit-testable while hidden, so a click there opens the row. */}
      <span className="pointer-events-none absolute inset-y-0 right-1 flex items-center gap-0.5 rounded-r-sm bg-linear-to-r from-transparent to-muted to-[16px] pl-4 opacity-0 group-data-selected:pointer-events-auto group-data-selected:opacity-100">
        {ACTIONS.map((action) => (
          <Button
            key={action}
            variant="ghost"
            size="icon-xs"
            // The list's keys are the keyboard's way to them.
            tabIndex={-1}
            aria-label={labels[action]}
            aria-keyshortcuts={ACTION_SHORTCUTS[action]}
            title={shortcutTitle(labels[action], ACTION_KEY_LABELS[action])}
            // Keeps focus on the row, which the keys act from.
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={(event) => {
              event.stopPropagation();
              shellCalls().runInboxAction({
                profileId: row.profileId,
                messageId: row.messageId,
                action,
              });
            }}
          >
            {ACTION_ICONS[action]}
          </Button>
        ))}
      </span>
    </>
  );
};

/**
 * Every profile's unread mail in an overlay over the page: main sends the
 * rows while it is open and keeps them, so a reload shows the same list.
 * The arrows and Gmail's keys move, open and act on the selected row.
 */
export const Inbox = ({
  inbox,
  target,
}: {
  inbox: InboxState;
  /** The overlay's document, which an action's failure is portalled into. */
  target: Document;
}) => {
  const { t } = useLingui();
  const { rows, profiles } = inbox;
  const colors = useShellState("profiles");
  const { gridRef, selectedIndex, move, rowProps } = useListSelection(
    rows.map(keyOf)
  );
  const headingId = useId();
  const emptyId = useId();
  const failure = useFailureText(inbox.notice, profiles);
  const waitingText = useWaitingText(rows);
  const dates = useDates();
  const labels = useActionLabels();
  const names = useMemo(
    () => new Map(profiles.map((profile) => [profile.id, profile.name])),
    [profiles]
  );
  const emptyText = useEmptyText(profiles);
  const colorOf = (profileId: string) =>
    colors?.profiles.find((profile) => profile.id === profileId)?.color;

  const selected = rows[selectedIndex];

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The window's shortcuts go to the menu.
    if (event.metaKey || event.ctrlKey || event.altKey || !selected) {
      return;
    }

    const message = {
      profileId: selected.profileId,
      messageId: selected.messageId,
    };
    const command = inboxKeyCommand(event);

    if (!command) {
      return;
    }

    event.preventDefault();

    if (command.kind === "action") {
      if (!selected.waiting) {
        shellCalls().runInboxAction({ ...message, action: command.action });
      }
    } else if (command.kind === "open") {
      shellCalls().openInboxMessage(message);
    } else {
      move(
        {
          next: selectedIndex + 1,
          previous: selectedIndex - 1,
          first: 0,
          last: rows.length - 1,
        }[command.to]
      );
    }
  };

  return (
    <TitledOverlay
      kind="inbox"
      titleId={headingId}
      title={t({
        message: "Unified inbox",
        comment:
          "Title of the overlay over the page that lists every profile's unread mail",
      })}
      description={
        rows.length > 0 &&
        t({
          message: plural(rows.length, {
            one: "# message",
            other: "# messages",
          }),
          comment:
            "Under the Unified inbox title: how many unread messages the list below shows",
        })
      }
    >
      <TitledOverlayBody>
        <output aria-live="polite" className="sr-only">
          {waitingText}
        </output>
        <ActionNotice id={inbox.notice?.id} text={failure} target={target} />
        {/* Its scrollbar hidden, as CommandList's is. */}
        <div className="no-scrollbar min-h-0 overflow-y-auto">
          <table
            ref={gridRef}
            // A data grid the keys move through, as ARIA's grid pattern has it.
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role
            role="grid"
            aria-label={t({
              message: "Unread messages",
              comment:
                "Accessible name of the unified inbox's list of every profile's unread mail, read by screen readers",
            })}
            aria-describedby={rows.length === 0 ? emptyId : undefined}
            tabIndex={rows.length === 0 ? 0 : -1}
            className="w-full table-fixed border-separate border-spacing-0 outline-none"
          >
            <colgroup>
              <col className="w-[92px]" />
              {/* Narrower where the overlay's container, and so the card,
                  is under 508px wide, which would leave the subject under
                  120px beside 200px of senders. */}
              <col className="w-[120px] @min-[508px]:w-[200px]" />
              <col />
              <col className="w-20" />
            </colgroup>
            <tbody>
              {rows.map((row, index) => {
                const key = keyOf(row);

                return (
                  <InboxRow
                    key={key}
                    row={row}
                    profileName={names.get(row.profileId) ?? ""}
                    profileColor={colorOf(row.profileId)}
                    senderIcons={inbox.senderIcons}
                    dates={dates}
                    labels={labels}
                    selection={rowProps(key, index)}
                    onKeyDown={onKeyDown}
                  />
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <Empty id={emptyId}>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <InboxIcon />
                </EmptyMedia>
                <EmptyTitle>{emptyText.title}</EmptyTitle>
                <EmptyDescription>{emptyText.description}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          <MoreNotes profiles={profiles} />
        </div>
      </TitledOverlayBody>
    </TitledOverlay>
  );
};

/** The titlebar's button that opens the unified inbox, or closes it. */
export const InboxButton = ({
  open,
  profileCount,
  shortcut,
}: {
  open: boolean;
  profileCount: number;
  shortcut: string | undefined;
}) => {
  const { t } = useLingui();

  if (profileCount < 2) {
    return null;
  }

  const label = t({
    message: "Unified inbox",
    comment:
      "Accessible name and tooltip of the inbox button in the title bar, pressed while the list of every profile's unread mail shows",
  });

  return (
    <TitlebarButton
      data-opens="inbox"
      pressed={open}
      label={label}
      shortcut={shortcut}
      onClick={() => {
        shellCalls().setInboxOpen({ open: !open });
      }}
    >
      <InboxIcon />
    </TitlebarButton>
  );
};
