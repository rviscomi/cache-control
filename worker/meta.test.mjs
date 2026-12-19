import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ORIGIN, MAX_HEADER_INPUT_LEN, clampInput, buildMetaForHeader } from "./meta.mjs";

describe("worker/meta", () => {
  it("clamps and trims raw header input", () => {
    assert.equal(clampInput(null), "");
    assert.equal(clampInput("  no-store  "), "no-store");
    const long = "a".repeat(MAX_HEADER_INPUT_LEN + 50);
    assert.equal(clampInput(long).length, MAX_HEADER_INPUT_LEN);
  });

  it("builds dynamic social metadata for a shared header", () => {
    const meta = buildMetaForHeader("no-store");
    assert.equal(meta.title, "Cache-Control: no-store");
    assert.equal(
      meta.description,
      "Never stored by any browser, CDN, or proxy; every request fetches fresh from the origin."
    );
    assert.equal(meta.pageUrl, `${ORIGIN}/cache-control?v=no-store`);
    assert.equal(meta.imageUrl, `${ORIGIN}/og.png?v=no-store`);
    assert.match(meta.imageAlt, /Cache-Control: no-store/);
  });

  it("URL-encodes spaces and commas and truncates long titles cleanly", () => {
    const header =
      "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=604800";
    const meta = buildMetaForHeader(header);
    assert.ok(meta.title.length <= "Cache-Control: ".length + 58);
    assert.ok(meta.title.endsWith("\u2026"));
    assert.equal(meta.pageUrl, `${ORIGIN}/cache-control?v=${encodeURIComponent(header)}`);
    assert.equal(meta.imageUrl, `${ORIGIN}/og.png?v=${encodeURIComponent(header)}`);
    assert.ok(meta.description.length <= 180);
    assert.ok(meta.imageAlt.length <= 220);
  });

  it("builds dynamic social metadata for Set-Cookie and redacts high-entropy secrets", () => {
    const meta = buildMetaForHeader(
      "session=9f86d081884c7d659a2feaa0c55ad015; Path=/; Secure; HttpOnly; SameSite=Lax",
      "set-cookie"
    );
    assert.match(meta.title, /^Set-Cookie: session=<redacted>/);
    assert.doesNotMatch(meta.imageUrl, /9f86d081884c7d659a2feaa0c55ad015/);
    assert.match(meta.pageUrl, /^https:\/\/headers\.rviscomi\.dev\/set-cookie\?v=/);
    assert.match(meta.imageUrl, /h=set-cookie&v=/);
  });
});
