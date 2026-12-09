import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Runs a program by its name, never through a shell, and gives its output. */
export interface CommandRunner {
  /**
   * Rejects as `execFile` does: with `code` `ENOENT` when the program is
   * missing, and with `killed` once it ran past `timeout` and was stopped.
   */
  run: (
    file: string,
    args: readonly string[],
    timeout: number
  ) => Promise<string>;
}

export const createCommandRunner = (): CommandRunner => ({
  run: async (file, args, timeout) => {
    const { stdout } = await execFileAsync(file, args, {
      timeout,
      encoding: "utf-8",
      // A console program run from a window app on Windows otherwise flashes
      // a console window, which can take the focus.
      windowsHide: true,
    });

    return stdout;
  },
});
