/**
 * Pure interactive timeline time-simulation and Age marker positioning helpers.
 * Maps smoothly between visual track percentages (0..100) and real elapsed
 * caching seconds across single and parallel Browser/CDN tracks.
 *
 * @module lib/timeline-sim
 */

import { formatShortDuration } from './duration.mjs';

/**
 * Find the finite time horizon (last finite segment boundary in seconds)
 * across all non-bypass tracks with explicit TTLs.
 *
 * @param {Array<{ bypass?: boolean, hasExplicitTtl?: boolean, segments: Array<any> }>} tracks
 * @returns {number}
 */
export function getTimelineHorizonSeconds(tracks) {
  if (!Array.isArray(tracks) || tracks.length === 0) return 0;
  let maxSec = 0;
  for (const track of tracks) {
    if (track.bypass || !track.hasExplicitTtl) continue;
    for (const seg of track.segments || []) {
      if (Number.isFinite(seg.endSec) && seg.endSec > maxSec) {
        maxSec = seg.endSec;
      }
      if (Number.isFinite(seg.startSec) && seg.startSec > maxSec) {
        maxSec = seg.startSec;
      }
    }
  }
  return maxSec;
}

/**
 * Pick the primary reference track (longest finite horizon) for scrubbing.
 */
function pickReferenceTrack(tracks) {
  let best = null;
  let bestHorizon = -1;
  for (const track of tracks || []) {
    if (track.bypass || !track.hasExplicitTtl) continue;
    const h = getTimelineHorizonSeconds([track]);
    if (h > bestHorizon) {
      bestHorizon = h;
      best = track;
    }
  }
  return best;
}

/**
 * Map a visual percentage (0..100) on the timeline bar to an elapsed time
 * in seconds, aligned with the logarithmic segment widths of the primary track.
 *
 * @param {Array<any>} tracks
 * @param {number} pct
 * @returns {{ seconds: number, isBeyond: boolean, referenceHorizon: number } | null}
 */
export function pctToSimulatedTime(tracks, pct) {
  const refTrack = pickReferenceTrack(tracks);
  if (!refTrack) return null;
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const horizon = getTimelineHorizonSeconds([refTrack]);
  if (horizon <= 0) return null;

  for (const seg of refTrack.segments) {
    const segStart = seg.startPct ?? 0;
    const segEnd = segStart + (seg.widthPct ?? 0);
    if (clamped <= segEnd + 0.001 || seg === refTrack.segments[refTrack.segments.length - 1]) {
      const spanPct = Math.max(0.001, seg.widthPct || 0.001);
      const localFrac = Math.max(0, Math.min(1, (clamped - segStart) / spanPct));

      if (Number.isFinite(seg.startSec) && Number.isFinite(seg.endSec) && seg.endSec > seg.startSec) {
        const seconds = Math.round(seg.startSec + localFrac * (seg.endSec - seg.startSec));
        return { seconds, isBeyond: false, referenceHorizon: horizon };
      }

      // Open-ended revalidate tail: extrapolate smoothly beyond horizon
      const tailStart = Number.isFinite(seg.startSec) ? seg.startSec : horizon;
      const tailSpan = Math.max(60, Math.round(tailStart * 0.25));
      const seconds = Math.round(tailStart + localFrac * tailSpan);
      return { seconds, isBeyond: true, referenceHorizon: horizon };
    }
  }

  return { seconds: horizon, isBeyond: false, referenceHorizon: horizon };
}

/**
 * Map a real elapsed duration in seconds (such as an HTTP `Age` header value)
 * to its exact visual percentage (0..100) on a specific track.
 *
 * @param {{ bypass?: boolean, hasExplicitTtl?: boolean, segments: Array<any> }} track
 * @param {number} seconds
 * @returns {number | null}
 */
