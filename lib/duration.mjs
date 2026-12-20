/**
 * Shared human-scale duration formatting utilities using Temporal.Duration
 * and Intl.DurationFormat with Widely Available fallbacks.
 *
 * @module lib/duration
 */

const numberFmt = new Intl.NumberFormat('en');
const secondUnitFmt = new Intl.NumberFormat('en', { style: 'unit', unit: 'second', unitDisplay: 'long' });
const listFmt = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

// TODO(baseline/intl-duration-format): Use Intl.DurationFormat directly without feature check.
const longDurationFmt = typeof Intl !== 'undefined' && typeof Intl.DurationFormat === 'function'
  ? new Intl.DurationFormat('en', { style: 'long' })
  : null;
const narrowDurationFmt = typeof Intl !== 'undefined' && typeof Intl.DurationFormat === 'function'
  ? new Intl.DurationFormat('en', { style: 'narrow' })
  : null;

export const MAX_DELTA_SECONDS = 315360000000; // 10,000 years; safe for Temporal.PlainDate & Number.MAX_SAFE_INTEGER

/**
 * Balance seconds into human-scale duration fields using Temporal.Duration
 * (with a lightweight local fallback when Temporal is unavailable).
 *
 * @param {number} seconds
 * @returns {Record<string, number>}
 */
export function balanceSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return { seconds: 0 };
  const safeSeconds = Math.min(Math.floor(seconds), MAX_DELTA_SECONDS);

  if (typeof Temporal !== 'undefined') {
    try {
      // Use a non-leap reference date so 31,536,000s balances cleanly to 1 year
      const relativeTo = Temporal.PlainDate.from('2025-01-01');
      if (safeSeconds >= 31536000) {
        const d = Temporal.Duration.from({ seconds: safeSeconds }).round({ largestUnit: 'year', relativeTo });
        // Keep at most 2 significant non-zero units for crisp UI copy
        const entries = [
          ['years', d.years],
          ['months', d.months],
          ['days', d.days],
          ['hours', d.hours],
          ['minutes', d.minutes],
          ['seconds', d.seconds],
        ].filter(([, v]) => v > 0).slice(0, 2);
        return Object.fromEntries(entries);
      }
      const d = Temporal.Duration.from({ seconds: safeSeconds }).round({ largestUnit: 'day' });
      const entries = [
        ['days', d.days],
        ['hours', d.hours],
        ['minutes', d.minutes],
        ['seconds', d.seconds],
      ].filter(([, v]) => v > 0).slice(0, 2);
      return Object.fromEntries(entries);
    } catch {
      // Fall through to manual unit balancing if Temporal rejects an extreme value
    }
  }

  // TODO(baseline/temporal): Remove manual unit-balancing fallback.
  const units = [
    ['years', 31536000],
    ['days', 86400],
    ['hours', 3600],
    ['minutes', 60],
    ['seconds', 1],
  ];
  let rem = safeSeconds;
  const out = {};
  let count = 0;
  for (const [key, secs] of units) {
    if (rem >= secs) {
      out[key] = Math.floor(rem / secs);
      rem -= out[key] * secs;
      if (++count === 2) break;
    }
  }
  return out;
}

/**
 * Format a non-negative integer duration in seconds into crisp human prose
 * using Temporal.Duration + Intl.DurationFormat.
 *
 * @param {number} seconds
 * @returns {string}
 */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return secondUnitFmt.format(0);
  const balanced = balanceSeconds(seconds);
  const parts = Object.entries(balanced)
    .map(([unit, val]) => `${numberFmt.format(val)} ${val === 1 ? unit.slice(0, -1) : unit}`);
  if (parts.length > 1) {
    return listFmt.format(parts);
  }
  if (longDurationFmt) {
    return longDurationFmt.format(balanced);
  }
  return parts[0] || secondUnitFmt.format(0);
}

/**
 * Format a non-negative integer duration in compact form (e.g., "1h", "7d").
 *
 * @param {number} seconds
 * @returns {string}
 */
export function formatShortDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const balanced = balanceSeconds(seconds);
  if (narrowDurationFmt) {
    return narrowDurationFmt.format(balanced);
  }
  const shortMap = { years: 'y', months: 'mo', days: 'd', hours: 'h', minutes: 'm', seconds: 's' };
  return Object.entries(balanced)
    .map(([unit, val]) => `${numberFmt.format(val)}${shortMap[unit] || unit}`)
    .join(' ');
}

/**
 * Format a raw seconds count with English pluralization (e.g., "3,600 seconds").
 *
 * @param {number} seconds
 * @returns {string}
 */
export function formatSecondsNote(seconds) {
  return secondUnitFmt.format(seconds);
}
