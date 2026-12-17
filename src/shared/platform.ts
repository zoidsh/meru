import type { Platform } from "#core/platform.ts";

/** The platform a renderer's preload stamps on its document before it runs. */
export const documentPlatform = (): Platform => {
  const { platform } = document.documentElement.dataset;

  return platform === "darwin" || platform === "win32" ? platform : "linux";
};
