import { ApiError } from "./api";

/** A sentence for the user about a failed request. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    switch (e.code) {
      case "logged_out": return "Your session ended. Taking you to sign in.";
      case "forbidden": return "This request was refused for security reasons. Reload the page.";
      case "network": return "Can't reach the mail server. Check your connection.";
      case "not_found": return "This message no longer exists. It may have been moved or deleted.";
      default: return "Something went wrong loading mail. Try again.";
    }
  }
  return "Something went wrong loading mail. Try again.";
}
