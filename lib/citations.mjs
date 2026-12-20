/**
 * Shared source citations for synthesis recommendations and cross-header interplay notes.
 * Fragment IDs match live headings on developer.chrome.com.
 *
 * @module lib/citations
 */

const MWG_SECURITY_URL = 'https://developer.chrome.com/docs/modern-web-guidance/guides/security/security';
const MWG_PRIVACY_URL = 'https://developer.chrome.com/docs/modern-web-guidance/guides/privacy/privacy';

function mwgCitation(id, baseUrl, hash) {
  return Object.freeze({
    id,
    label: 'Modern Web Guidance',
    url: hash ? `${baseUrl}#${hash}` : baseUrl,
  });
}

export const CITATIONS = Object.freeze({
  mwgSecurity: mwgCitation('mwg-security', MWG_SECURITY_URL, ''),
  mwgHsts: mwgCitation('mwg-hsts', MWG_SECURITY_URL, 'http_strict_transport_security_hsts'),
  mwgCookies: mwgCitation('mwg-cookies', MWG_SECURITY_URL, '13_secure_cookies'),
  mwgClickjacking: mwgCitation('mwg-clickjacking', MWG_SECURITY_URL, '14_clickjacking_protection_frame-ancestors_x-frame-options'),
  mwgReportOnly: mwgCitation('mwg-report-only', MWG_SECURITY_URL, '22_deploy_report-only_policies'),
  mwgCsp: mwgCitation('mwg-csp', MWG_SECURITY_URL, '32_enforcing_content_security_policy_csp'),
  mwgTrustedTypes: mwgCitation('mwg-trusted-types', MWG_SECURITY_URL, '33_trusted_types_enforcement'),
  mwgCoop: mwgCitation('mwg-coop', MWG_SECURITY_URL, '34_cross-origin_opener_policy_coop'),
  mwgCrossOriginIsolation: mwgCitation('mwg-cross-origin-isolation', MWG_SECURITY_URL, '36_cross-origin_isolation'),
  mwgXcto: mwgCitation('mwg-xcto', MWG_SECURITY_URL, 'x-content-type-options'),
  mwgReferrerPolicy: mwgCitation('mwg-referrer-policy', MWG_SECURITY_URL, 'referrer_policy'),
  mwgPermissionsPolicy: mwgCitation('mwg-permissions-policy', MWG_SECURITY_URL, 'permissions_policy'),
  mwgCors: mwgCitation('mwg-cors', MWG_SECURITY_URL, 'cross-origin_resource_sharing_cors'),
  mwgClearSiteData: mwgCitation('mwg-clear-site-data', MWG_SECURITY_URL, 'clear-site-data_logout'),
  mwgPrivacy: mwgCitation('mwg-privacy', MWG_PRIVACY_URL, ''),
  mwgPrivacyClearSiteData: mwgCitation('mwg-privacy-clear-site-data', MWG_PRIVACY_URL, '2_transparency_and_trust'),
});
