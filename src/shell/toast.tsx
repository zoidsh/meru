import { useLingui } from "@lingui/react/macro";
import { noop } from "es-toolkit";
import { useEffect } from "react";

import type { LicenseStanding } from "#contract/entitlement.ts";
import type { ShellState } from "#contract/shell.ts";
import { offersUpgrade } from "#core/overlay.ts";
import { useLicenseStatus } from "#shared/license-status.ts";
import {
  Toast as ToastRoot,
  ToastAction,
  ToastContent,
  ToastPortal,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  createToastManager,
  useToastManager,
} from "#ui/toast.tsx";

import { shellCalls } from "./sync.ts";

const notices = createToastManager();

const lapsed = (status: LicenseStanding["status"]): LicenseStanding => ({
  status,
  unconfirmedReason: null,
  trialDaysLeft: null,
  downgradePending: false,
  hasLicenseKey: status === "refused",
});

const NoticeList = () => {
  const { toasts } = useToastManager();

  return toasts.map((notice) => (
    <ToastRoot key={notice.id} toast={notice}>
      <ToastContent>
        {/* The view main sizes for the toast holds two lines, so a long page
            title is cut at the second, keeping "Bookmarked" in sight. */}
        <ToastTitle className="line-clamp-2 min-w-0 flex-1" />
        <ToastAction />
      </ToastContent>
    </ToastRoot>
  ));
};

/**
 * A short notice, drawn in the overlay's view, which main sizes to the toast
 * alone and closes once it has been read; it never closes itself, so it
 * does not slide away from a view still shown.
 */
