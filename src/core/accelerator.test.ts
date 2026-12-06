import { describe, expect, it } from "vitest";

import {
  acceleratorIdentity,
  acceleratorParts,
  ariaKeyShortcut,
  formatAccelerator,
  matchesAccelerator,
} from "./accelerator.ts";
import type { KeyInput } from "./accelerator.ts";

const press = (
  key: string,
  code: string,
  modifiers: Partial<Pick<KeyInput, "control" | "shift" | "alt" | "meta">> = {}
): KeyInput => ({
  type: "keyDown",
  key,
  code,
  control: false,
  shift: false,
  alt: false,
  meta: false,
  isAutoRepeat: false,
  ...modifiers,
});

describe(matchesAccelerator, () => {
  it("hears Space, which a key event calls a space", () => {
    expect(
      matchesAccelerator(
        "Control+Space",
        press(" ", "Space", { control: true }),
        false
      )
    ).toBeTruthy();
    expect(
      matchesAccelerator("Control+Space", press(" ", "Space"), false)
    ).toBeFalsy();
  });

  it("reads CommandOrControl as Command on macOS and Control elsewhere", () => {
    const commandR = press("r", "KeyR", { meta: true });
    const controlR = press("r", "KeyR", { control: true });

    expect(
      matchesAccelerator("CommandOrControl+R", commandR, true)
    ).toBeTruthy();
    expect(
      matchesAccelerator("CommandOrControl+R", controlR, true)
    ).toBeFalsy();
    expect(
      matchesAccelerator("CommandOrControl+R", controlR, false)
    ).toBeTruthy();
    expect(
      matchesAccelerator("CommandOrControl+R", commandR, false)
    ).toBeFalsy();
  });

  it("wants exactly the accelerator's modifiers", () => {
    const tab = press("Tab", "Tab", { control: true });

    expect(matchesAccelerator("Ctrl+Tab", tab, true)).toBeTruthy();
    expect(
      matchesAccelerator("Ctrl+Tab", { ...tab, shift: true }, true)
    ).toBeFalsy();
    expect(
      matchesAccelerator("Ctrl+Shift+Tab", { ...tab, shift: true }, true)
    ).toBeTruthy();
    expect(
      matchesAccelerator("Ctrl+Tab", press("Tab", "Tab"), true)
    ).toBeFalsy();
  });

  it("matches a shifted key by where it is, and a letter by what it typed", () => {
    expect(
      matchesAccelerator(
        "CommandOrControl+Shift+,",
        press("<", "Comma", { meta: true, shift: true }),
        true
      )
    ).toBeTruthy();
    expect(
      matchesAccelerator(
        "Command+Shift+]",
        press("}", "BracketRight", { meta: true, shift: true }),
        true
      )
    ).toBeTruthy();
    expect(
      matchesAccelerator(
        "CommandOrControl+Shift+W",
        press("W", "KeyW", { control: true, shift: true }),
        false
      )
    ).toBeTruthy();
    // On AZERTY the key that types w sits where QWERTY has z, and z where
    // QWERTY has w.
    expect(
      matchesAccelerator(
        "CommandOrControl+W",
        press("w", "KeyZ", { meta: true }),
        true
      )
    ).toBeTruthy();
    expect(
      matchesAccelerator(
        "CommandOrControl+W",
        press("z", "KeyW", { meta: true }),
        true
      )
    ).toBeFalsy();
  });

  it("matches a digit by where it is, since Shift types its symbol", () => {
    expect(
      matchesAccelerator(
        "Control+Shift+2",
        press("@", "Digit2", { control: true, shift: true }),
        true
      )
    ).toBeTruthy();
  });

  it("matches a digit typed by that digit alone, as on Programmer Dvorak, whose Shift and 2 types 7", () => {
    const sevenOnTwo = press("7", "Digit2", { control: true, shift: true });

    expect([
      matchesAccelerator("Control+Shift+7", sevenOnTwo, true),
      matchesAccelerator("Control+Shift+2", sevenOnTwo, true),
    ]).toStrictEqual([true, false]);
  });

  it("matches an arrow by the name a key event gives it, ArrowLeft for Electron's Left", () => {
    expect([
      matchesAccelerator(
        "Control+Alt+Left",
        press("ArrowLeft", "ArrowLeft", { control: true, alt: true }),
        false
      ),
      matchesAccelerator(
        "Control+Alt+Shift+Down",
        press("ArrowDown", "ArrowDown", {
          control: true,
          alt: true,
          shift: true,
        }),
        false
      ),
      matchesAccelerator(
        "Control+Alt+Left",
        press("ArrowRight", "ArrowRight", { control: true, alt: true }),
        false
      ),
      matchesAccelerator(
        "Control+Alt+Left",
        press("ArrowLeft", "ArrowLeft", { alt: true }),
        false
      ),
    ]).toStrictEqual([true, true, false, false]);
  });

  it("matches a function key by its name, alone or with modifiers", () => {
    expect([
      matchesAccelerator("F5", press("F5", "F5"), false),
      matchesAccelerator("F3", press("F3", "F3"), false),
      matchesAccelerator(
        "Control+F3",
        press("F3", "F3", { control: true }),
        false
      ),
      matchesAccelerator(
        "Control+Shift+F3",
        press("F3", "F3", { control: true, shift: true }),
        false
      ),
      matchesAccelerator("F3", press("F3", "F3", { control: true }), false),
    ]).toStrictEqual([true, true, true, true, false]);
  });

  it("matches a bracket or a comma by where it is, on a layout that types another character there", () => {
    // Where QWERTY has [ and ], QWERTZ types ü and +, AZERTY a dead
    // circumflex and $; AZERTY's , key is QWERTY's M, its ; key QWERTY's ,.
    expect([
      matchesAccelerator(
        "Control+Command+[",
        press("ü", "BracketLeft", { control: true, meta: true }),
        true
      ),
      matchesAccelerator(
        "Control+Command+[",
        press("Dead", "BracketLeft", { control: true, meta: true }),
        true
      ),
      matchesAccelerator(
        "Control+Command+]",
        press("+", "BracketRight", { control: true, meta: true }),
        true
      ),
      matchesAccelerator(
        "Control+Alt+Shift+,",
        press(".", "Comma", { control: true, alt: true, shift: true }),
        false
      ),
      matchesAccelerator(
        "Control+Alt+Shift+,",
        press("?", "KeyM", { control: true, alt: true, shift: true }),
        false
      ),
    ]).toStrictEqual([true, true, true, true, false]);
  });

  it("matches the keypad's plus and minus by where they are, not by the plus or minus they type", () => {
    const keypadPlus = press("+", "NumpadAdd", { meta: true });
    const keypadMinus = press("-", "NumpadSubtract", { control: true });

    expect([
      matchesAccelerator("CommandOrControl+numadd", keypadPlus, true),
      matchesAccelerator("CommandOrControl+numsub", keypadMinus, false),
      matchesAccelerator("CommandOrControl+numadd", keypadMinus, false),
      matchesAccelerator(
        "CommandOrControl+numadd",
        press("+", "Equal", { meta: true, shift: true }),
        true
      ),
      matchesAccelerator(
        "CommandOrControl+numsub",
        press("-", "Minus", { control: true }),
        false
      ),
      matchesAccelerator(
        "CommandOrControl+numadd",
        press("+", "NumpadAdd"),
        true
      ),
    ]).toStrictEqual([true, true, false, false, false, false]);
  });

  it("acts on the press alone", () => {
    expect(
      matchesAccelerator(
        "Ctrl+Tab",
        { ...press("Tab", "Tab", { control: true }), type: "keyUp" },
        true
      )
    ).toBeFalsy();
  });
});

