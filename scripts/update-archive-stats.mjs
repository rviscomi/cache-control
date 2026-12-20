#!/usr/bin/env node
/**
 * Updates HTTP Archive Cache-Control stats and REAL_WORLD_BANK in this repo.
 *
 * Usage:
 *   node scripts/update-archive-stats.mjs [options]
 *
 * Options:
 *   --date YYYY-MM-DD         Crawl partition date (defaults to latest via bq head)
 *   --client mobile|desktop   Crawl client (default: mobile)
 *   --source sample|crawl     BigQuery source table (default: sample = sample_data.requests_10k)
 *   --max-rank N              Optional rank filter when --source crawl
 *   --project-id ID           BigQuery billing project (default: httparchive)
 *   --max-bytes-billed BYTES  Safety limit passed to bq query (default: 2000000000 for sample)
 *   --dry-run                 Validate SQL and print projected bytes/USD cost without writing
 *   --check                   Exit 0 if up to date with latest crawl, 2 if update available
 *   --from-json PATH          Apply updates from a saved BigQuery JSON result file (offline)
 *   --save-raw PATH           Save the raw BigQuery JSON row to PATH for reproducibility
 *   --help                    Show this help message
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SQL_PATH = join(__dirname, 'cache-control-stats.sql');
const APP_JS_PATH = join(REPO_ROOT, 'lib', 'cache-control.mjs');
const INDEX_HTML_PATH = join(REPO_ROOT, 'index.html');
const STATS_JSON_PATH = join(REPO_ROOT, 'data', 'archive-stats.json');

const START_MARKER = '// <archive-stats:start>';
const END_MARKER = '// <archive-stats:end>';

const BYTES_PER_TIB = 2 ** 40;
const USD_PER_TIB = 6.25;
const DEFAULT_SAMPLE_MAX_BYTES = 2_000_000_000;

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const TABLES = {
  sample: 'httparchive.sample_data.requests_10k',
  crawl: 'httparchive.crawl.requests',
};

function parsePositiveInt(flag, raw) {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid ${flag} "${raw}". Expected a positive integer.`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`Invalid ${flag} "${raw}". Expected a positive integer.`);
  }
  return n;
}

function isValidIsoDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function parseArgs(argv) {
  const opts = {
    date: null,
    client: 'mobile',
    source: 'sample',
    maxRank: null,
    projectId: 'httparchive',
    maxBytesBilled: null,
    dryRun: false,
    check: false,
    fromJson: null,
    saveRaw: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };

    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--check') opts.check = true;
    else if (arg === '--date') opts.date = next();
    else if (arg === '--client') opts.client = next();
    else if (arg === '--source') opts.source = next();
    else if (arg === '--max-rank') opts.maxRank = parsePositiveInt('--max-rank', next());
    else if (arg === '--project-id') opts.projectId = next();
    else if (arg === '--max-bytes-billed') opts.maxBytesBilled = parsePositiveInt('--max-bytes-billed', next());
    else if (arg === '--from-json') opts.fromJson = next();
    else if (arg === '--save-raw') opts.saveRaw = next();
    else throw new Error(`Unknown option: ${arg}`);
  }

  if (!['mobile', 'desktop'].includes(opts.client)) {
    throw new Error(`Invalid --client "${opts.client}". Expected "mobile" or "desktop".`);
  }
  if (!['sample', 'crawl'].includes(opts.source)) {
    throw new Error(`Invalid --source "${opts.source}". Expected "sample" or "crawl".`);
  }
  if (opts.date && !isValidIsoDate(opts.date)) {
    throw new Error(`Invalid --date "${opts.date}". Expected a valid YYYY-MM-DD date.`);
  }
  if (opts.maxRank !== null && opts.source !== 'crawl') {
    throw new Error('--max-rank can only be used with --source crawl.');
  }

  return opts;
}

export function formatCrawlLabel(isoDate) {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!match) throw new Error(`Invalid crawl date "${isoDate}". Expected YYYY-MM-DD.`);
  const year = match[1];
  const monthIdx = Number.parseInt(match[2], 10) - 1;
  if (monthIdx < 0 || monthIdx > 11) {
    throw new Error(`Invalid month in crawl date "${isoDate}".`);
  }
  return `${SHORT_MONTHS[monthIdx]} ${year}`;
}

export function formatPct(count, total) {
  const n = Number(count);
  const d = Number(total);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) {
    throw new Error(`Cannot compute percentage for count=${count}, total=${total}`);
  }
  return ((100 * n) / d).toFixed(1);
}

export function buildSql({ source, maxRank }) {
  const template = readFileSync(SQL_PATH, 'utf8');
  const table = TABLES[source];
  const rankFilter = source === 'crawl' && maxRank !== null ? 'AND rank <= @max_rank' : '';
  return template
    .replaceAll('{{TABLE}}', table)
    .replaceAll('{{RANK_FILTER}}', rankFilter);
}

export function estimateCostUsd(bytes) {
  return (bytes / BYTES_PER_TIB) * USD_PER_TIB;
}

export function parseDryRunBytes(output) {
  const match = /upper bound of (\d+) bytes/i.exec(output);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function normalizeBankEntries(entries, limit = 100) {
  const seen = new Set();
  const result = [];
  for (const raw of entries) {
    const directives = String(raw || '')
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);
    if (directives.length === 0) continue;
    const normalized = directives.join(', ');
    const canonicalKey = directives.toSorted().join(', ');
    if (seen.has(canonicalKey)) continue;
    seen.add(canonicalKey);
    result.push(normalized);
    if (result.length >= limit) break;
  }
  return result;
}

export function transformQueryRow(row, { date, client, source, maxRank = null }) {
  const total = Number(row.total_responses);
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error(`Query row has invalid total_responses: ${row.total_responses}`);
  }
  const top100 = Array.isArray(row.top_100) ? normalizeBankEntries(row.top_100, 100) : [];
  if (top100.length === 0) {
    throw new Error('Query row has empty top_100 array.');
  }

  const pct = (key) => formatPct(row[key], total);

  return {
    date,
    label: formatCrawlLabel(date),
    client,
    source: TABLES[source] || source,
    ...(maxRank !== null ? { maxRank } : {}),
    totalResponses: total,
    exact: {
      'immutable,max-age=31536000,public': pct('exact_public_max_age_1y_immutable'),
      'must-revalidate,no-cache,no-store': pct('exact_no_cache_no_store_must_revalidate'),
      'must-revalidate,no-cache': pct('exact_no_cache_must_revalidate'),
      'no-cache': pct('exact_no_cache'),
      'no-store': pct('exact_no_store'),
    },
    directives: {
      'no-cache': pct('dir_no_cache'),
      'no-store': pct('dir_no_store'),
      'post-check': pct('dir_post_or_pre_check'),
      'stale-while-revalidate': pct('dir_stale_while_revalidate'),
      'stale-if-error': pct('dir_stale_if_error'),
      immutable: pct('dir_immutable'),
      's-maxage': pct('dir_s_maxage'),
    },
    maxAge: {
      31557600: pct('max_age_31557600'),
      315360000: pct('max_age_315360000'),
      31536000: pct('max_age_31536000'),
      2592000: pct('max_age_2592000'),
      86400: pct('max_age_86400'),
      604800: pct('max_age_604800'),
      3600: pct('max_age_3600'),
      0: pct('max_age_0'),
    },
    bank: top100,
  };
}

function escapeSingleQuoted(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function renderAppJsBlock(stats) {
  const bankLines = stats.bank.map((val) => `  '${escapeSingleQuoted(val)}',`).join('\n');
  const exactEntries = Object.entries(stats.exact)
    .map(([k, v]) => `    '${k}': '${v}',`)
    .join('\n');
  const directiveEntries = Object.entries(stats.directives)
    .map(([k, v]) => `    '${k}': '${v}',`)
    .join('\n');
  const maxAgeEntries = Object.entries(stats.maxAge)
    .map(([k, v]) => `    ${k}: '${v}',`)
    .join('\n');

  return [
    START_MARKER,
    `// Top ${stats.bank.length} real-world Cache-Control values observed in the ${stats.label} HTTP Archive crawl`,
    'const ARCHIVE_STATS = Object.freeze({',
    `  date: '${stats.date}',`,
    `  label: '${stats.label}',`,
    `  client: '${stats.client}',`,
    `  source: '${stats.source}',`,
    `  totalResponses: ${stats.totalResponses},`,
    '  exact: Object.freeze({',
    exactEntries,
    '  }),',
    '  directives: Object.freeze({',
    directiveEntries,
    '  }),',
    '  maxAge: Object.freeze({',
    maxAgeEntries,
    '  }),',
    '});',
    '',
    'const REAL_WORLD_BANK = [',
    bankLines,
    '];',
    END_MARKER,
  ].join('\n');
}

export function updateAppJsContent(content, stats) {
  const startIdx = content.indexOf(START_MARKER);
  const endIdx = content.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Could not locate ${START_MARKER} ... ${END_MARKER} markers in lib/cache-control.mjs`);
  }
  const before = content.slice(0, startIdx);
  const after = content.slice(endIdx + END_MARKER.length);
  return `${before}${renderAppJsBlock(stats)}${after}`;
}

export function updateIndexHtmlContent(content, stats) {
  const swrPct = stats.directives['stale-while-revalidate'];
  const replacement =
    `<p class="synthesis-fact" id="synthesis-fact">Fact: <code class="inline-code" data-role="stale">stale-while-revalidate</code> appears on ${swrPct}% of responses across the web.<cite class="synthesis-fact-source"> (<a href="https://httparchive.org" rel="noopener">HTTP Archive</a>, ${stats.label})</cite></p>`;
  const re = /<p class="synthesis-fact" id="synthesis-fact">.*?<\/p>/;
  if (!re.test(content)) {
    throw new Error('Could not locate #synthesis-fact paragraph in index.html');
  }
  return content.replace(re, replacement);
}

function getLatestCrawlDate(projectId) {
  let out;
  try {
    out = execFileSync(
      'bq',
      [
        '--quiet',
        `--project_id=${projectId}`,
        'head',
        '-n',
        '1',
        '--format=json',
        '--selected_fields=date',
        'httparchive:sample_data.requests_10k',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (err) {
    const detail = (err.stderr || err.stdout || err.message || '').toString().trim();
    throw new Error(`bq head failed: ${detail}`, { cause: err });
  }
  const rows = JSON.parse(out);
  const date = rows?.[0]?.date;
  if (!date || !isValidIsoDate(date)) {
    throw new Error(`Could not determine latest crawl date from bq head output: ${out}`);
  }
  return date;
}

function readCurrentStatsDate() {
  if (!existsSync(STATS_JSON_PATH)) return null;
  try {
    const current = JSON.parse(readFileSync(STATS_JSON_PATH, 'utf8'));
    return current?.date || null;
  } catch {
    return null;
  }
}

function writeGithubOutput(key, value) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  appendFileSync(outPath, `${key}=${value}\n`, 'utf8');
}

function runBigQuery(sql, opts) {
  const args = [
    'query',
    '--quiet',
    `--project_id=${opts.projectId}`,
    '--use_legacy_sql=false',
    `--parameter=date:DATE:${opts.date}`,
    `--parameter=client:STRING:${opts.client}`,
  ];

  if (opts.source === 'crawl' && opts.maxRank !== null) {
    args.push(`--parameter=max_rank:INT64:${opts.maxRank}`);
  }

  if (opts.dryRun) {
    args.push('--dry_run');
  } else {
    args.push('--format=json');
    const maxBytes = opts.maxBytesBilled ?? (opts.source === 'sample' ? DEFAULT_SAMPLE_MAX_BYTES : null);
    if (maxBytes === null) {
      throw new Error(
        'Refusing to run --source crawl without an explicit --max-bytes-billed limit. Run with --dry-run first.',
      );
    }
    args.push(`--maximum_bytes_billed=${maxBytes}`);
  }

  try {
    return execFileSync('bq', args, {
      input: sql,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    const detail = (err.stderr || err.stdout || err.message || '').toString().trim();
    throw new Error(`bq query failed: ${detail}`, { cause: err });
  }
}

function printHelp() {
  console.log(`Usage: node scripts/update-archive-stats.mjs [options]

Options:
  --date YYYY-MM-DD         Crawl partition date (defaults to latest via bq head)
  --client mobile|desktop   Crawl client (default: mobile)
  --source sample|crawl     BigQuery source table (default: sample = sample_data.requests_10k)
  --max-rank N              Optional rank filter when --source crawl
  --project-id ID           BigQuery billing project (default: httparchive)
  --max-bytes-billed BYTES  Safety limit passed to bq query (default: ${DEFAULT_SAMPLE_MAX_BYTES} for sample)
  --dry-run                 Validate SQL and print projected bytes/USD cost without writing
  --check                   Exit 0 if up to date with latest crawl, 2 if update available
  --from-json PATH          Apply updates from a saved BigQuery JSON result file (offline)
  --save-raw PATH           Save the raw BigQuery JSON row to PATH for reproducibility
  --help                    Show this help message`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.check) {
    const latest = opts.date || getLatestCrawlDate(opts.projectId);
    const current = readCurrentStatsDate();
    const updateAvailable = current !== latest;
    writeGithubOutput('latest_date', latest);
    writeGithubOutput('current_date', current || '');
    writeGithubOutput('update_available', String(updateAvailable));
    console.log(`Current stats date: ${current || 'none'}`);
    console.log(`Latest crawl date:  ${latest}`);
    console.log(`Update available:   ${updateAvailable}`);
    if (updateAvailable) {
      process.exitCode = 2;
    }
    return;
  }

  let rawRow;
  let crawlDate = opts.date;

  if (opts.fromJson) {
    const raw = JSON.parse(readFileSync(resolve(opts.fromJson), 'utf8'));
    rawRow = Array.isArray(raw) ? raw[0] : raw;
    if (!crawlDate) {
      crawlDate = readCurrentStatsDate() || '2026-12-01';
    }
  } else {
    if (!crawlDate) {
      crawlDate = getLatestCrawlDate(opts.projectId);
    }
    opts.date = crawlDate;
    const sql = buildSql(opts);
    const out = runBigQuery(sql, opts);

    if (opts.dryRun) {
      console.log(out.trim());
      const bytes = parseDryRunBytes(out);
      if (bytes !== null) {
        const gib = bytes / 2 ** 30;
        const usd = estimateCostUsd(bytes);
        console.log(`Projected scan: ${gib.toFixed(2)} GiB (~$${usd.toFixed(4)} at $${USD_PER_TIB}/TiB)`);
      }
      return;
    }

    const parsed = JSON.parse(out);
    rawRow = Array.isArray(parsed) ? parsed[0] : parsed;
    if (opts.saveRaw) {
      const savePath = resolve(opts.saveRaw);
      mkdirSync(dirname(savePath), { recursive: true });
      writeFileSync(savePath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
    }
  }

  const stats = transformQueryRow(rawRow, {
    date: crawlDate,
    client: opts.client,
    source: opts.source,
    maxRank: opts.maxRank,
  });

  // Update data/archive-stats.json
  mkdirSync(dirname(STATS_JSON_PATH), { recursive: true });
  writeFileSync(STATS_JSON_PATH, `${JSON.stringify(stats, null, 2)}\n`, 'utf8');

  // Update lib/cache-control.mjs
  const appJs = readFileSync(APP_JS_PATH, 'utf8');
  const nextAppJs = updateAppJsContent(appJs, stats);
  if (nextAppJs !== appJs) {
    writeFileSync(APP_JS_PATH, nextAppJs, 'utf8');
  }

  // Update index.html
  const indexHtml = readFileSync(INDEX_HTML_PATH, 'utf8');
  const nextIndexHtml = updateIndexHtmlContent(indexHtml, stats);
  if (nextIndexHtml !== indexHtml) {
    writeFileSync(INDEX_HTML_PATH, nextIndexHtml, 'utf8');
  }

  writeGithubOutput('crawl_date', stats.date);
  writeGithubOutput('crawl_label', stats.label);
  writeGithubOutput('total_responses', String(stats.totalResponses));

  console.log(`Updated HTTP Archive stats to ${stats.label} (${stats.date}, ${stats.totalResponses.toLocaleString('en')} responses).`);
  console.log(`  data/archive-stats.json`);
  console.log(`  lib/cache-control.mjs`);
  console.log(`  index.html`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}
