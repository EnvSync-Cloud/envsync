export const PROJECT_NAME = 100;
export const PROJECT_DESCRIPTION = 500;
export const PUBLIC_KEY = 2000;

type Named = { id?: string; name: string };
const taken = (name: string, others: readonly Named[], own?: string) =>
  others.some((one) => one.id !== own && one.name.toLowerCase() === name.toLowerCase());

/** What is wrong with a project's name, or null. `own` is the project being renamed. */
export function projectNameProblem(text: string, projects: readonly Named[], own?: string) {
  const name = text.trim();
  if (!name) return "Give the project a name.";
  if (name.length < 2) return "Use at least 2 characters.";
  if (name.length > PROJECT_NAME) return `Names stop at ${PROJECT_NAME} characters.`;
  if (!/^[a-z0-9][a-z0-9 _-]*[a-z0-9]$/i.test(name)) {
    return "Use letters, numbers, spaces, - and _. Start and end with a letter or a number.";
  }
  return taken(name, projects, own) ? "A project already has that name." : null;
}

export function descriptionProblem(text: string) {
  if (!text.trim()) return "Say what it is in a few words.";
  return text.trim().length > PROJECT_DESCRIPTION
    ? `Descriptions stop at ${PROJECT_DESCRIPTION} characters.`
    : null;
}

export function environmentNameProblem(text: string, environments: readonly Named[], own?: string) {
  const name = text.trim();
  if (name.length < 2) return "Use at least 2 characters.";
  if (name.length > 50) return "Names stop at 50 characters.";
  return taken(name, environments, own) ? "This project already has one with that name." : null;
}
