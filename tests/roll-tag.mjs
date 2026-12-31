// Synthetic tag bytes. Both private fields are placeholders.
export function rollTag(code, type = 1) {
  return [...Array(8).fill(1), code.length, ...Array.from(code, c => c.charCodeAt(0)),
    16, ...Array(16).fill(65), 0, 150, 0, 1, type];
}
