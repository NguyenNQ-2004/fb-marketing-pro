/**
 * Resolves nested Spintax syntax such as `{Xin chào|Chào cả nhà}` or
 * `{Hôm nay|{Đặt ngay|Nhắn quán}}` into a single variant. Braces without `|`
 * are preserved verbatim.
 */
export function resolveSpintax(
  input: string,
  randomFn: () => number = Math.random
): string {
  if (!input || !input.includes('{') || !input.includes('|')) {
    return input;
  }
  let output = input;
  const innermost = /\{([^{}]*\|[^{}]*)\}/g;
  for (let pass = 0; pass < 16; pass++) {
    let changed = false;
    output = output.replace(innermost, (_match, body: string) => {
      changed = true;
      const options = body.split('|');
      const idx = Math.min(
        options.length - 1,
        Math.max(0, Math.floor(randomFn() * options.length))
      );
      return options[idx] ?? '';
    });
    if (!changed) break;
  }
  return output;
}

export function hasSpintax(input: string): boolean {
  return /\{[^{}]*\|[^{}]*\}/.test(input);
}

/**
 * Returns a Fisher-Yates shuffled shallow copy without mutating the input array.
 */
export function shuffleArray<T>(
  items: readonly T[],
  randomFn: () => number = Math.random
): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.max(0, Math.floor(randomFn() * (i + 1))));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}