describe(ariaKeyShortcut, () => {
  it("names the keys as aria-keyshortcuts does, Command as Meta on macOS and Control elsewhere", () => {
    expect(
      [
        "CmdOrCtrl+R",
        "CommandOrControl+Shift+W",
        "Alt+Up",
        "Ctrl+Shift+Tab",
      ].map((accelerator) => [
        ariaKeyShortcut(accelerator, "darwin"),
        ariaKeyShortcut(accelerator, "linux"),
      ])
    ).toStrictEqual([
      ["Meta+R", "Control+R"],
      ["Shift+Meta+W", "Control+Shift+W"],
      ["Alt+ArrowUp", "Alt+ArrowUp"],
      ["Control+Shift+Tab", "Control+Shift+Tab"],
    ]);
  });
});

describe(formatAccelerator, () => {
  it("shows macOS's symbols in its order, and names elsewhere", () => {
    expect(
      ["CmdOrCtrl+S", "CommandOrControl+Shift+W", "Ctrl+Shift+Tab"].map(
        (accelerator) => [
          formatAccelerator(accelerator, "darwin"),
          formatAccelerator(accelerator, "win32"),
        ]
      )
    ).toStrictEqual([
      ["⌘S", "Ctrl+S"],
      ["⇧⌘W", "Ctrl+Shift+W"],
      ["⌃⇧⇥", "Ctrl+Shift+Tab"],
    ]);
  });

  it.each([
    ["Alt+Up", "⌥↑", "Alt+Up"],
    ["Alt+Down", "⌥↓", "Alt+Down"],
    ["CmdOrCtrl+Left", "⌘←", "Ctrl+Left"],
    ["CmdOrCtrl+Right", "⌘→", "Ctrl+Right"],
    ["CmdOrCtrl+Backspace", "⌘⌫", "Ctrl+Backspace"],
    ["Shift+Delete", "⇧⌦", "Shift+Delete"],
    ["CmdOrCtrl+Enter", "⌘↩", "Ctrl+Enter"],
    ["Return", "↩", "Return"],
    ["Escape", "⎋", "Escape"],
    ["Esc", "⎋", "Esc"],
    ["Ctrl+Space", "⌃Space", "Ctrl+Space"],
    ["CmdOrCtrl+Plus", "⌘+", "Ctrl++"],
  ])("shows %s as %s on macOS and %s elsewhere", (accelerator, mac, other) => {
    expect([
      formatAccelerator(accelerator, "darwin"),
      formatAccelerator(accelerator, "linux"),
    ]).toStrictEqual([mac, other]);
  });
});

