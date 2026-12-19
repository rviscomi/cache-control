-- Parameterized HTTP Archive query for Cache-Control stats.
-- Executed by scripts/update-archive-stats.mjs with:
--   @date   (DATE)   Required partition filter, e.g. '2026-12-01'
--   @client (STRING) Clustering filter, 'mobile' or 'desktop'
--   Table placeholder: 'httparchive.sample_data.requests_10k' or 'httparchive.crawl.requests'
--   Rank filter placeholder: optional 'AND rank <= @max_rank' (crawl source only)
--
-- Always run via `bq query --project_id=httparchive --use_legacy_sql=false`
-- and check `--dry_run` first to verify bytes scanned.

WITH raw_cc AS (
  SELECT
    (
      SELECT STRING_AGG(TRIM(h.value), ', ')
      FROM UNNEST(response_headers) AS h
      WHERE LOWER(h.name) = 'cache-control'
        AND TRIM(h.value) != ''
    ) AS cc
  FROM `{{TABLE}}`
  WHERE date = @date
    AND client = @client
    AND is_root_page = TRUE
    {{RANK_FILTER}}
),
parsed AS (
  SELECT
    (
      SELECT STRING_AGG(LOWER(TRIM(tok)), ', ')
      FROM UNNEST(SPLIT(cc, ',')) AS tok
      WHERE TRIM(tok) != ''
    ) AS display_value,
    (
      SELECT STRING_AGG(t, ',' ORDER BY t)
      FROM (
        SELECT DISTINCT REGEXP_REPLACE(LOWER(TRIM(tok)), r'\s*=\s*', '=') AS t
        FROM UNNEST(SPLIT(cc, ',')) AS tok
        WHERE TRIM(tok) != ''
      )
    ) AS normalized_key,
    ARRAY(
      SELECT REGEXP_EXTRACT(LOWER(TRIM(tok)), r'^([a-z0-9_-]+)(?:\s*=|$)')
      FROM UNNEST(SPLIT(cc, ',')) AS tok
      WHERE TRIM(tok) != ''
    ) AS directive_names,
    REGEXP_EXTRACT(LOWER(cc), r'(?:^|,)\s*max-age\s*=\s*"?(\d+)"?(?:\s*,|$)') AS max_age_val
  FROM raw_cc
  WHERE cc IS NOT NULL AND TRIM(cc) != ''
),
stats AS (
  SELECT
    COUNT(*) AS total_responses,
    COUNTIF(normalized_key = 'immutable,max-age=31536000,public') AS exact_public_max_age_1y_immutable,
    COUNTIF(normalized_key = 'must-revalidate,no-cache,no-store') AS exact_no_cache_no_store_must_revalidate,
    COUNTIF(normalized_key = 'must-revalidate,no-cache') AS exact_no_cache_must_revalidate,
    COUNTIF(normalized_key = 'no-cache') AS exact_no_cache,
    COUNTIF(normalized_key = 'no-store') AS exact_no_store,
    COUNTIF('no-cache' IN UNNEST(directive_names)) AS dir_no_cache,
    COUNTIF('no-store' IN UNNEST(directive_names)) AS dir_no_store,
    COUNTIF('post-check' IN UNNEST(directive_names) OR 'pre-check' IN UNNEST(directive_names)) AS dir_post_or_pre_check,
    COUNTIF('stale-while-revalidate' IN UNNEST(directive_names)) AS dir_stale_while_revalidate,
    COUNTIF('stale-if-error' IN UNNEST(directive_names)) AS dir_stale_if_error,
    COUNTIF('immutable' IN UNNEST(directive_names)) AS dir_immutable,
    COUNTIF('s-maxage' IN UNNEST(directive_names)) AS dir_s_maxage,
    COUNTIF(max_age_val = '31557600') AS max_age_31557600,
    COUNTIF(max_age_val = '315360000') AS max_age_315360000,
    COUNTIF(max_age_val = '31536000') AS max_age_31536000,
    COUNTIF(max_age_val = '2592000') AS max_age_2592000,
    COUNTIF(max_age_val = '86400') AS max_age_86400,
    COUNTIF(max_age_val = '604800') AS max_age_604800,
    COUNTIF(max_age_val = '3600') AS max_age_3600,
    COUNTIF(max_age_val = '0') AS max_age_0
  FROM parsed
),
top_bank_counts AS (
  SELECT
    display_value,
    normalized_key,
    COUNT(*) AS freq
  FROM parsed
  WHERE display_value IS NOT NULL
    AND LENGTH(display_value) <= 120
    AND REGEXP_CONTAINS(display_value, r'^[a-z0-9_.,=\s"/-]+$')
  GROUP BY display_value, normalized_key
),
top_bank AS (
  SELECT
    display_value,
    freq
  FROM top_bank_counts
  QUALIFY ROW_NUMBER() OVER (PARTITION BY normalized_key ORDER BY freq DESC, display_value ASC) = 1
  ORDER BY freq DESC
  LIMIT 120
)
SELECT
  s.*,
  ARRAY(SELECT display_value FROM top_bank ORDER BY freq DESC) AS top_100
FROM stats s
