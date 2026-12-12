/**
 * Names of content library assets.
 */

/**
 * Derives a valid, unique asset name (`^[a-z][A-Za-z0-9]*`) from a file name: strips the extension
 * and any non-alphanumeric characters, lowercases the first letter, and falls back to `texture` when
 * nothing usable remains. A collision is resolved by a numeric suffix so a second `spark.png` becomes
 * `spark2`.
 */
export function uniqueAssetName(fileName: string, existing: readonly string[]): string {
  const base = fileName.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9]/g, "");
  const sanitized = /^[a-z]/.test(base)
    ? base
    : /^[A-Za-z]/.test(base)
      ? base.charAt(0).toLowerCase() + base.slice(1)
      : `texture${base}`;
  const taken = new Set(existing);
  if (!taken.has(sanitized)) {
    return sanitized;
  }
  for (let index = 2; ; index += 1) {
    const candidate = `${sanitized}${index.toString()}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}
