/**
 * Pure 1D non-overlapping bracket column placement solver.
 * Shared by the browser SVG bracket layout engine (headers-app.mjs)
 * and the Cloudflare Worker OG card renderer (worker/og-layout.mjs).
 *
 * @module lib/bracket-layout
 */

/**
 * Resolve horizontal left positions for an ordered sequence of bracket columns
 * inside `[0, containerWidth]` with at least `gap` pixels between adjacent columns.
 *
 * Performs:
 * 1. Initial clamp of each column's preferred left into `[0, containerWidth - width]`.
 * 2. Forward pass pushing overlapping columns rightward.
 * 3. Backward pass clamping the rightmost column to `containerWidth` and pushing
 *    preceding columns leftward to preserve gaps.
 *
 * @template {{ width: number, idealLeft: number }} T
 * @param {T[]} columns
 * @param {number} containerWidth
 * @param {number} gap
 * @returns {Array<T & { left: number }>}
 */
export function resolveColumnPlacements(columns, containerWidth, gap, { clampLeft = true } = {}) {
  if (!Array.isArray(columns) || columns.length === 0) return [];

  const placed = columns.map((col) => ({
    ...col,
    left: Math.max(0, Math.min(containerWidth - col.width, col.idealLeft)),
  }));

  // Forward pass: push overlapping columns rightward
  for (let i = 1; i < placed.length; i++) {
    const prev = placed[i - 1];
    const curr = placed[i];
    const minLeft = prev.left + prev.width + gap;
    if (curr.left < minLeft) {
      curr.left = minLeft;
    }
  }

  // Backward pass: clamp from right edge and push left to resolve overlaps
  const last = placed[placed.length - 1];
  if (last.left + last.width > containerWidth) {
    last.left = clampLeft ? Math.max(0, containerWidth - last.width) : containerWidth - last.width;
    for (let i = placed.length - 2; i >= 0; i--) {
      const curr = placed[i];
      const next = placed[i + 1];
      const maxLeft = next.left - curr.width - gap;
      if (curr.left > maxLeft) {
        curr.left = clampLeft ? Math.max(0, maxLeft) : maxLeft;
      }
    }
  }

  return placed;
}
