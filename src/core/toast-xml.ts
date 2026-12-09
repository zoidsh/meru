export interface ToastContent {
  /**
   * The notification's `id` option, which Electron makes the toast's tag and
   * finds again in a pressed button's `tag`.
   */
  id: string;
  title: string;
  body: string;
  /** Labels of its buttons, in order. */
  actions?: readonly string[] | undefined;
  timeoutType?: "never" | undefined;
  /** The `file:` URL of the sound Windows plays with it. */
  audio: string;
}

// XML 1.0 holds none of these, and one would fail the whole toast.
const NOT_IN_XML =
  /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

const escapeText = (value: string) =>
  value
    .replaceAll(NOT_IN_XML, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");

const escapeAttribute = (value: string) =>
  escapeText(value)
    .replaceAll('"', "&quot;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\t", "&#9;");

const element = (name: string, attributes: Record<string, string>) =>
  `<${name}${Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`)
    .join("")}/>`;

const text = (value: string) => `<text>${escapeText(value)}</text>`;

/**
 * A Windows toast as Electron 45 builds one from the same options (its
 * `GetToastXml`), so it looks and acts the same, plus the sound Windows plays
 * with it, which Electron offers no option for but `toastXml`.
 */
export const toastXml = ({
  id,
  title,
  body,
  actions = [],
  timeoutType,
  audio,
}: ToastContent) => {
  const isReminder = timeoutType === "never";
  const lines =
    title && body ? [title, body] : [title || body || "[no message]"];
  const buttons = [
    // Windows labels a system dismiss with an empty content itself.
    ...(isReminder
      ? [
          element("action", {
            activationType: "system",
            arguments: "dismiss",
            content: "",
          }),
        ]
      : []),
    ...actions.map((label, index) =>
      element("action", {
        activationType: "foreground",
        arguments: `type=action&action=${index}&tag=${id}`,
        content: label,
      })
    ),
  ];

  return [
    isReminder ? '<toast scenario="reminder">' : "<toast>",
    '<visual><binding template="ToastGeneric">',
    ...lines.map(text),
    "</binding></visual>",
    buttons.length > 0 ? `<actions>${buttons.join("")}</actions>` : "",
    element("audio", { src: audio }),
    "</toast>",
  ].join("");
};
