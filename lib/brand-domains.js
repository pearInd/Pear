/* =============================================================================
   PEAR - brand domains: which hosts may embed the fitting room for a brand
   -----------------------------------------------------------------------------
   LOCKSTEP: this file exists twice, byte for byte - Pear/lib/brand-domains.js (the
   check) and pear-admin/lib/brand-domains.js (what the Brands screen saves). Edit both.

   A stored domain is a bare host ("fox.co.il"). It covers itself and every subdomain,
   and nothing that merely ends in the same letters ("notfox.co.il").
   ============================================================================= */

/* Entries that would cover strangers' sites: shared hosting and store platforms, where
   every customer is a subdomain, and two-part country suffixes. A store on one of them is
   added by its own full host (pear-demo.myshopify.com). */
const SHARED_SUFFIXES = new Set([
  "co.il", "org.il", "net.il", "ac.il", "gov.il", "muni.il", "k12.il",
  "co.uk", "org.uk", "com.au", "co.nz", "co.jp", "co.za", "com.br", "com.tr", "com.mx", "co.in",
  "myshopify.com", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "github.io",
  "web.app", "firebaseapp.com", "herokuapp.com", "onrender.com", "wixsite.com", "wordpress.com",
  "webflow.io", "squarespace.com", "blogspot.com", "azurewebsites.net", "cloudfront.net",
]);

/* "https://www.Fox.co.il/men?x=1" -> "fox.co.il". null when it is not a usable domain.
   new URL() also turns a Hebrew domain into the punycode the browser sends as Origin. */
export function normalizeDomain(raw) {
  let s = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!s || s.length > 300) return null;
  s = s.replace(/^\*\./, "");
  let host;
  try { host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : "https://" + s).hostname; } catch { return null; }
  host = host.replace(/\.$/, "").replace(/^www\./, "");
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host)) return null;
  return SHARED_SUFFIXES.has(host) ? null : host;
}

/* The host of an http(s) Origin header, or null ("null", missing, a file: page). */
export function originHost(origin) {
  if (typeof origin !== "string" || !/^https?:\/\//i.test(origin)) return null;
  try { return new URL(origin).hostname.toLowerCase().replace(/\.$/, "") || null; } catch { return null; }
}

export function hostMatches(host, domain) {
  return !!host && !!domain && (host === domain || host.endsWith("." + domain));
}

/* Stored rows are normalised again on the way in: one typed straight into the database
   ("https://fox.co.il/", "com") must neither miss its store nor open the check to everyone. */
export function cleanDomains(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(normalizeDomain).filter(Boolean))];
}

export function hostAllowed(host, domains) {
  return cleanDomains(domains).some((d) => hostMatches(host, d));
}
