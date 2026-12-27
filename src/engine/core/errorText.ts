/** The text of anything a `catch` receives. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