describe(acceleratorParts, () => {
  it.each([
    ["Shift+CommandOrControl+G", ["⇧", "⌘", "G"], ["Ctrl", "Shift", "G"]],
    ["Control+Command+L", ["⌃", "⌘", "L"], ["Ctrl", "Super", "L"]],
    [
      "CommandOrControl+Alt+Shift+N",
      ["⌥", "⇧", "⌘", "N"],
      ["Ctrl", "Alt", "Shift", "N"],
    ],
    ["Control+Shift+1", ["⌃", "⇧", "1"], ["Ctrl", "Shift", "1"]],
    [
      "CommandOrControl+Shift+Enter",
      ["⇧", "⌘", "↩"],
      ["Ctrl", "Shift", "Enter"],
    ],
    ["Ctrl+Shift+Tab", ["⌃", "⇧", "⇥"], ["Ctrl", "Shift", "Tab"]],
    ["Alt+Left", ["⌥", "←"], ["Alt", "Left"]],
    ["CommandOrControl+Plus", ["⌘", "+"], ["Ctrl", "+"]],
    ["CommandOrControl+-", ["⌘", "-"], ["Ctrl", "-"]],
    ["F11", ["F11"], ["F11"]],
    ["F5", ["F5"], ["F5"]],
    ["Control+F3", ["⌃", "F3"], ["Ctrl", "F3"]],
    ["Control+Shift+F3", ["⌃", "⇧", "F3"], ["Ctrl", "Shift", "F3"]],
    ["Control+Alt+Left", ["⌃", "⌥", "←"], ["Ctrl", "Alt", "Left"]],
    [
      "Control+Alt+Shift+Down",
      ["⌃", "⌥", "⇧", "↓"],
      ["Ctrl", "Alt", "Shift", "Down"],
    ],
    [
      "Control+Alt+Shift+Enter",
      ["⌃", "⌥", "⇧", "↩"],
      ["Ctrl", "Alt", "Shift", "Enter"],
    ],
    [
      "Control+Shift+Command+F",
      ["⌃", "⇧", "⌘", "F"],
      ["Ctrl", "Shift", "Super", "F"],
    ],
    ["Control+Command+[", ["⌃", "⌘", "["], ["Ctrl", "Super", "["]],
    ["Control+Alt+1", ["⌃", "⌥", "1"], ["Ctrl", "Alt", "1"]],
  ])(
    "splits %s one part per key on macOS and elsewhere",
    (accelerator, mac, other) => {
      expect([
        acceleratorParts(accelerator, "darwin"),
        acceleratorParts(accelerator, "win32"),
      ]).toStrictEqual([mac, other]);
    }
  );

  it("joins into what formatAccelerator shows, on every platform", () => {
    const sample = [
      "Shift+CommandOrControl+G",
      "Control+Command+L",
      "Alt+Right",
      "CommandOrControl+Shift+,",
      "CommandOrControl+Plus",
      "Ctrl+Tab",
    ];

    for (const platform of ["darwin", "win32", "linux"] as const) {
      expect(
        sample.map((accelerator) =>
          acceleratorParts(accelerator, platform).join(
            platform === "darwin" ? "" : "+"
          )
        )
      ).toStrictEqual(
        sample.map((accelerator) => formatAccelerator(accelerator, platform))
      );
    }
  });
});

describe(acceleratorIdentity, () => {
  it("is the same however an accelerator spells the same keys", () => {
    expect([
      acceleratorIdentity("CmdOrCtrl+Shift+W", true),
      acceleratorIdentity("Shift+Command+w", true),
      acceleratorIdentity("CommandOrControl+Shift+W", false),
      acceleratorIdentity("Control+Return", false),
      acceleratorIdentity("Ctrl+Enter", false),
      acceleratorIdentity("Control++", false),
      acceleratorIdentity("Control+Plus", false),
    ]).toStrictEqual([
      "shift+meta+w",
      "shift+meta+w",
      "control+shift+w",
      "control+enter",
      "control+enter",
      "control+plus",
      "control+plus",
    ]);
  });

  it("knows no modifier Electron does not", () => {
    expect(acceleratorIdentity("Hyper+W", true)).toBeUndefined();
  });
});
