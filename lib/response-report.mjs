/**
 * Pure multi-header response posture summaries, search matching, and redacted
 * Markdown audit export for GitHub PRs, Slack threads, and incident notes.
 *
 * @module lib/response-report
 */

import { HEADER_GROUPS, serializeHttpHeaders } from './http-parser.mjs';
import { analyzeHeader } from './headers.mjs';
import { analyzeResponseInterplay } from './interplay.mjs';
import { redactHeaderEntries } from './redact.mjs';

/**
 * Compute whole-response error/warning posture and identify every header entry
 * involved in a direct or cross-header diagnostic.
 *
 * @param {Array<{ id: string, name: string, canonicalName: string, value: string, group: string }>} entries
 * @param {{ byGroup: Record<string, Array<any>> }} [interplayOverride]
 */
export function summarizeResponseHealth(entries, interplayOverride = null) {
  const list = Array.isArray(entries) ? entries : [];
  const interplay = interplayOverride || analyzeResponseInterplay(list);

  const issueEntryIds = new Set();
  const entrySeverityById = new Map();
  let errorCount = 0;
  let warningCount = 0;

  for (const entry of list) {
    const analysis = analyzeHeader(entry.name, entry.value);
    const hasError = analysis.tokens.some((t) => t.invalid || t.diagnostic === 'error');
    const hasWarning = analysis.tokens.some((t) => t.warn || t.diagnostic === 'warning' || t.diagnostic === 'superseded');
    if (hasError) {
      errorCount += 1;
      issueEntryIds.add(entry.id);
      entrySeverityById.set(entry.id, 'error');
    } else if (hasWarning) {
      warningCount += 1;
      issueEntryIds.add(entry.id);
      entrySeverityById.set(entry.id, 'warning');
    }
  }

  const seenRules = new Set();
  for (const findings of Object.values(interplay.byGroup || {})) {
    for (const f of findings) {
      if (!f || seenRules.has(f.ruleId)) continue;
      seenRules.add(f.ruleId);
      if (f.severity !== 'error' && f.severity !== 'warning') continue;
      if (f.severity === 'error') errorCount += 1;
      else warningCount += 1;
      const related = new Set((f.headers || []).map((h) => h.toLowerCase()));
      for (const entry of list) {
        if (related.has(entry.name.toLowerCase())) {
          issueEntryIds.add(entry.id);
        }
      }
    }
  }

  const totalHeaders = list.length;
  const clean = errorCount === 0 && warningCount === 0;

  let postureText = '';
  if (totalHeaders === 0) {
    postureText = 'No HTTP headers in this response.';
  } else if (clean) {
    postureText = `All ${totalHeaders} header${totalHeaders === 1 ? '' : 's'} clean: no conflicts or warnings detected.`;
  } else {
    const parts = [];
    if (errorCount > 0) parts.push(`${errorCount} error${errorCount === 1 ? '' : 's'}`);
    if (warningCount > 0) parts.push(`${warningCount} warning${warningCount === 1 ? '' : 's'}`);
    postureText = `${parts.join(', ')} across ${totalHeaders} header${totalHeaders === 1 ? '' : 's'}.`;
  }

  return {
    errorCount,
    warningCount,
    issueCount: issueEntryIds.size,
    issueEntryIds,
    entrySeverityById,
    totalHeaders,
    clean,
    postureText,
  };
}

/**
 * Test whether a header entry matches a free-text search filter across its name,
 * raw value, directive explanations, or plain-English synthesis.
 *
 * @param {{ name: string, canonicalName: string, value: string }} entry
 * @param {string} query
 * @returns {boolean}
 */
export function entryMatchesSearch(entry, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  if (entry.canonicalName.toLowerCase().includes(q)) return true;
  if (entry.value.toLowerCase().includes(q)) return true;
  const analysis = analyzeHeader(entry.name, entry.value);
  if ((analysis.synthesis?.summary || '').toLowerCase().includes(q)) return true;
  if ((analysis.synthesis?.note || '').toLowerCase().includes(q)) return true;
  return analysis.tokens.some(
    (t) =>
      (t.raw || '').toLowerCase().includes(q) ||
      (t.title || '').toLowerCase().includes(q) ||
      (t.body || t.detail || '').toLowerCase().includes(q),
  );
}

/**
 * Build a clean, redacted Markdown audit report for a multi-header HTTP response,
 * ready to paste into GitHub PR reviews, Slack threads, or performance write-ups.
 *
 * @param {Array<{ id: string, name: string, canonicalName: string, value: string, group: string }>} entries
 * @param {{ statusLine?: string | null, shareUrl?: string | null, redact?: boolean }} [options]
 * @returns {{ markdown: string, redacted: boolean }}
 */
export function buildMarkdownAudit(entries, { statusLine = null, shareUrl = null, redact = true } = {}) {
  const safe = redact ? redactHeaderEntries(entries) : { entries, redactedCount: 0 };
  const safeEntries = safe.entries;
  const interplay = analyzeResponseInterplay(safeEntries);
  const health = summarizeResponseHealth(safeEntries, interplay);

  const lines = [];
  lines.push(statusLine ? `## HTTP Response Audit (${statusLine})` : '## HTTP Response Audit');
  lines.push('');
  lines.push(`**Status:** ${health.postureText}`);
  lines.push('');
  lines.push('```http');
  lines.push(serializeHttpHeaders(safeEntries, statusLine));
  lines.push('```');

  for (const group of HEADER_GROUPS) {
    const groupEntries = safeEntries.filter((e) => e.group === group.id);
    if (groupEntries.length === 0) continue;
    lines.push('');
    lines.push(`### ${group.label}`);
    lines.push('');
    for (const entry of groupEntries) {
      const analysis = analyzeHeader(entry.name, entry.value);
      const sev = health.entrySeverityById.get(entry.id);
      const tag = sev === 'error' ? ' [Error]' : sev === 'warning' ? ' [Warning]' : '';
      const summary = analysis.synthesis?.summary || entry.value;
      lines.push(`- **\`${entry.canonicalName}\`**${tag}: ${summary}`);
      if (analysis.synthesis?.note) {
        lines.push(`  - *Note:* ${analysis.synthesis.note}`);
      }
    }
  }

  const seenRules = new Set();
  const uniqueInterplay = [];
  for (const findings of Object.values(interplay.byGroup || {})) {
    for (const f of findings) {
      if (!f || seenRules.has(f.ruleId)) continue;
      seenRules.add(f.ruleId);
      uniqueInterplay.push(f);
    }
  }

  if (uniqueInterplay.length > 0) {
    lines.push('');
    lines.push('### Cross-Header Interplay');
    lines.push('');
    for (const f of uniqueInterplay) {
      const label = f.severity === 'error' ? 'Conflict' : f.severity === 'warning' ? 'Interplay' : 'Note';
      lines.push(`- **${label}:** ${f.message}`);
    }
  }

  if (shareUrl) {
    lines.push('');
    lines.push(`[Inspect live in HTTP Headers Explainer](${shareUrl})`);
  }

  return {
    markdown: lines.join('\n'),
    redacted: safe.redactedCount > 0,
  };
}
