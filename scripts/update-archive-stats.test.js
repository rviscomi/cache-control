const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

async function loadUpdater() {
  return import('./update-archive-stats.mjs');
}

describe('update-archive-stats', () => {
  it('parses valid CLI options and rejects invalid ones', async () => {
    const { parseArgs } = await loadUpdater();

    const defaults = parseArgs([]);
    assert.equal(defaults.client, 'mobile');
    assert.equal(defaults.source, 'sample');
    assert.equal(defaults.projectId, 'httparchive');
    assert.equal(defaults.dryRun, false);

    const crawl = parseArgs(['--source', 'crawl', '--max-rank', '10000', '--date', '2027-01-01', '--dry-run']);
    assert.equal(crawl.source, 'crawl');
    assert.equal(crawl.maxRank, 10000);
    assert.equal(crawl.date, '2027-01-01');
    assert.equal(crawl.dryRun, true);

    assert.throws(() => parseArgs(['--client', 'tablet']), /Invalid --client/);
    assert.throws(() => parseArgs(['--source', 'other']), /Invalid --source/);
    assert.throws(() => parseArgs(['--date', '2027/01/01']), /Invalid --date/);
    assert.throws(() => parseArgs(['--date', '2027-02-30']), /Invalid --date/);
    assert.throws(() => parseArgs(['--source', 'crawl', '--max-rank', '100abc']), /Invalid --max-rank/);
    assert.throws(() => parseArgs(['--max-rank', '1000']), /only be used with --source crawl/);
  });

  it('formats crawl dates and percentages accurately without timezone shift', async () => {
    const { formatCrawlLabel, formatPct, parseDryRunBytes, estimateCostUsd } = await loadUpdater();

    assert.equal(formatCrawlLabel('2026-12-01'), 'Dec 2026');
    assert.equal(formatCrawlLabel('2027-01-01'), 'Jan 2027');
    assert.equal(formatPct(30, 1000), '3.0');
    assert.equal(formatPct(1234, 10000), '12.3');

    const dryRunMsg =
      'Query successfully validated. Assuming the tables are not modified, running this query will process upper bound of 1094713344 bytes of data.';
    assert.equal(parseDryRunBytes(dryRunMsg), 1094713344);
    assert.ok(estimateCostUsd(1094713344) < 0.01);
  });

  it('transforms a BigQuery row and updates lib/cache-control.mjs and index.html cleanly', async () => {
    const { transformQueryRow, updateAppJsContent, updateIndexHtmlContent } = await loadUpdater();

    const row = {
      total_responses: '1000',
      exact_public_max_age_1y_immutable: '60',
      exact_no_cache_no_store_must_revalidate: '110',
      exact_no_cache_must_revalidate: '45',
      exact_no_cache: '32',
      exact_no_store: '15',
      dir_no_cache: '350',
      dir_no_store: '250',
      dir_post_or_pre_check: '14',
      dir_stale_while_revalidate: '42',
      dir_stale_if_error: '18',
      dir_immutable: '120',
      dir_s_maxage: '50',
      max_age_31557600: '7',
      max_age_315360000: '16',
      max_age_31536000: '170',
      max_age_2592000: '52',
      max_age_86400: '48',
      max_age_604800: '31',
      max_age_3600: '26',
      max_age_0: '140',
      top_100: [
        'no-cache, no-store, must-revalidate',
        'public, max-age=31536000, immutable',
      ],
    };

    const stats = transformQueryRow(row, {
      date: '2027-01-01',
      client: 'mobile',
      source: 'sample',
    });

    assert.equal(stats.label, 'Jan 2027');
    assert.equal(stats.directives['stale-while-revalidate'], '4.2');
    assert.equal(stats.exact['immutable,max-age=31536000,public'], '6.0');
    assert.equal(stats.maxAge[0], '14.0');
    assert.equal(stats.bank.length, 2);

    const repoRoot = join(__dirname, '..');
    const appJs = readFileSync(join(repoRoot, 'lib', 'cache-control.mjs'), 'utf8');
    const updatedAppJs = updateAppJsContent(appJs, stats);
    assert.match(updatedAppJs, /date: '2027-01-01'/);
    assert.match(updatedAppJs, /label: 'Jan 2027'/);
    assert.match(updatedAppJs, /'stale-while-revalidate': '4\.2'/);
    assert.match(updatedAppJs, /'no-cache, no-store, must-revalidate',/);

    const indexHtml = readFileSync(join(repoRoot, 'index.html'), 'utf8');
    const updatedIndexHtml = updateIndexHtmlContent(indexHtml, stats);
    assert.match(updatedIndexHtml, /appears on 4\.2% of responses/);
    assert.match(updatedIndexHtml, /HTTP Archive<\/a>, Jan 2027\)/);
  });

  it('normalizes and deduplicates order-insensitive bank entries', async () => {
    const { normalizeBankEntries } = await loadUpdater();

    const entries = normalizeBankEntries([
      'NO-CACHE, , no-store, ',
      'no-store, no-cache',
      '  Public,Max-Age=3600  ',
      'max-age=3600, public',
      '   ,   ',
      'immutable',
    ]);

    assert.deepEqual(entries, [
      'no-cache, no-store',
      'public, max-age=3600',
      'immutable',
    ]);
  });
});
