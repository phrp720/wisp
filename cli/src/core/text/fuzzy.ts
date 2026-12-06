/** How well `needle` matches `text` as a subsequence, or undefined when it does not. */
export function score(text: string, needle: string): number | undefined {
  if (!needle) return 0;
  const haystack = text.toLowerCase();
  let total = 0;
  let position = -1;
  let streak = 0;

  for (const char of needle) {
    const found = haystack.indexOf(char, position + 1);
    if (found === -1) return undefined;
    streak = found === position + 1 ? streak + 1 : 0;
    const wordStart = found === 0 || /[\s›/_.-]/.test(haystack[found - 1] ?? "");
    total += 1 + streak * 2 + (wordStart ? 3 : 0);
    position = found;
  }

  // Shorter texts with the same matches are closer to what was meant.
  return total - haystack.length * 0.01;
}
