export const isEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());

export const PASSWORD_HINT =
  "At least 8 characters, with a capital letter, a small letter, a number and a symbol.";

/** What the API would refuse a new password for, or null. */
export function passwordProblem(password: string) {
  const short = 8 - password.length;
  if (short > 0) return `${short} more ${short === 1 ? "character" : "characters"} to go.`;
  const missing = [
    !/[A-Z]/.test(password) && "a capital letter",
    !/[a-z]/.test(password) && "a small letter",
    !/[0-9]/.test(password) && "a number",
    // The API counts only these.
    !/[!@#$%^&*(),.?":{}|<>]/.test(password) && "a symbol, such as ! or ?",
  ].filter((one) => one !== false);
  if (missing.length === 0) return null;
  const last = missing.pop();
  return `Add ${missing.length ? `${missing.join(", ")} and ${last}` : last}.`;
}
