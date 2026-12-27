/** Ranking of labels against a typed query. */

/** Below this Dice similarity a fuzzy match is treated as noise and dropped. */
const FUZZY_THRESHOLD = 0.34;

/**
 * How well a lowercase `label` answers a lowercase `query`: it starts with it, contains it, a tag
 * does, or enough of their letter pairs agree. 0 means no match.
 */
export function matchScore(query: string, label: string, tags: readonly string[] = []): number {
  if (label.startsWith(query)) {
    return 4;
  }
  if (label.includes(query)) {
    return 3;
  }
  for (const tag of tags) {
    if (tag === query) {
      return 2.5;
    }
    if (tag.includes(query)) {
      return 2;
    }
  }
  const words = label.split(/\s+/);
  let best = diceSimilarity(query, label);
  for (const word of words) {
    best = Math.max(best, diceSimilarity(query, word));
  }
  return best >= FUZZY_THRESHOLD ? best : 0;
}

/** Adjacent-character bigrams of a string: `"night"` -> `["ni","ig","gh","ht"]`. */
function bigrams(value: string): readonly string[] {
  const pairs: string[] = [];
  for (let index = 0; index < value.length - 1; index += 1) {
    pairs.push(value.slice(index, index + 2));
  }
  return pairs;
}

/**
 * Sorensen-Dice coefficient over character bigrams: `2*|A intersect B| / (|A|+|B|)`, in `[0, 1]`.
 * A robust "percent of shared adjacent-letter pairs" that tolerates typos and reordering.
 */
function diceSimilarity(first: string, second: string): number {
  if (first === second) {
    return 1;
  }
  const left = bigrams(first);
  const right = bigrams(second);
  if (left.length === 0 || right.length === 0) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const pair of left) {
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  let intersection = 0;
  for (const pair of right) {
    const remaining = counts.get(pair) ?? 0;
    if (remaining > 0) {
      counts.set(pair, remaining - 1);
      intersection += 1;
    }
  }
  return (2 * intersection) / (left.length + right.length);
}
