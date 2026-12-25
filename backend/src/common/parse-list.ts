/** Splits a comma-separated setting into its trimmed, non-empty entries. */
export function parseList(value: string | undefined): string[] {
  return (value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}
