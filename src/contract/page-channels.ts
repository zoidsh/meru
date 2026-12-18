// Apart from the schema in page.ts, so the scroll-edge preload carries no zod.

export type { ScrollEdge } from "#core/scroll-edge.ts";

export const PAGE_CHANNELS = {
  /** Page to main: a `ScrollEdge`, whenever it changes and as each document starts. */
  scrollEdge: "page:scroll-edge",
} as const;
