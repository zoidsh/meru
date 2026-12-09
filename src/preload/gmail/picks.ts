/** Quick settings is a menu and the full theme picker a dialog. */
const PICKER = '[role="menu"], [role="dialog"]';

/** Where a key types rather than picks, compose's fields among them. */
const TYPING =
  '[contenteditable], textarea, input:not([type="radio"], [type="checkbox"])';

const EVERY_MS = 100;

/** The reads at 500 ms and 1,500 ms, which also load clipped bodies, as a press did before. */
const FULL_READS = new Set([5, 15]);

const LAST_READ = 15;

/**
 * Follows a pick in Gmail's theme picker, by a press or by Enter or Space in
 * a menu or dialog, which Gmail applies with no move, 285 to 501 ms after
 * it live: `read` at the next frame and every 100 ms until 1,500 ms after
 * it, `full` at the frame, 500 ms and 1,500 ms. The next press starts over.
 */
export const followPicks = (
  root: Pick<Document, "addEventListener">,
  read: (full: boolean) => void,
  frame: (callback: () => void) => void
) => {
  let framed = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const picked = () => {
    if (!framed) {
      framed = true;
      frame(() => {
        framed = false;
        read(true);
      });
    }

    let reads = 0;

    clearInterval(timer);
    timer = setInterval(() => {
      reads += 1;
      read(FULL_READS.has(reads));

      if (reads === LAST_READ) {
        clearInterval(timer);
      }
    }, EVERY_MS);
  };
  const options = { capture: true, passive: true };

  root.addEventListener("pointerup", picked, options);
  // On its keydown, since a native button acts on Enter then: a press that
  // closes its dialog leaves the keyup outside it.
  root.addEventListener(
    "keydown",
    (event) => {
      const target = event.target as Partial<Element> | null;

      if (
        (event.key === "Enter" || event.key === " ") &&
        target?.closest?.(PICKER) &&
        !target.closest(TYPING)
      ) {
        picked();
      }
    },
    options
  );
};
