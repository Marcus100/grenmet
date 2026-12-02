/** Word breaks in a name or an email local part, for the initials. */
const NAME_SEPARATORS = /[\s._-]+/u;

/** Initials for the fallback: first letters of the first two words of the name, else of the email. */
export function initialsFor(name: string | null, email: string): string {
  const source = name?.trim() || email.split("@")[0] || "";
  const words = source.split(NAME_SEPARATORS).filter(Boolean);
  const letters = words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
  return letters || "?";
}
