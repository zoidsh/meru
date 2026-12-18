/** Whether `value` is an object with string keys, as JSON or IPC carries one. */
export const isRecord = (
  value: unknown
): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
