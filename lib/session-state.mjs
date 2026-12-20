/**
 * Per-entry coalesced undo/redo history store for live header editing.
 * Pure in-process state module decoupled from DOM selection and timers.
 *
 * @module lib/session-state
 */

export const DEFAULT_MAX_HISTORY = 100;
export const DEFAULT_HISTORY_COALESCE_MS = 400;

/**
 * Create a per-entry undo/redo history controller.
 *
 * @param {{ maxHistory?: number, coalesceMs?: number, now?: () => number }} [options]
 */
export function createEntryHistoryStore({
  maxHistory = DEFAULT_MAX_HISTORY,
  coalesceMs = DEFAULT_HISTORY_COALESCE_MS,
  now = Date.now,
} = {}) {
  const byEntry = new Map();

  function getHistory(entryId) {
    let h = byEntry.get(entryId);
    if (!h) {
      h = { undoStack: [], redoStack: [], lastCoalescedAt: 0 };
      byEntry.set(entryId, h);
    }
    return h;
  }

  return {
    record(entryId, value, selection, { coalesce = false } = {}) {
      const ts = now();
      const h = getHistory(entryId);
      const top = h.undoStack[h.undoStack.length - 1];
      if (top && top.value === value) {
        if (selection) top.selection = selection;
        return;
      }
      if (coalesce && h.undoStack.length > 1 && (ts - h.lastCoalescedAt) < coalesceMs) {
        h.undoStack[h.undoStack.length - 1] = { value, selection };
        h.lastCoalescedAt = ts;
        h.redoStack.length = 0;
        return;
      }
      h.undoStack.push({ value, selection });
      if (h.undoStack.length > maxHistory) h.undoStack.shift();
      h.lastCoalescedAt = coalesce ? ts : 0;
      h.redoStack.length = 0;
    },

    undo(entryId) {
      const h = getHistory(entryId);
      if (h.undoStack.length <= 1) return null;
      h.redoStack.push(h.undoStack.pop());
      return h.undoStack[h.undoStack.length - 1];
    },

    redo(entryId) {
      const h = getHistory(entryId);
      if (h.redoStack.length === 0) return null;
      const next = h.redoStack.pop();
      h.undoStack.push(next);
      return next;
    },

    peek(entryId) {
      const h = byEntry.get(entryId);
      if (!h || h.undoStack.length === 0) return null;
      return h.undoStack[h.undoStack.length - 1];
    },

    clear() {
      byEntry.clear();
    },
  };
}
