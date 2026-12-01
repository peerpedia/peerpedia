/** An error whose message is written for the plugin interface. */
export class UserFacingError extends Error {}

export function userErrorMessage(
  error: unknown,
  fallback: string = "The operation could not be completed.",
): string {
  if (error instanceof UserFacingError) return error.message;
  return fallback;
}