export const Toast = ({
  message,
  title,
  target,
}: Extract<ShellState["overlay"], { kind: "toast" }> & {
  /** The overlay's document, which the toast is portalled into. */
  target: Document;
}) => {
  const { t } = useLingui();
  const page = title ?? "";
  // What a retry from the card at launch found, in Settings' own words.
  const refused = useLicenseStatus(lapsed("refused")).title;
  const ended = useLicenseStatus(lapsed("trialEnded")).title;
  const text = {
    "no-room": t({
      message: "Not enough room to split",
      comment:
        "Short notice at the foot of the window when a split would leave a pane too small; at most two lines of a narrow notice",
    }),
    bookmarked: t({
      message: `Bookmarked ${page}`,
      comment:
        "Short notice at the foot of the window once the selected tab's page is bookmarked; {page} is the page's title",
    }),
    "bookmark-removed": t({
      message: "Bookmark removed",
      comment:
        "Short notice at the foot of the window once the selected tab's page is no longer bookmarked; at most two lines of a narrow notice",
    }),
    "downloads-folder-missing": t({
      message: "Saved to Downloads because your folder isn't available",
      comment:
        "Short notice at the foot of the window when the folder chosen in Settings for downloads is missing or cannot be written, so a download went to the system's Downloads folder; at most two lines of a narrow notice",
    }),
    "one-profile": t({
      message:
        "The free version uses one profile. Upgrade to Meru Pro to add more.",
      comment:
        "Short notice at the foot of the window when Gmail's Add another account is clicked on the free version, which adds no profile; at most two lines of a narrow notice",
    }),
    "email-links-pro": t({
      message: "Opening email links in Meru needs Meru Pro.",
      comment:
        "Short notice at the foot of the window when an email link clicked outside Meru is not opened, as the free version opens none; at most two lines of a narrow notice",
    }),
    "meru-links-pro": t({
      message: "Opening Meru links needs Meru Pro.",
      comment:
        "Short notice at the foot of the window when a Meru link (one that opens a message or a Google app in Meru, as Copy Message Link makes) is clicked outside Meru and not opened, as the free version opens none; at most two lines of a narrow notice",
    }),
    "web-links-pro": t({
      message: "Opening links sent to Meru needs Meru Pro.",
      comment:
        "Short notice at the foot of the window when a web link the system sent to Meru, as the default browser, is not opened, as the free version opens none; at most two lines of a narrow notice",
    }),
    "link-account-missing": t({
      message: "Meru couldn't find the account for that link.",
      comment:
        "Short notice at the foot of the window when a Meru link clicked outside Meru names an email account Meru cannot match to a profile (none signed in to it, or its profile turned off or not checking mail), so nothing opens; at most two lines of a narrow notice",
    }),
    "link-refused": t({
      message: "Meru couldn't open that link.",
      comment:
        "Short notice at the foot of the window when a link clicked outside Meru (a web link sent to Meru as the default browser, or a Meru link) names a page Meru does not open, such as a Google sign-out, a download or a site other than Google's apps, so nothing opens; at most two lines of a narrow notice",
    }),
    "screen-source-gone": t({
      message: "That window is no longer open.",
      comment:
        "Short notice at the foot of the window when the window or screen chosen to share in a meeting closed before Share was clicked, so nothing is shared",
    }),
    "pro-ends-trial-ended": t({
      message:
        "Your trial has ended. Pro features turn off when you quit Meru.",
      comment:
        "Short notice at the foot of the window when the Meru Pro trial ends while Meru is running; what Pro unlocked stays on until Meru is quit; at most two lines of a narrow notice",
    }),
    "pro-ends-license-refused": t({
      message:
        "Your license can't be used. Pro features turn off when you quit Meru.",
      comment:
        "Short notice at the foot of the window when the license server stops accepting the license (a refund, or the device removed) while Meru is running; at most two lines of a narrow notice",
    }),
    "pro-ends-license-unconfirmed": t({
      message:
        "Meru couldn't confirm your license. Pro features turn off when you quit Meru.",
      comment:
        "Short notice at the foot of the window when the license could not be confirmed for 14 days, as Meru could not reach its server, while Meru is running; at most two lines of a narrow notice",
    }),
    "pro-ends-trial-unconfirmed": t({
      message:
        "Meru couldn't confirm your trial. Pro features turn off when you quit Meru.",
      comment:
        "Short notice at the foot of the window when the trial could not be confirmed for 14 days, as Meru could not reach its server, while Meru is running; at most two lines of a narrow notice",
    }),
    "pro-ends-date-wrong": t({
      message:
        "Your computer's date looks wrong. Pro features turn off when you quit Meru.",
      comment:
        "Short notice at the foot of the window when the computer's clock reads well before the license or trial was last confirmed, while Meru is running; at most two lines of a narrow notice",
    }),
    "license-refused": refused,
    "trial-ended": ended,
    "message-sent": t({
      message: "Message sent",
      comment:
        "Short notice at the foot of the window once an email written in a compose window of its own is sent, that window having closed; beside it an Undo button",
    }),
  }[message];

  const upgrade = offersUpgrade(message)
    ? t({
        message: "Upgrade",
        comment:
          "Button on a short notice at the foot of the window saying a feature needs Meru Pro; it opens Meru Pro's pricing in the default browser",
      })
    : undefined;
  const undo =
    message === "message-sent"
      ? t({
          message: "Undo",
          comment:
            "Button on the short notice saying an email was sent; it takes the send back and shows its compose window again",
        })
      : undefined;

  useEffect(() => {
    const id = notices.add({
      title: text,
      timeout: 0,
      ...(upgrade && {
        actionProps: {
          children: upgrade,
          onClick: () => {
            const calls = shellCalls();

            calls.openMeruPro(undefined).catch(noop);
            calls.closeOverlay({});
          },
        },
      }),
      ...(undo && {
        actionProps: {
          children: undo,
          onClick: () => {
            shellCalls().undoSent({}).catch(noop);
          },
        },
      }),
    });

    return () => {
      notices.close(id);
    };
  }, [text, upgrade, undo]);

  return (
    <ToastProvider toastManager={notices}>
      <ToastPortal container={target.body}>
        <ToastViewport
          aria-label={t({
            message: "Notifications",
            comment:
              "Accessible name of the region at the foot of the window that holds Meru's short notices, such as one saying there is not enough room to split",
          })}
        >
          <NoticeList />
        </ToastViewport>
      </ToastPortal>
    </ToastProvider>
  );
};