export function secondsToTrackPct(track, seconds) {
  if (!track || track.bypass || !track.hasExplicitTtl || !Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const segs = track.segments || [];
  for (const seg of segs) {
    if (Number.isFinite(seg.startSec) && Number.isFinite(seg.endSec) && seg.endSec > seg.startSec) {
      if (seconds <= seg.endSec) {
        const frac = Math.max(0, Math.min(1, (seconds - seg.startSec) / (seg.endSec - seg.startSec)));
        return (seg.startPct ?? 0) + frac * (seg.widthPct ?? 0);
      }
    } else if (seg.kind === 'revalidate') {
      const tailStart = Number.isFinite(seg.startSec) ? seg.startSec : 0;
      const tailSpan = Math.max(60, Math.round(tailStart * 0.25));
      const extra = Math.max(0, seconds - tailStart);
      const frac = Math.min(0.88, extra / (tailSpan + extra));
      return (seg.startPct ?? 0) + frac * (seg.widthPct ?? 0);
    }
  }
  return 98;
}

/**
 * Determine a single track's active caching phase at a given elapsed second.
 *
 * @param {{ scope: string, bypass?: boolean, hasExplicitTtl?: boolean, segments: Array<any> }} track
 * @param {number} seconds
 */
export function evaluateTrackAtTime(track, seconds) {
  if (!track) return null;
  if (track.bypass) {
    const seg = track.segments[0];
    return {
      scope: track.scope,
      kind: 'bypass',
      stateLabel: 'Not stored (origin)',
      indices: seg?.indices || [],
    };
  }
  for (const seg of track.segments || []) {
    if (Number.isFinite(seg.startSec) && Number.isFinite(seg.endSec)) {
      if (seconds < seg.endSec || (seconds === 0 && seg.startSec === 0)) {
        const remaining = Math.max(0, Math.round(seg.endSec - seconds));
        const remText = remaining > 0 ? `${formatShortDuration(remaining)} left` : 'expiring';
        if (seg.kind === 'fresh') {
          return {
            scope: track.scope,
            kind: 'fresh',
            stateLabel: seg.immutable ? `Fresh immutable (${remText})` : `Fresh hit (${remText})`,
            indices: seg.indices || [],
          };
        }
        if (seg.kind === 'stale') {
          return {
            scope: track.scope,
            kind: 'stale',
            stateLabel: `Stale + background refresh (${remText})`,
            indices: seg.indices || [],
          };
        }
        if (seg.kind === 'error') {
          return {
            scope: track.scope,
            kind: 'error',
            stateLabel: `Stale on 5xx error (${remText})`,
            indices: seg.indices || [],
          };
        }
      }
    } else if (seg.kind === 'revalidate') {
      return {
        scope: track.scope,
        kind: 'revalidate',
        stateLabel: seg.mustRevalidate ? 'Must revalidate' : 'Revalidate with origin',
        indices: seg.indices || [],
      };
    }
  }
  const last = track.segments[track.segments.length - 1];
  return {
    scope: track.scope,
    kind: last?.kind || 'revalidate',
    stateLabel: last?.label || 'Revalidate',
    indices: last?.indices || [],
  };
}

/**
 * Describe all parallel tracks at an elapsed time in seconds, returning
 * compact plain-English copy for the live timeline scrubber readout.
 *
 * @param {Array<any>} tracks
 * @param {number} seconds
 * @returns {{ timeLabel: string, summary: string, states: Array<any>, activeIndices: number[] } | null}
 */
export function describeTracksAtTime(tracks, seconds) {
  if (!Array.isArray(tracks) || tracks.length === 0 || !Number.isFinite(seconds)) return null;
  const states = tracks.map((t) => evaluateTrackAtTime(t, seconds)).filter(Boolean);
  const timeLabel = seconds === 0 ? 'At t = 0' : `At +${formatShortDuration(seconds)}`;
  const activeIndices = [];
  for (const s of states) {
    for (const idx of s.indices || []) {
      if (!activeIndices.includes(idx)) activeIndices.push(idx);
    }
  }
  const summary = states.length === 1
    ? `${timeLabel} · ${states[0].stateLabel}`
    : `${timeLabel} · ${states.map((s) => `${s.scope.replace(' / shared cache', '')}: ${s.stateLabel}`).join(' · ')}`;

  return { timeLabel, summary, states, activeIndices };
}
