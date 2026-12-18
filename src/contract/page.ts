import { z } from "zod/mini";

import type { ScrollEdge } from "./page-channels.ts";

export { PAGE_CHANNELS } from "./page-channels.ts";
export type { ScrollEdge } from "./page-channels.ts";

/** Page to main: whether the page under the pointer can still scroll sideways. */
export const SCROLL_EDGE_SCHEMA = z.strictObject({
  canScrollLeft: z.boolean(),
  canScrollRight: z.boolean(),
}) satisfies z.ZodMiniType<ScrollEdge>;
