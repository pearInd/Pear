/* =============================================================================
   PEAR / MERIDIAN - secure backend proxy for Decart Lucy VTON (realtime)
   -----------------------------------------------------------------------------
   Token-minting strategy (three-tier waterfall, most to least specific):

     Tier 1 - SDK  : decart.tokens.create({ expiresIn, allowedModels })
     Tier 2 - REST : POST https://api.decart.ai/v1/realtime/tokens
     Tier 3 - REST : POST https://api.decart.ai/v1/client/tokens

   Each tier logs the full Decart response body on failure so the exact
   upstream error is visible in the server terminal.  The browser always
   receives a clean JSON object - either { apiKey, expiresAt, model } or
   { error, message, decart_status, decart_body }.

   Endpoints exposed by this server:
     POST|GET /api/realtime-token   → ephemeral ek_… token
     POST|GET /api/tryon            → alias (blueprint-compatible)
     GET      /api/health           → diagnostics
   ============================================================================ */

import "dotenv/config";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDecartClient } from "@decartai/sdk";
import { logTryOn } from "./lib/sheets.js";
import { supabase } from "./lib/supabase.js";
/* Shared with scripts/backfill-garment-categories.js - see lib/garment-category.js
   on why the garment-category verdict is its own Gemini call rather than a sixth
   field on classifyFrontBackDetailed() (short version: that one is stamped with
   CLASSIFIER_PROMPT_VERSION, and widening it re-classifies the whole catalog). */
import { classifyGarmentFull } from "./lib/garment-category.js";
import { geminiReplyText, geminiReplyShape, parseGeminiJson, MODEL_REPLY_MAX_TOKENS } from "./lib/model-reply.js";
/* Where the garment is in a store photo, so the room can paint the store's model out of the rear
   reference before it is sent (2026-10-08 - see lib/garment-box.js and GET /api/garment-box). */
import { detectGarmentBand, GARMENT_BOX_VERSION } from "./lib/garment-box.js";
/* How the garment sits on the store's model - the fit sentence read from the photo (2026-11-11, lib/garment-fit.js). */
import { detectGarmentFit, GARMENT_FIT_VERSION } from "./lib/garment-fit.js";
import { estimateBodyFromPhoto, sanitizeBodyEstimateRequest } from "./lib/body-estimate.js";
import { photoTryOn, sanitizePhotoTryOnRequest } from "./lib/photo-tryon.js";
import { makeStoreSizeChartHandler } from "./lib/store-size-charts.js";
/* The size charts and the fit - moved out of the browser 2026-09-26 (see lib/sizing.js). */
import { computeSizeVerdict, sanitizeSizeEvidence } from "./lib/sizing.js";
/* The prompt engine - moved out of the browser 2026-09-26 (see lib/prompts.js). */
import { sanitizePromptRequest } from "./lib/prompts.js";
import { promptTokenForRequest } from "./lib/prompt-token.js";
/* The render engine behind our edge (2026-10-03): the token route answers with a SEALED ticket the edge
   opens (lib/rt-proxy.js) - the engine's key, its format and the model id never reach the page. */
import { sealTicket } from "./lib/rt-proxy.js";
/* Who a costly call belongs to, and whether it may run (2026-12-22 - lib/brands.js). */
import { createBrandService, BRAND_QUERY } from "./lib/brands.js";
import { createPasskeyService } from "./lib/passkeys.js";


const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ── environment ─────────────────────────────────────────────────────────── */
const KEY_SOURCE =
  (process.env.DECART_API_KEY    && "DECART_API_KEY") ||
  (process.env.DESCARTES_API_KEY && "DESCARTES_API_KEY") ||
  null;
const API_KEY  = process.env.DECART_API_KEY || process.env.DESCARTES_API_KEY || "";
const PORT     = Number(process.env.PORT) || 3000;
// Bumped 2026-09-12 from the "lucy-vton-latest" alias to the explicit "lucy-vton-3.5"
// version id (override via DECART_VTON_MODEL). Keep in lockstep with the hardcoded
// model.name in fitting-room/app.js's buildRealtimeConnectOpts() - this value only
// scopes the minted ek_ token (trySDK/tryREST below); the browser's actual
// realtime.connect() call uses its own separate literal, unaffected by this env var.
const VTON_MODEL  = process.env.DECART_VTON_MODEL  || "lucy-vton-3.5";
/* THE BROWSER'S TOKEN LIVES MINUTES, NOT AN HOUR (2026-11-01). The page gets a short-lived engine token, sealed (§2.24) -
   and the seal is obfuscation only (its code is public), so the lifetime and the scope ARE the protection. A session is
   capped at 90s by the edge (§2.32) and the room re-mints 30s before expiry (mintEphemeralToken), so 300s is ample; an
   environment value above it is clamped, never trusted. */
const TOKEN_TTL   = Math.min(300, Math.max(30, Number(process.env.DECART_TOKEN_TTL) || 300));
const ALLOWED_ORIGINS = (process.env.DECART_ALLOWED_ORIGINS || "")
  .split(",").map((s) => s.trim()).filter(Boolean);

/* Brand keys, allowed domains and usage counting. BRAND_ENFORCE=off|log|on, "log" by default: count and
   log, never block. */
const brands = createBrandService({ getClient: () => supabase });

/* Shopper passkeys, beside the e-mailed code. Off (503, no button in the room) until supabase_setup_v24.sql runs. */
const passkeys = createPasskeyService({
  getClient: () => supabase, findUserByEmail, publicUser: userWithLastFitting, mayEmbed: brands.mayEmbed,
});

/* ── Express setup ───────────────────────────────────────────────────────── */
const app = express();
app.use(express.json({ limit: "8mb" }));
app.disable("x-powered-by");
app.set("trust proxy", true);   // Vercel/edge sets X-Forwarded-For; needed for req.ip + rate limiting

/* ── Security headers (all responses) ──────────────────────────────────────────
   Applied globally so HTML pages (not just /api) carry hardening headers. The rest
   of the site allows same-origin framing so the storefront can embed the fitting
   room (its "back to store" link uses target="_top", implying embedding). The admin
   dashboard that used to get its own deny-framing branch here was removed from this
   project on 2026-09-26, with every /api/admin* route. */
app.use((req, res, next) => {
  res.header("X-Content-Type-Options", "nosniff");
  res.header("Referrer-Policy", "strict-origin-when-cross-origin");
  res.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  // The fitting room is embedded cross-origin by the pear-widget.js modal on
  // third-party store pages, so it (and the widget assets) must be frameable
  // from anywhere. It is a public, unauthenticated surface - the clickjacking
  // protections stay in force on the rest of the site.
  const isEmbeddable = /^\/(fitting-room|widget)(\/|$)/i.test(req.path);
  if (isEmbeddable) {
    /* A room opened with a valid brand token may be framed by that brand's domains only (lib/brands.js).
       No token, or one that does not verify - any embed today - keeps the open policy. */
    res.header("Content-Security-Policy", brands.framePolicy(req.query[BRAND_QUERY]) || "frame-ancestors *");
    // No-store: the fitting-room HTML/JS/CSS iterate
    // fast (active demo work) and are embedded via <iframe>/<script src> on third-party
    // pages we don't control the caching of, so nothing here should ever be served
    // from a browser/CDN/proxy cache - every load must hit the origin fresh. Query
    // strings (id/itemType/color/img) are irrelevant once caching is off outright.
    res.header("Cache-Control", "no-store, no-cache, must-revalidate");
  } else {
    res.header("X-Frame-Options", "SAMEORIGIN");
    res.header("Content-Security-Policy", "frame-ancestors 'self'");
  }
  next();
});

/* ── Lightweight in-memory rate limiter ────────────────────────────────────────
   Sliding-window per client IP. NOTE: on serverless (Vercel) each warm instance
   keeps its own counters, so this is a best-effort brake against casual flooding
   /brute-forcing, not a distributed guarantee. For hard limits put a shared store
   (Upstash/Redis) or the platform WAF in front. Still, it meaningfully raises the
   cost of registration spam, session-table flooding, and token-mint abuse. */
function rateLimit({ windowMs, max }) {
  const hits = new Map();   // ip -> [timestamps]
  return (req, res, next) => {
    const ip =
      (req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
      req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    arr.push(now);
    hits.set(ip, arr);
    if (hits.size > 5000) {                 // opportunistic cleanup of idle IPs
      for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    }
    if (arr.length > max) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: "rate_limited", message: "Too many requests - slow down." });
    }
    next();
  };
}

// Per-surface limiters (generous enough to never bother a real user).
const tokenLimiter    = rateLimit({ windowMs: 60_000, max: 30 });   // ek_ token mint - costs money
const sessionLimiter  = rateLimit({ windowMs: 60_000, max: 40 });   // session-log ingest
const userLimiter     = rateLimit({ windowMs: 60_000, max: 20 });   // user registration
const trackLimiter    = rateLimit({ windowMs: 60_000, max: 60 });   // analytics ping
const proxyLimiter    = rateLimit({ windowMs: 60_000, max: 120 });  // image proxy
const classifyLimiter = rateLimit({ windowMs: 60_000, max: 200 });   // garment front/back classification - calls Gemini
const storeCatalogLimiter = rateLimit({ windowMs: 60_000, max: 30 }); // "Complete the Look" store-scoped catalog reads
const sizeLimiter     = rateLimit({ windowMs: 60_000, max: 120 });  // size verdicts - one per NEW measurement set, memoised client-side
const promptLimiter   = rateLimit({ windowMs: 60_000, max: 240 });  // wire prompts - a few per garment (angle x size delta), memoised client-side
const bodyEstimateLimiter = rateLimit({ windowMs: 60_000, max: 10 }); // height/weight from a photo - one model call per press
const brandSessionLimiter = rateLimit({ windowMs: 60_000, max: 60 });  // brand tokens - one per shopper per ~25 min
const passkeyLimiter = rateLimit({ windowMs: 60_000, max: 30 });     // two calls per sign-in, two per new passkey
const photoTryOnLimiter = rateLimit({ windowMs: 60_000, max: 6 });   // photo try-on - one image generation per photo

/* ── CORS enforcement ────────────────────────────────────────────────────────
   The fitting room is PUBLICLY ACCESSIBLE to any anonymous visitor - no login
   or account is required. CORS is used solely to ensure API calls originate
   from our storefront domain, not from third-party scrapers or abusers.

   Production: set DECART_ALLOWED_ORIGINS to your live domain(s), e.g.:
     DECART_ALLOWED_ORIGINS=https://yourstore.vercel.app,https://yourshop.myshopify.com
   Dev / unset: all origins are allowed (with a one-time startup warning) so a
   missing env var never silently breaks a live deployment.

   WebRTC transport: DTLS/SRTP is mandated by the WebRTC spec and enforced by
   the browser - all peer-connection media is end-to-end encrypted regardless
   of this server's config.
   Zero-retention: this proxy never receives, buffers, or persists user images,
   WebRTC frames, or body measurements.  It only mints short-lived ek_ tokens;
   all sensitive data flows over the encrypted peer channel to Decart's servers. */
const ORIGINS_LOCKED = ALLOWED_ORIGINS.length > 0;

const isOriginAllowed = (origin, reqHost) => {
  if (!origin) return true;              // same-origin / server-to-server requests
  if (!ORIGINS_LOCKED) return true;      // open fallback - env var not configured yet
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  // Auto-allow the server's own host so a fetch() from /fitting-room/ to
  // /api/realtime-token always works on any Vercel URL, preview deployment,
  // or custom domain without needing to update DECART_ALLOWED_ORIGINS.
  if (reqHost &&
      (origin === `https://${reqHost}` || origin === `http://${reqHost}`)) return true;
  return false;
};

/* /api/classify-images is called cross-origin FROM the third-party store's own
   domain (fox.co.il, etc.) by widget/pear-widget.js's classifyImages() - by
   design that call must succeed from ANY storefront, unlike the rest of /api
   which is deliberately locked to our own storefront via DECART_ALLOWED_ORIGINS.
   When ORIGINS_LOCKED is on and the store's origin isn't allowlisted, the
   origin-lock below used to reject it - both the OPTIONS preflight (403, via
   `allowed ? 204 : 403`) and the real POST (403 with ACAO: "null") - which the
   browser surfaces as a CORS failure (ERR_FAILED) exactly as reported. This is
   the ONLY origin-lock bypass; every other /api route keeps the existing
   DECART_ALLOWED_ORIGINS enforcement below, completely untouched.
   /api/send-otp and /api/verify-otp get the same bypass: the fitting-room
   iframe is embedded on third-party store domains, so its identity-gate calls
   hit this same origin-lock 403 there too. /api/users/relink is the monthly
   re-auth's device-relink step (Case 3 - new device, email already
   registered) and runs from that same embedded identity-gate flow, so it
   needs the identical bypass. /api/brand-session is asked by the widget from the
   store's own page (lib/brands.js checks the Origin against the brand itself). */
const PUBLIC_API_PATHS = new Set(["/brand-session", "/classify-images", "/send-otp", "/verify-otp", "/users/relink"]);   // mount-relative (see app.use("/api", …) below)

app.use("/api", (req, res, next) => {
  const origin = req.headers.origin || "";
  const isPublicEndpoint = PUBLIC_API_PATHS.has(req.path);
  const allowed = isPublicEndpoint || isOriginAllowed(origin, req.headers.host);

  if (isPublicEndpoint) {
    res.header("Access-Control-Allow-Origin", "*");
  } else if (origin) {
    res.header("Access-Control-Allow-Origin", allowed ? origin : "null");
  }
  res.header("Vary",                          "Origin");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Pear-Brand");
  res.header("Access-Control-Max-Age",       "600");
  res.header("X-Content-Type-Options",       "nosniff");
  res.header("Referrer-Policy",              "strict-origin-when-cross-origin");

  if (req.method === "OPTIONS") return res.sendStatus(allowed ? 204 : 403);
  if (!allowed) {
    console.warn(
      `[cors] blocked: origin="${origin}" host="${req.headers.host}" ` +
      `allowed=[${ALLOWED_ORIGINS.join(", ") || "(none)"}]`
    );
    return res.status(403).json({ error: "forbidden", message: "Origin not allowed." });
  }
  console.log(`[api] ${req.method} ${req.originalUrl}`);
  next();
});

/* ── SDK client (holds the permanent key - never sent to the browser) ─────── */
let decart = null;
if (API_KEY && /^(?:one)?dct_|^dct_last-/.test(API_KEY)) {
  try {
    decart = createDecartClient({ apiKey: API_KEY });
    console.log(`✓ Decart SDK client initialised (key from ${KEY_SOURCE}).`);
  } catch (err) {
    console.error("✗ Decart SDK init failed:", err?.message || err);
  }
} else {
  console.warn(
    "⚠ No valid Decart key found in DECART_API_KEY or DESCARTES_API_KEY.\n" +
    "  Set DECART_API_KEY in .env (copy from platform.decart.ai → API Keys).\n" +
    "  /api/realtime-token will return 503 until a key is configured."
  );
}

/* ── Tier 1: SDK ─────────────────────────────────────────────────────────── */
/* The page's own origin, when it is THIS server's host - the same rule isOriginAllowed() applies
   ("always works on any Vercel URL, preview deployment, or custom domain"), carried into the token.
   REPORTED 2026-10-01 on a new preview branch: "the live measurement failed: Origin not allowed".
   Our server minted the token (the CORS gate lets a page call its own host), but the token was
   scoped to DECART_ALLOWED_ORIGINS alone, which named the OLD preview's URL and not the new one,
   so the render engine refused the connection. A token for our own page now also names that page's
   origin; production (app.pear-ai.io, already on the list) is unchanged, and an origin that is
   neither ours nor listed never reaches here (the CORS gate refuses it first). */
function ownPageOrigin(req) {
  const origin = req && req.headers ? req.headers.origin : undefined;
  const host = req && req.headers ? req.headers.host : undefined;
  if (typeof origin !== "string" || typeof host !== "string" || !host) return null;
  return origin === `https://${host}` || origin === `http://${host}` ? origin : null;
}

async function trySDK(extraOrigins = []) {
  if (!decart) throw Object.assign(new Error("SDK not initialised"), { tier: "sdk" });

  const opts = { expiresIn: TOKEN_TTL, allowedModels: [VTON_MODEL] };
  if (ALLOWED_ORIGINS.length) opts.allowedOrigins = [...new Set([...ALLOWED_ORIGINS, ...extraOrigins])];

  let token;
  try {
    token = await decart.tokens.create(opts);
  } catch (errScoped) {
    console.warn(`[tier1-sdk] scoped create failed: ${errScoped?.message || errScoped}`);
    /* NEVER BARE (2026-11-01): this retry was a create with no argument at all - the engine's default lifetime, every
       model - and that token went to the browser. It keeps its lifetime and its one model; only the origin list (the part
       an engine may refuse to parse) is dropped. If this fails too, the REST tiers (lifetime + model) are next. */
    token = await decart.tokens.create({ expiresIn: TOKEN_TTL, allowedModels: [VTON_MODEL] });
  }

  if (!token?.apiKey) throw Object.assign(new Error("SDK returned no apiKey"), { tier: "sdk" });
  console.log("[tier1-sdk] ✓ token minted via SDK");
  return {
    apiKey:      token.apiKey,
    expiresAt:   token.expiresAt   ?? null,
    permissions: token.permissions ?? null,
  };
}

/* ── Tier 2 & 3: direct REST ─────────────────────────────────────────────── */
const REST_ENDPOINTS = [
  "https://api.decart.ai/v1/realtime/tokens",  // 2026 realtime endpoint
  "https://api.decart.ai/v1/client/tokens",    // legacy client endpoint
];

async function tryREST(url) {
  const body = JSON.stringify({ model: VTON_MODEL, expires_in: TOKEN_TTL });
  console.log(`[rest] POST ${url}`);

  const resp = await fetch(url, {
    method:  "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY":    API_KEY,
      "Authorization": `Bearer ${API_KEY}`,
    },
    body,
  });

  const rawText = await resp.text();

  if (!resp.ok) {
    // Log the full upstream response so the exact Decart error is visible.
    console.error(
      `[rest] ✗ ${url} → HTTP ${resp.status}\n` +
      `  response body: ${rawText}`
    );
    const err = new Error(`Decart ${resp.status} from ${url}`);
    err.decart_status = resp.status;
    err.decart_body   = rawText;
    err.tier          = "rest";
    throw err;
  }

  let parsed;
  try { parsed = JSON.parse(rawText); } catch (_) {
    throw Object.assign(new Error("Decart returned non-JSON"), { tier: "rest", decart_body: rawText });
  }

  // Accept either { apiKey } (SDK-style) or { api_key } (REST-style)
  const apiKey = parsed.apiKey || parsed.api_key || parsed.token || parsed.key;
  if (!apiKey) {
    console.error(`[rest] ✗ ${url} → no apiKey field in response: ${rawText}`);
    throw Object.assign(new Error("Decart response has no apiKey field"), { tier: "rest", decart_body: rawText });
  }

  console.log(`[rest] ✓ token minted via ${url}`);
  return {
    apiKey,
    expiresAt:   parsed.expiresAt ?? parsed.expires_at ?? null,
    permissions: parsed.permissions                    ?? null,
  };
}

/* ── Waterfall: SDK → REST endpoints in order ────────────────────────────── */
async function mintTokenWaterfall(extraOrigins = []) {
  // Tier 1
  try { return await trySDK(extraOrigins); } catch (e) {
    console.warn(`[waterfall] SDK failed (${e.message}), trying REST fallback…`);
  }

  // Tier 2 + 3
  let lastErr;
  for (const url of REST_ENDPOINTS) {
    try { return await tryREST(url); } catch (e) {
      lastErr = e;
      console.warn(`[waterfall] ${url} failed, trying next…`);
    }
  }

  // All tiers exhausted - surface the last error
  const err = lastErr || new Error("All token-mint strategies failed");
  err.allFailed = true;
  throw err;
}

/* ── Express handler ─────────────────────────────────────────────────────── */
async function mintToken(req, res) {
  console.log(`[realtime-token] ${req.method} ${req.originalUrl} - request received`);
  /* NOTHING IN THESE ANSWERS NAMES THE ENGINE (2026-10-03): the page reads `t` (a sealed ticket - only
     the edge opens it, lib/rt-proxy.js) and `exp`. The engine's own error text stays in this log. */
  if (!API_KEY) {
    console.error("[mintToken] no render-engine key configured (DECART_API_KEY)");
    return res.status(503).json({ error: "engine_unconfigured", message: "The render service is not configured." });
  }

  try {
    const own = ownPageOrigin(req);
    const token = await mintTokenWaterfall(own ? [own] : []);
    return res.json({ t: sealTicket(token.apiKey), exp: token.expiresAt ?? null });
  } catch (err) {
    console.error("[mintToken] all tiers failed:", err?.message || err, err?.decart_status ?? "", err?.decart_body ?? "");
    return res.status(502).json({
      error:   "token_mint_failed",
      message: "Could not start the render service.",
      status:  err?.decart_status ?? null,
    });
  }
}

/* ── Routes ──────────────────────────────────────────────────────────────── */
function mountTokenRoute(p) {
  app.route(p)
    .get(tokenLimiter, brands.guard("live_session"), mintToken)
    .post(tokenLimiter, brands.guard("live_session"), mintToken)
    .all((_req, res) =>
      res.set("Allow", "GET, POST, OPTIONS").status(405).json({
        error:   "method_not_allowed",
        message: `Use GET or POST on ${p}. If you're getting 405, make sure the page is ` +
                 `served by THIS Express server: http://localhost:${PORT}/pear-demo/`,
      })
    );
}

app.post("/api/brand-session", brandSessionLimiter, brands.session);
/* The code e-mail costs a send, so it needs a store's pass too. Here and not on the route: that
   block runs standalone in otp-single-verification (CLAUDE.md §2.6). */
app.use("/api/send-otp", brands.guard("otp", { count: false }));
app.post("/api/passkey/:step", passkeyLimiter, brands.guard("passkey", { count: false }), passkeys.handler(ownPageOrigin));

mountTokenRoute("/api/realtime-token");
mountTokenRoute("/api/tryon");

app.get("/api/health", (req, res) => {
  /* Public: says it is up. The engine, model and key source only for the support token (CLAUDE.md §2.11). */
  if (isDebugToken(req.query.dk)) return res.json({ ok: true, engine: !!decart, model: VTON_MODEL, keySource: KEY_SOURCE, ttl: TOKEN_TTL });
  res.json({ ok: true });
});

app.get("/api/speed-probe", (_req, res) => {
  const payload = Buffer.alloc(102_400); // 100 KB calibration payload for bandwidth check
  res
    .set("Content-Type", "application/octet-stream")
    .set("Cache-Control", "no-store, no-cache, must-revalidate")
    .set("Pragma", "no-cache")
    .send(payload);
});

/* ── Analytics: log a garment try-on to Google Sheets ───────────────────────── */
app.post("/api/track-tryon", trackLimiter, async (req, res) => {
  const { garmentId, garmentName, garmentType, subType, size } = req.body || {};
  const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.ip || "";
  try {
    await logTryOn({ garmentId, garmentName, garmentType, subType, size, ip });
    console.log("[track-tryon] sheet row written");
    res.json({ ok: true });
  } catch (err) {
    console.error("[track-tryon] sheet write failed:", err?.message);
    res.json({ ok: false, error: err?.message });
  }
});

/* ═══════════════════════════════════════════════════════════════════════════
   SESSION LOG - ingest only
   ---------------------------------------------------------------------------
   The fitting room POSTs one row per try-on; rows persist in Supabase
   (lib/supabase.js). There is no read or delete API any more: the admin
   dashboard and every /api/admin* route were removed from this project on
   2026-09-26. The data itself is untouched - read it in Supabase directly.
   ══════════════════════════════════════════════════════════════════════════ */

/* ── Session persistence ──────────────────────────────────────────────────────
   Durable storage via Supabase (Postgres). Survives cold starts, redeploys,
   and is shared across all server instances. Requires the `sessions` table
   created by supabase_setup.sql and two env vars:
     SUPABASE_URL              - from Supabase Dashboard → Settings → API
     SUPABASE_SERVICE_ROLE_KEY - from Supabase Dashboard → Settings → API
   ──────────────────────────────────────────────────────────────────────────── */
console.log(`[sessions] storage backend: ${supabase ? "Supabase" : "DISABLED (env vars missing)"}`);

/* Guard for Supabase-backed routes. When the client is null (env vars missing)
   we return a clear 503 instead of dereferencing null and crashing. Returns true
   when it has already sent the error response, so the caller should `return`. */
function storageUnavailable(res) {
  if (supabase) return false;
  res.status(503).json({
    ok: false,
    error: "storage_unconfigured",
    message: "Database not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing). " +
             "Session and user features are temporarily unavailable.",
  });
  return true;
}

/* Shopper gender for the admin's distributions (pear-admin supabase_setup_v10.sql:
   users.gender / sessions.gender, CHECK 'male' | 'female'). The room's switch speaks
   "men" / "women" (currentUserGender in fitting-room/app.js); this maps it to the
   stored vocabulary. Anything else - unset, "unisex", junk - is null ("not stated"). */
function storedGender(v) {
  const g = String(v == null ? "" : v).trim().toLowerCase();
  if (g === "men" || g === "male") return "male";
  if (g === "women" || g === "female") return "female";
  return null;
}

/* A session must never be lost over the optional gender column: if the database
   has not got it yet (migration not run), save the row without it. */
const isMissingGenderColumn = (error) => /gender/i.test(error?.message || "");
const isMissingStoreColumn = (error) => /store_name/i.test(error?.message || "");

async function saveSessionLog(entry) {
  let { error } = await supabase.from("sessions").insert([entry]);
  if (error && "store_name" in entry && isMissingStoreColumn(error)) {
    const { store_name, ...untagged } = entry;
    entry = untagged;
    ({ error } = await supabase.from("sessions").insert([entry]));
  }
  if (error && "gender" in entry && isMissingGenderColumn(error)) {
    console.warn("[sessions] sessions.gender is missing - saved without it (run pear-admin supabase_setup_v10.sql).");
    const { gender, ...rest } = entry;
    ({ error } = await supabase.from("sessions").insert([rest]));
  }
  if (error) throw new Error(error.message);
  // Return approximate total count without a separate COUNT query.
  return null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   USER IDENTITY - first-time visitors enter name + email once; the browser is
   then remembered via a client-generated device_id (localStorage 'pear_device_id').
   On return visits the client looks the user up by device_id and skips the form,
   so new measurements just attach to the existing profile via sessions.user_id.
   ══════════════════════════════════════════════════════════════════════════ */
/* device_id is NOT unique (a shared/QA browser can legitimately attach to several
   different email-identified profiles over its lifetime - see V3 migration), so
   this can no longer assume a single row. Used by GET/PATCH /api/users/:deviceId
   for returning-device auto-login and the measurements refresh - never by
   createUser's identification logic, which must go by email alone. Returns the
   most recently touched row, an accepted tradeoff for the auto-login convenience
   (see fitting-room/app.js setupIdentityGate comment). */
async function findUserByDeviceId(deviceId) {
  const { data, error } = await supabase
    .from("users")
    .select("*")
    .eq("device_id", deviceId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/* Email is the human-facing UNIQUE identity (a person keeps their address across
   browsers/devices) - enforced both here in application logic AND by a UNIQUE
   index in the database (see supabase_setup_v6.sql). We store and compare it
   normalized to trimmed lowercase so "Dana@Example.com" and "dana@example.com "
   both resolve to the same user. */
function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

async function findUserByEmail(email) {
  const norm = normalizeEmail(email);
  if (!norm) return null;
  // .limit(1) BEFORE reading a single row: if pre-existing legacy rows (from
  // before email became the identity key) normalize to the same address, a bare
  // .maybeSingle() throws "multiple rows returned" and every lookup for that
  // email 500s - masquerading as "the whole feature doesn't work." Taking the
  // most recent of any duplicates keeps this working even before that legacy
  // data is cleaned up.
  const { data, error } = await supabase
    .from("users")
    .select("*")
    .eq("email", norm)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/* Shape a user row for the client. NOTE: this used to strip email as PII (an
   unauthenticated endpoint never returned it). The returning-user profile panel
   now needs to display email, so it's included - device_id is an unguessable
   client-generated UUID that already proves "this is the browser that
   registered", a comparable trust level to what already gates the account.
   height/weight live directly on `users` now (see supabase_setup_v7.sql) -
   the single source of truth for "this person's current measurements";
   `sessions` stays the append-only try-on log. */
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, email: u.email,
    // age is intentionally NOT surfaced - see updateUserMeasurements()'s note. A row
    // written by an older build may still hold one; nothing is entitled to read it.
    height: u.height, weight: u.weight,
    gender: u.gender ?? null,
    created_at: u.created_at,
  };
}

/* The profile, with the date of the shopper's last fitting anywhere (the newest `sessions` row filed under them).
   A browser that has not seen them before has no date of its own and used to ask for the measurements again as if a
   month had passed. No answer from the table = no date, and the room asks as it did. */
async function userWithLastFitting(u) {
  let at = null;
  try {
    const { data } = await supabase.from("sessions").select("created_at").eq("user_id", u.id)
      .order("created_at", { ascending: false }).limit(1);
    at = data?.[0]?.created_at || null;
  } catch (err) { console.warn("[users] last fitting unknown:", err?.message); }
  return { ...publicUser(u), last_fitting_at: at };
}

/* ═══════════════════════════════════════════════════════════════════════════
   EMAIL OTP VERIFICATION - first-time visitors (no remembered device_id) must
   verify their email with a 6-digit code before their user row is created.
   Codes live in memory only (otpStore) - reset on server restart is an
   accepted tradeoff (see fitting-room/app.js verifyOtp/resendOtp). Sending
   goes through Resend (RESEND_API_KEY); returning visitors never hit this. */
const otpStore = new Map();      // normalized email -> { code, expires }
const otpAttempts = new Map();   // normalized email -> { count, windowStart }
const OTP_TTL_MS = 60_000;
const OTP_MAX_PER_HOUR = 10;

/* Consumed-but-not-yet-expired records are kept (see /api/verify-otp), so drop
   the dead ones whenever a new flow starts rather than letting the map grow one
   entry per address forever. */
function sweepOtpStore() {
  const now = Date.now();
  for (const [addr, rec] of otpStore) if (now > rec.expires) otpStore.delete(addr);
}

function otpRateLimited(email) {
  const now = Date.now();
  const rec = otpAttempts.get(email);
  if (!rec || now - rec.windowStart > 3_600_000) {
    otpAttempts.set(email, { count: 1, windowStart: now });
    return false;
  }
  if (rec.count >= OTP_MAX_PER_HOUR) return true;
  rec.count += 1;
  return false;
}

app.post("/api/send-otp", userLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const name  = String(req.body?.name || "").trim().slice(0, 80);
  if (!email || !name) {
    return res.status(400).json({ ok: false, error: "missing_fields", message: "email and name are required." });
  }
  if (otpRateLimited(email)) {
    return res.status(429).json({ ok: false, error: "rate_limited", message: "יותר מדי בקשות - נסה שוב בעוד שעה." });
  }

  sweepOtpStore();
  const code = Math.floor(100000 + Math.random() * 900000);
  otpStore.set(email, { code, expires: Date.now() + OTP_TTL_MS });

  try {
    if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY not configured");
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "PEAR Virtual Try-On <noreply@pear-ai.io>",
        to: email,
        subject: `קוד האימות שלך: ${code}`,
        html: `
          <div dir="rtl" style="font-family:sans-serif;max-width:400px;margin:0 auto;padding:32px;">
            <h2 style="color:#000;">PEAR Virtual Try-On</h2>
            <p>הקוד שלך להתחברות:</p>
            <div style="background:#f4f4f4;border-radius:8px;padding:24px;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px;color:#000;">
              ${code}
            </div>
            <p style="color:#999;font-size:13px;margin-top:24px;">הקוד תקף לדקה אחת.</p>
          </div>
        `,
      }),
    });
    if (!resp.ok) {
      const text = await resp.text();
      console.error(`[send-otp] Resend ${resp.status}: ${text}`);
      throw new Error(`Resend ${resp.status}`);
    }
    console.log(`[send-otp] code sent to ${email}`);
    res.json({ ok: true });
  } catch (err) {
    console.error("[send-otp] failed:", err?.message || err);
    res.status(502).json({ ok: false, error: "send_failed", message: err?.message || "Could not send verification email." });
  }
});

/* THE BUG THIS CLOSES: "it asked me for the code twice."
   This used to otpStore.delete(email) the instant a code verified - strictly
   once-only. That turned every RETRY into a second code entry, and a retry is
   not something the client always chooses: a dropped response, a mobile radio
   re-transmitting the POST, a proxy replay, or two verifies raced onto the wire
   by a double Enter (the client-side half of this is OTP_IN_FLIGHT in
   fitting-room/app.js). One of them won, the other came back `expired`, and the
   shopper - who had just verified correctly - was told to request a new code.

   So verification is now IDEMPOTENT: the same code, for the same email, keeps
   answering ok for as long as that code was already going to live. Consumption
   does NOT extend the record by a millisecond - `expires` is untouched - so
   this adds no window a live code did not already have, and re-answering ok
   grants nothing a first verify did not (the account write is a separate,
   email-keyed, idempotent call). A DIFFERENT code is still refused, an expired
   one is still expired, and the record is dropped on expiry / by sweepOtpStore. */
app.post("/api/verify-otp", userLimiter, (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const code  = String(req.body?.code || "").trim();
  const rec   = otpStore.get(email);

  if (!rec || Date.now() > rec.expires) {
    otpStore.delete(email);
    return res.json({ ok: false, error: "expired" });
  }
  if (String(rec.code) !== code) {
    rec.misses = (rec.misses || 0) + 1;
    return res.json({ ok: false, error: "invalid" });
  }
  // Logged, not silent: a replay is BENIGN but it is also the only signal that
  // something upstream is double-dispatching. If this line starts appearing in
  // volume, look at the client guards (OTP_IN_FLIGHT) before anything else.
  if (rec.consumed) console.log(`[verify-otp] replay accepted for ${email} (code still within its TTL)`);
  rec.consumed = true;   // kept, not deleted - see the block above
  /* The proof that lets the room offer a passkey (lib/passkeys.js). A passkey outlives the code, so a code that was
     guessed at gives none. typeof: this block runs standalone in otp-single-verification. */
  const ticket = typeof passkeys !== "undefined" && !(rec.misses > 5) ? passkeys.ticketFor(email) : null;
  res.json(ticket ? { ok: true, passkeyTicket: ticket } : { ok: true });
});

/* POST /api/users - identify (or create) a user by EMAIL. Email is the ONLY
   lookup key here - device_id is never consulted for identification, it is
   purely an audit field written/refreshed on the matched row. This is
   deliberate: an earlier version checked device_id FIRST ("known browser →
   return its profile"), which meant typing a different name/email into the
   identity form on a browser that had registered before silently returned the
   PREVIOUS visitor's real saved profile instead of respecting what was typed.
   See supabase_setup_v6.sql for the matching schema change (email UNIQUE,
   device_id no longer unique). Returns { ok, user, ...measurements }. */
async function createUser(req, res) {
  if (storageUnavailable(res)) return;
  const b = req.body || {};
  const str = (v, max = 80) => (v == null ? "" : String(v).trim().slice(0, max));
  const deviceId = str(b.deviceId, 64);
  const name     = str(b.name, 80);
  const email    = normalizeEmail(str(b.email, 254));

  if (!deviceId || !name || !email) {
    return res.status(400).json({
      error: "missing_fields",
      message: "deviceId, name and email are all required.",
    });
  }

  const sameName = (a, c) =>
    String(a || "").trim().toLowerCase() === String(c || "").trim().toLowerCase();

  // Same person, matching name → re-link this device to their profile (an audit
  // update only - never used for lookup) and hand back their saved measurements.
  // Different name on the same email → BLOCK; that email is taken. Shared by both
  // the normal path and the insert-race fallback below.
  const respondForExistingEmail = async (row) => {
    if (sameName(row.name, name)) {
      await supabase.from("users").update({ device_id: deviceId }).eq("id", row.id);
      console.log(`[users] name+email match → auto-login user ${row.id}, relinked device "${deviceId}"`);
      return {
        status: 200,
        body: { ok: true, user: await userWithLastFitting(row), existed: true, matched: "email" },
      };
    }
    console.warn(`[users] email already registered to a different name → blocked`);
    return {
      status: 409,
      body: { ok: false, error: "email_taken", message: "This email address is already registered to another user." },
    };
  };

  try {
    const byEmail = await findUserByEmail(email);
    if (byEmail) {
      const { status, body } = await respondForExistingEmail(byEmail);
      return res.status(status).json(body);
    }

    const { data, error } = await supabase
      .from("users")
      .insert([{ device_id: deviceId, name, email }])
      .select()
      .single();

    if (error) {
      // Race: another request registered the SAME EMAIL between our check and this
      // insert (email now has a UNIQUE index - see supabase_setup_v6.sql). Re-run
      // the same email-match/block decision against the row that won the race.
      const raced = await findUserByEmail(email);
      if (raced) {
        const { status, body } = await respondForExistingEmail(raced);
        return res.status(status).json(body);
      }
      throw new Error(error.message);
    }

    console.log(`[users] created user ${data.id} (email-unique, device "${deviceId}")`);
    res.json({ ok: true, user: publicUser(data), existed: false });
  } catch (err) {
    console.error("[users] create failed:", err?.message);
    res.status(500).json({ ok: false, error: err?.message });
  }
}

/* GET /api/users/:deviceId - return the user for this device_id, or 404. */
async function getUserByDevice(req, res) {
  if (storageUnavailable(res)) return;
  res.set("Cache-Control", "no-store, no-cache, must-revalidate");
  const deviceId = String(req.params.deviceId || "").trim();
  if (!deviceId) return res.status(400).json({ error: "missing_device_id" });
  try {
    const user = await findUserByDeviceId(deviceId);
    if (!user) return res.status(404).json({ ok: false, error: "not_found" });
    res.json({ ok: true, user: await userWithLastFitting(user) });
  } catch (err) {
    console.error("[users] lookup failed:", err?.message);
    res.status(500).json({ ok: false, error: err?.message });
  }
}

/* PATCH /api/users/:deviceId - update this device's user row with a fresh
   height/weight. Same sane-range bounds as the client's isSaneProfile()/
   calculateSize() gate, so the server never persists a value the form itself
   would reject.

   AGE IS NO LONGER ACCEPTED OR WRITTEN. The client stopped collecting it (see the
   "AGE - REMOVED" note in fitting-room/app.js: the input was never revealed and
   nothing read the value for sizing), so a body carrying one is from a stale cached
   bundle and is ignored rather than persisted. The `age` COLUMN is deliberately left
   in place and untouched - dropping it is a destructive migration that belongs in a
   reviewed migration step, not in an app deploy - it is simply never read or written
   from here again. */
async function updateUserMeasurements(req, res) {
  if (storageUnavailable(res)) return;
  const deviceId = String(req.params.deviceId || "").trim();
  if (!deviceId) return res.status(400).json({ error: "missing_device_id" });

  const height = Number(req.body?.height);
  const weight = Number(req.body?.weight);

  const sane = Number.isFinite(height) && Number.isFinite(weight) &&
    height >= 110 && height <= 240 && weight >= 18 && weight <= 220;
  if (!sane) {
    return res.status(400).json({ ok: false, error: "invalid_measurements" });
  }

  try {
    const user = await findUserByDeviceId(deviceId);
    if (!user) return res.status(404).json({ ok: false, error: "not_found" });

    const update = { height, weight };
    // Optional: only a chosen gender is written, so clearing the switch never wipes a saved one.
    const gender = storedGender(req.body?.gender);
    if (gender) update.gender = gender;

    let { error } = await supabase
      .from("users")
      .update(update)
      .eq("id", user.id);
    if (error && "gender" in update && isMissingGenderColumn(error)) {
      delete update.gender;
      ({ error } = await supabase.from("users").update(update).eq("id", user.id));
    }
    if (error) throw new Error(error.message);

    console.log(`[users] measurements updated for user ${user.id} (device "${deviceId}")`);
    res.json({ ok: true });
  } catch (err) {
    console.error("[users] measurements update failed:", err?.message);
    res.status(500).json({ ok: false, error: err?.message });
  }
}

/* PATCH /api/users/relink - client-side monthly re-auth, Case 3: a NEW device
   submitted a name+email that POST /api/users found already registered to a
   different device (409/email_taken). By the time the client calls this, it
   has already verified a fresh OTP for that exact email (see
   fitting-room/app.js relinkExistingDevice), so re-pointing device_id at the
   existing account is safe - same trust bar as createUser's own
   sameName-match auto-relink above, just without requiring the name to match
   too, since OTP ownership of the email is the stronger proof here. */
async function relinkUserDevice(req, res) {
  if (storageUnavailable(res)) return;
  const email    = normalizeEmail(req.body?.email);
  const deviceId = String(req.body?.deviceId || "").trim().slice(0, 64);
  if (!email || !deviceId) {
    return res.status(400).json({ ok: false, error: "missing_fields", message: "email and deviceId are required." });
  }

  try {
    const user = await findUserByEmail(email);
    if (!user) return res.status(404).json({ ok: false, error: "not_found" });

    const { error } = await supabase.from("users").update({ device_id: deviceId }).eq("id", user.id);
    if (error) throw new Error(error.message);

    console.log(`[users] relinked device "${deviceId}" to user ${user.id} (${email})`);
    res.json(await userWithLastFitting(user));
  } catch (err) {
    console.error("[users] relink failed:", err?.message);
    res.status(500).json({ ok: false, error: err?.message });
  }
}

/* ── POST: save a session → appends to sessions.json ─────────────────────── */
async function saveSession(req, res) {
  if (storageUnavailable(res)) return;
  const b = req.body || {};
  const m = b.measurements || {};   // tolerate either nested {measurements} or flat fields
  const str = (v, max = 80) => (v == null ? "" : String(v).slice(0, max));
  const n   = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
  const pick = (a, c) => (a !== undefined && a !== null && a !== "" ? a : c);

  const entry = {
    session_id:    str(b.sessionId,    64) || crypto.randomUUID(),
    user_id:       b.userId || null,   // links the session to a remembered user (users.id)
    height:        n(pick(b.height,    m.height)),
    weight:        n(pick(b.weight,    m.weight)),
    age:           n(pick(b.age,       m.age)),
    chest:         n(pick(b.chest,     m.chest)),
    waist:         n(pick(b.waist,     m.waist)),
    legs:          n(pick(b.legs,      m.legs)),
    size:          str(b.size,         8),
    garment_id:    str(b.garmentId,    64),
    garment_name:  str(b.garmentName,  80),
    garment_type:  str(b.garmentType,  40),
    sleeve_type:   str(b.sleeveType,   40),
    pants_fit:     str(b.pantsFit,     40),
    gender:        storedGender(pick(b.gender, m.gender)),
  };

  try {
    // The store comes from the signed brand pass, never from the request body.
    const store = await brands.storeOf(req.headers["x-pear-brand"]);
    if (store) entry.store_name = store;
    await saveSessionLog(entry);
    console.log("[sessions] saved session → Supabase");
    res.json({ ok: true });
  } catch (err) {
    console.error("[sessions] persist failed:", err?.message);
    res.json({ ok: false, error: err?.message });
  }
}

/* Session-log ingest: open but rate limited. POST only - nothing here reads the table
   back or wipes it (see the SESSION LOG header above). /api/session-log is the older
   spelling of the same route, kept for clients that still use it. */
/* ── Size verdict - POST /api/size ──────────────────────────────────────────────
   The fit the fitting room used to compute in the browser (lib/sizing.js). The body is
   the shopper's measurements plus the product verdicts app.js resolves; it is sanitised
   field by field before it reaches the fit, and the answer is the verdict
   applySizeVerdict() paints. Pure computation - no storage, no third party - so it is
   cheap enough to answer every new measurement set the shopper types. */
app.post("/api/size", sizeLimiter, (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    /* Main's Phase 0 store-chart comparison comes back to the support view only - its
       band deltas describe our chart (lib/sizing.js: storeChartComparison). */
    res.json(computeSizeVerdict(sanitizeSizeEvidence(req.body), { diag: isDebugToken(req.body && req.body.dk) }));
  } catch (err) {
    console.error("[size] verdict failed:", err?.message || err);
    res.status(500).json({ error: "size_failed" });
  }
});

/* ── Wire prompt - POST /api/prompt ────────────────────────────────────────────
   The one string a dispatch sends to Decart (lib/prompts.js): the browser posts the
   garment's plain facts, the angle and the size delta, and gets the clamped prompt back.
   The engine - anchors, clauses, priorities, budget, the restore seam - never leaves this
   server; only the string Decart would see on the wire anyway does. */
app.post("/api/prompt", promptLimiter, (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    res.json({ prompt: promptTokenForRequest(sanitizePromptRequest(req.body)) });   // a token: the page never holds the words (lib/prompt-token.js)
  } catch (err) {
    console.error("[prompt] build failed:", err?.message || err);
    res.status(500).json({ error: "prompt_failed" });
  }
});

/* ── Height / weight from a photo - POST /api/body-estimate ─────────────────────
   Screen 1's "estimate from a photo" (lib/body-estimate.js). Request: { image: a data:
   URL (jpeg/png/webp), height?, weight?, chest?, waist?, legs?, gender? } - a typed value
   is sent as KNOWN. Response: { ok: true, height, weight, chest, waist, legs, derived,
   confidence } or { ok: false, reason }.
   Always 200 except an unusable image (400): the browser treats every `ok: false` as
   "fill nothing", so the form stays as the shopper left it (CLAUDE.md §2.5).
   The photo is never stored or logged - only the outcome is. */
app.post("/api/body-estimate", bodyEstimateLimiter, brands.guard("body_estimate"), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const request = sanitizeBodyEstimateRequest(req.body);
  if (!request.image) return res.status(400).json({ ok: false, reason: "bad_image" });
  const answer = await estimateBodyFromPhoto(request, GEMINI_API_KEY);
  console.log(`[body-estimate] ${answer.ok ? `ok (confidence ${answer.confidence})` : answer.reason}`);
  res.json(answer);
});

/* ── Photo try-on - POST /api/photo-tryon ───────────────────────────────────────
   The room's photo mode (lib/photo-tryon.js). Request: { person: a data: URL,
   garments: [{ image: data: URL, region: "upper_body"|"lower_body", name }] } (one, or two
   for a full look). Response: { ok: true, image: data: URL, ms } or { ok: false, reason }.
   Always 200 except an unusable request (400). The person photo is never stored or
   logged - only the outcome and the time are. */
app.post("/api/photo-tryon", photoTryOnLimiter, brands.guard("photo_tryon"), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const request = sanitizePhotoTryOnRequest(req.body);
  if (!request.person || !request.garments.length) {
    return res.status(400).json({ ok: false, reason: request.person ? "bad_garment" : "bad_person" });
  }
  const answer = await photoTryOn(request, GEMINI_API_KEY);
  console.log(`[photo-tryon] ${answer.ok ? `ok in ${answer.ms}ms (${request.garments.length} garment(s))` : answer.reason}`);
  res.json(answer);
});

app.post("/api/sessions",    sessionLimiter, saveSession);
app.post("/api/session-log", sessionLimiter, saveSession);

/* ── ROOM EVENTS (2026-11-25) - POST /api/room-event ───────────────────────────────
   Shopper actions inside the room that the admin counts: "size_pick" (the shopper
   switched size in the room's selector - from, to, the recommendation) and "cart_add"
   (the room's add-to-cart button), "cart_open" (the room's cart icon). One row per action in Supabase `room_events`
   (pear-admin: supabase_setup_v9.sql), read back only by pear-admin. Ingest-only here,
   like /api/sessions: no route reads the table back. Numbers and size labels only - no
   name, no email. A table that does not exist yet (migration not run) answers ok:false
   and the room ignores it - the shopper never waits on this. */
const ROOM_EVENT_TYPES = new Set(["size_pick", "cart_add", "cart_open"]);
/* Small flat extras only (e.g. a cart add's variantId/sku): at most 8 keys, string/
   number/boolean values, strings cut at 80 - the body is shopper-controlled. */
function roomEventData(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const out = {};
  for (const [k, v] of Object.entries(d).slice(0, 8)) {
    const key = String(k).slice(0, 32);
    if (typeof v === "string") out[key] = v.slice(0, 80);
    else if (typeof v === "number" && Number.isFinite(v)) out[key] = v;
    else if (typeof v === "boolean") out[key] = v;
  }
  return Object.keys(out).length ? out : null;
}
function roomEventRow(b) {
  const str = (v, max) => (v == null ? "" : String(v).trim().slice(0, max));
  const type = str(b && b.type, 24);
  if (!ROOM_EVENT_TYPES.has(type)) return null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const host = str(b.storeHost, 120).toLowerCase();
  return {
    event_type:   type,
    session_id:   str(b.sessionId, 64) || null,
    user_id:      uuid.test(str(b.userId, 40)) ? str(b.userId, 40) : null,
    store_host:   /^[a-z0-9.-]+$/.test(host) ? host : null,
    garment_id:   str(b.garmentId, 64) || null,
    garment_name: str(b.garmentName, 80) || null,
    size:         str(b.size, 12) || null,
    from_size:    str(b.fromSize, 12) || null,
    rec_size:     str(b.recSize, 12) || null,
    data:         roomEventData(b.data),
  };
}
async function saveRoomEvent(req, res) {
  if (storageUnavailable(res)) return;
  const row = roomEventRow(req.body || {});
  if (!row) return res.status(400).json({ ok: false, error: "bad_event" });
  try {
    const { error } = await supabase.from("room_events").insert([row]);
    if (error) throw new Error(error.message);
    res.json({ ok: true });
  } catch (err) {
    console.error("[room-event] persist failed:", err?.message);
    res.json({ ok: false, error: "not_saved" });
  }
}
const roomEventLimiter = rateLimit({ windowMs: 60_000, max: 120 });  // size switches + cart adds
app.post("/api/room-event", roomEventLimiter, saveRoomEvent);

/* User identity routes (returning-visitor recognition). POST is rate limited; the
   public GET returns non-PII fields only. */
app.post("/api/users",            userLimiter, createUser);
// NOTE: /api/users/relink must be registered BEFORE the /:deviceId param
// route below - otherwise Express would match "relink" as a deviceId value
// and this handler would never be reached.
app.patch("/api/users/relink",    userLimiter, relinkUserDevice);
app.get("/api/users/:deviceId",   getUserByDevice);
app.patch("/api/users/:deviceId", userLimiter, updateUserMeasurements);

/* ── In-memory image cache - avoids re-fetching the same CDN image within a warm
   Lambda container. Keyed by full URL; evicts oldest entry when the cap is hit.
   Vercel's CDN also caches the HTTP response (via Cache-Control), so Decart's
   server often hits the edge cache on repeat fetches - this cache additionally
   cuts Lambda execution time for the first in-process hit. */
const imgCache = new Map();
const IMG_CACHE_MAX = 50;

/* Entry count alone was not a safe cap. Stripping a Cloudinary path transform (see
   stripCdnTransformPath) makes the proxy fetch the MASTER asset, and a master is
   routinely ~1MB where the w_1880 rendition was 86KB - so 50 entries went from a few
   MB to ~50MB of Buffers pinned for the life of a warm Lambda container. Cap the bytes
   too, and evict oldest-first until both caps hold. */
const IMG_CACHE_MAX_BYTES = 24 * 1024 * 1024;
let imgCacheBytes = 0;

/* Single entry point for cache writes so the byte counter can never drift out of sync
   with the Map. A body larger than the whole budget is served but never cached. */
function imgCacheSet(key, entry) {
  if (imgCache.has(key)) imgCacheBytes -= imgCache.get(key).buffer.length;
  if (entry.buffer.length > IMG_CACHE_MAX_BYTES) { imgCache.delete(key); return; }
  imgCache.set(key, entry);
  imgCacheBytes += entry.buffer.length;
  while (imgCache.size > IMG_CACHE_MAX || imgCacheBytes > IMG_CACHE_MAX_BYTES) {
    const oldest = imgCache.keys().next();
    if (oldest.done) break;
    imgCacheBytes -= imgCache.get(oldest.value).buffer.length;
    imgCache.delete(oldest.value);
  }
}

/* How long the proxy waits on a CDN before giving up (see its use in /api/img-proxy).
   12s is well inside the platform's function budget and far longer than any healthy
   image fetch - assets.adidas.com answers in well under a second. Overridable only so
   cdn-url-integrity.test.mjs can prove the deadline fires without a 12s suite. */
const PROXY_TIMEOUT_MS = Number(process.env.PEAR_PROXY_TIMEOUT_MS) || 12000;

/* ── Image-proxy SSRF guard ────────────────────────────────────────────────────
   The proxy fetches an arbitrary caller-supplied URL server-side. We block
   private/internal network ranges (where SSRF is dangerous), but allow any
   public http(s) host - including plain HTTP - so widget garments from any
   store load without manual allowlist additions.
   Blocked ranges:
     • loopback:      127.0.0.0/8
     • private A:     10.0.0.0/8
     • private B:     172.16.0.0/12
     • private C:     192.168.0.0/16
     • link-local:    169.254.0.0/16  (AWS/GCP metadata endpoint)
     • IPv6 loopback: ::1
     • plain hostname: localhost, *.local, *.internal                          */
function isPrivateHost(hostname) {
  const h = (hostname || "").toLowerCase();
  if (!h) return true;

  // IPv6 loopback / link-local
  if (h === "::1" || h.startsWith("fe80:") || h.startsWith("[::1]") || h.startsWith("[fe80:")) return true;

  // Named internal hosts
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;

  // IPv4 literal check
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    if (a === 127)                        return true;  // loopback
    if (a === 10)                         return true;  // private A
    if (a === 172 && b >= 16 && b <= 31)  return true;  // private B
    if (a === 192 && b === 168)           return true;  // private C
    if (a === 169 && b === 254)           return true;  // link-local / metadata
    return true; // all other bare IP literals - block by default
  }

  return false;
}

/* BUG FIX: this used to hard-require HTTPS, silently 403-ing every plain-HTTP
   product image (some storefronts, e.g. older Israeli retail sites, still serve
   CDN images over http://) even though the request-validation above it already
   advertises "http(s)" and accepts both. SSRF protection is about the
   DESTINATION host (isPrivateHost, unchanged below), not the transport, so
   allowing http: here doesn't weaken it - it just stops rejecting legitimate
   public images that happen not to be TLS. */
function isProxyHostAllowed(hostname, protocol) {
  if (protocol !== "https:" && protocol !== "http:") return false;
  return !isPrivateHost(hostname);
}

/* ── Image proxy - fetches garment images server-side to sidestep CORS restrictions
   on CDN hosts (cdn.suitsupply.com, img.magnific.com, etc.) that block browser
   cross-origin fetch.  The Decart SDK calls fetch(imageUrl) internally when you
   pass a URL string to rtClient.set(), which fails for those CDNs.  By proxying
   through this endpoint the browser always makes a same-origin request, and the
   server (no CORS restriction) retrieves the image and pipes it back as a Blob.
   The client then passes the Blob directly to rtClient.set() - no CDN fetch needed.
   ─────────────────────────────────────────────────────────────────────────────── */
app.get("/api/img-proxy", proxyLimiter, async (req, res) => {
  const raw = req.query.url;
  console.log(`[img-proxy] request for url=${raw ? String(raw).slice(0, 200) : "(missing)"}`);
  if (!raw) return res.status(400).json({ error: "missing_url", message: "?url= is required" });

  let parsed;
  try {
    parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad protocol");
  } catch {
    console.warn(`[img-proxy] invalid url: "${raw}"`);
    return res.status(400).json({ error: "invalid_url", message: "url must be an absolute http(s) URL" });
  }

  // SSRF guard - block private/internal hosts; http(s) both allowed (see isProxyHostAllowed).
  if (!isProxyHostAllowed(parsed.hostname, parsed.protocol)) {
    console.warn(`[img-proxy] blocked disallowed host: "${parsed.hostname}" (protocol: ${parsed.protocol})`);
    return res.status(403).json({ error: "host_not_allowed", message: "This image host is not permitted." });
  }

  const cacheKey = parsed.href;
  if (imgCache.has(cacheKey)) {
    const { buffer, contentType } = imgCache.get(cacheKey);
    return res
      .set("Content-Type", contentType)
      .set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400")
      .set("Access-Control-Allow-Origin", "*")
      .set("X-Cache", "HIT")
      .send(buffer);
  }

  try {
    /* Browser-like request headers. A bare "PEAR-VTON-Proxy/1.0" UA with no Accept
       is a common 403 trigger on storefront CDNs (Shopify-backed shops such as
       fox.co.il, Akamai/Cloudflare-fronted retail CDNs) that bot-filter unknown
       agents - which surfaced here as "the back image never loads" even though the
       URL is perfectly valid in a browser tab. Sending a normal Accept + a real UA
       + an origin-matched Referer makes the proxy look like the page's own <img>
       fetch. redirect:"follow" is Node's default but pinned explicitly so a CDN's
       301 to a signed/regional URL can never be mistaken for a failure. */
    const upstream = await fetch(parsed.href, {
      redirect: "follow",
      /* Hard deadline. There was NO timeout here: a CDN that accepted the connection
         and then stalled held this request open until the platform killed the whole
         function, which the shopper saw as the room hanging and then failing with no
         reason given. AbortSignal.timeout() needs no timer to clear, so it cannot leak
         one on any return path. */
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                      "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36 PEAR-VTON-Proxy/1.0",
        /* JPEG/PNG only, deliberately - NOT the usual browser Accept. Shopify (and
           most retail CDNs) content-negotiate on this header, so advertising
           webp/avif makes them transcode and return webp/avif bytes. Those decode
           fine in a browser, but in AI Auto mode the raw Blob is handed straight to
           Decart's realtime set(), and its image pipeline is not documented to accept
           them. Verified empirically against cdn.shopify.com, universalcolours.com,
           burst.shopifycdn.com and image.hm.com: with this Accept all four return
           image/jpeg, while a webp-advertising Accept flips three of them to webp. */
        "Accept": "image/jpeg,image/png,*/*;q=0.5",
        "Accept-Language": "en-US,en;q=0.9,he;q=0.8",
        "Referer": parsed.origin + "/",
      },
    });
    if (!upstream.ok) {
      /* THE BUG THIS CLOSES: every upstream status was reported as 502, so a URL that
         simply DOES NOT EXIST upstream (HTTP 404) surfaced in DevTools as
         "502 Bad Gateway on /api/img-proxy" - which reads as "our proxy is broken" and
         sent the whole investigation at the proxy and at CDN bot-protection, when the
         actual fault was a mangled URL built upstream of it (see largestFromSrcset in
         pear-widget.js). It also made the client burn all three fetchWithFallback
         rounds re-requesting a URL that can never resolve.

         So: pass a definitive client-error status straight through - it is a verdict
         about the ASSET, not a gateway failure, and it is retry-pointless. Keep 502 for
         upstream 5xx and anything else, which genuinely is a gateway-side problem and
         IS worth another round. 429 stays retryable as 503. */
      const passthrough = new Set([400, 401, 403, 404, 410, 451]);
      const status = passthrough.has(upstream.status) ? upstream.status
                   : upstream.status === 429          ? 503
                   : 502;
      console.warn(`[img-proxy] upstream HTTP ${upstream.status} for ${parsed.href} - replying ${status}`);
      return res.status(status).json({
        error: passthrough.has(upstream.status) ? "upstream_not_available" : "upstream_error",
        upstreamStatus: upstream.status,
        message: `Upstream returned HTTP ${upstream.status} for ${parsed.href}`,
      });
    }
    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    const buffer = Buffer.from(await upstream.arrayBuffer());

    /* Content-type gate. Without this, a CDN that answers a hotlink block or a
       soft-404 with an HTML body + HTTP 200 gets cached and returned here as if it
       were an image; the browser then fails deep inside createImageBitmap() with an
       opaque decode error, and the back view silently degrades to front-only. Reject
       it at the proxy instead, where the reason is visible in the logs.

       DENY-list, not an allow-list, deliberately: plenty of storefront CDNs serve
       perfectly valid JPEG/WebP bytes as application/octet-stream (or omit the header
       and get our "image/jpeg" default), so requiring `image/*` would reject real
       garment photos and re-create the very bug this is meant to catch. Only bodies
       that are provably NOT an image are refused. */
    if (/^(text\/|application\/(json|xml|xhtml))/i.test(contentType)) {
      console.warn(
        `[img-proxy] non-image content-type "${contentType}" (${buffer.length} bytes) for ${parsed.href} ` +
        `- likely a hotlink block or soft-404 page`
      );
      return res.status(502).json({
        error: "not_an_image",
        message: `Upstream returned "${contentType}", not an image, for ${parsed.href}`,
      });
    }
    if (!buffer.length) {
      console.warn(`[img-proxy] empty body for ${parsed.href}`);
      return res.status(502).json({ error: "empty_body", message: `Upstream returned 0 bytes for ${parsed.href}` });
    }
    console.log(`[img-proxy] ✓ ${contentType} · ${buffer.length.toLocaleString()} bytes · ${parsed.href}`);

    // Populate in-process cache (oldest-first eviction at BOTH the entry and byte cap).
    imgCacheSet(cacheKey, { buffer, contentType });

    res
      .set("Content-Type", contentType)
      .set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400")
      .set("Access-Control-Allow-Origin", "*")
      .send(buffer);
  } catch (err) {
    /* A timeout is OUR deadline expiring, not a malformed upstream reply - 504 says so,
       and it is the one failure here that is always worth retrying. */
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      console.warn(`[img-proxy] timeout after ${PROXY_TIMEOUT_MS}ms for ${parsed.href}`);
      return res.status(504).json({
        error: "upstream_timeout",
        message: `Upstream did not respond within ${PROXY_TIMEOUT_MS}ms for ${parsed.href}`,
      });
    }
    console.error("[img-proxy] fetch failed:", err?.message || err);
    res.status(502).json({ error: "proxy_fetch_failed", message: err?.message || String(err) });
  }
});

/* ── Garment front/back classification (Gemini + Supabase cache) ────────────────
   Classifies a garment product photo as depicting the front or back of the item.
   Backed by the garment_cache table (see supabase_setup_v5.sql) so the same CDN
   image is never re-classified - shared with scanner/scan-store.js, which writes
   to the same table during a bulk store crawl.
   Requires GEMINI_API_KEY (https://aistudio.google.com/apikey) in .env.        */
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_CLASSIFY_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${GEMINI_API_KEY}`;

async function fetchImageAsBase64(imageUrl) {
  const resp = await fetch(imageUrl);
  if (!resp.ok) throw new Error(`image fetch failed: HTTP ${resp.status}`);
  const contentType = resp.headers.get("content-type") || "image/jpeg";
  const buffer = Buffer.from(await resp.arrayBuffer());
  return { base64: buffer.toString("base64"), mimeType: contentType };
}

/* ── Short-lived memoization for fetchImageAsBase64() ─────────────────────────────
   SAFE SPEED WIN #1 (part of "make loading as fast as possible without damaging the
   system"). NOT a durable cache - garment_cache/Storage already own that at the
   RESULT level. This exists purely to stop the SAME image's bytes being fetched
   twice from the CDN back-to-back within one classify-images request: for a
   single-photo product, classifyFrontBackDetailed() fetches the front photo to
   classify it, and moments later synthesizeBackView() fetches THE SAME photo again
   to generate its rear view - identical bytes, same URL, re-downloaded for no
   reason. Every millisecond shaved off the fetch is a millisecond off the total
   wait, and unlike the Gemini generation call itself, this part is pure I/O with
   zero risk to output quality - nothing about what gets generated changes, only
   how many times the input bytes cross the network first.
   Short 60s TTL is deliberate: long enough to cover one request's lifetime (classify
   → resolve → synthesize typically completes well under a minute), short enough that
   this can never masquerade as a durable cache or serve meaningfully stale bytes to
   an unrelated later visit. */
const _imageBytesCache = new Map();   // canonical url → { value: Promise<{base64,mimeType}>, at: number }
const IMAGE_BYTES_TTL_MS = 60_000;
const IMAGE_BYTES_CACHE_MAX = 200;

function fetchImageAsBase64Cached(imageUrl) {
  const key = canonicalImageUrl(imageUrl) || imageUrl;
  const hit = _imageBytesCache.get(key);
  if (hit && Date.now() - hit.at < IMAGE_BYTES_TTL_MS) return hit.value;
  const value = fetchImageAsBase64(imageUrl);
  value.catch(() => _imageBytesCache.delete(key));   // never cache a failed fetch
  _imageBytesCache.set(key, { value, at: Date.now() });
  if (_imageBytesCache.size > IMAGE_BYTES_CACHE_MAX) {
    _imageBytesCache.delete(_imageBytesCache.keys().next().value);   // oldest-first eviction
  }
  return value;
}

/* ── Strict front/back system prompt ────────────────────────────────────────────
   REWRITTEN. The previous prompt had two defects that both surface downstream as
   "the back view doesn't render":

   1. It collapsed EVERY ambiguous case into "front" ("If this is a detail shot,
      side view, or lifestyle image … answer 'front' as default"). A genuine rear
      photo shot at a slight angle, cropped to the shoulders, or worn by a model in
      a lifestyle setting therefore came back "front" - so the product looked
      single-view, canCombineViews() stayed false, and turning around never swapped
      in a rear reference. Ambiguity is now reported as `uncertain` with a
      confidence score; only the CALLER decides how to treat it, and that decision
      is visible in the logs and in garment_cache.source instead of being silently
      baked into the model's answer.
   2. It leaned on cues that are ambiguous by construction. A collar, a neckline and
      a zipper all exist on both sides of most garments, so "collar visible" is not
      evidence of anything. The rules below are restricted to cues that appear on
      exactly ONE side.

   Output is strict JSON via responseMimeType, so a chatty model can't break parsing
   (the old `answer.includes("back")` also matched "this is not the back", silently
   inverting the verdict). */
/* ── CLASSIFIER_PROMPT_VERSION - the reason classifier fixes kept "not working" ──────
   /api/classify-images is CACHE-FIRST: a photo is classified once, the verdict is written
   to garment_cache, and every later visit reads the row instead of asking Gemini. That is
   the right trade for cost and latency, but it has a consequence nobody had written down:
   A CHANGE TO THIS PROMPT NEVER REACHES ANY PHOTO THAT WAS ALREADY CLASSIFIED. The old
   verdict is served forever.

   That is exactly how the brown-PEAK-tee report survived several rounds of fixes. The
   classifier was told "front graphic or lettering read the right way round" is a
   decisive FRONT cue - which a flat-lay photo of a garment's BACK satisfies, since the
   camera faces the rear panel squarely. The rear photo was labelled front, no back was
   resolved, the server synthesized a plain one, and the shopper got uniform brown fabric.
   Correcting the cue fixed nothing for that product, because its wrong verdict was
   already cached.

   So every cached verdict now records the prompt version that produced it, and a row from
   an older version is treated as a cache MISS and re-classified. BUMP THIS WHENEVER
   FRONT_BACK_SYSTEM_PROMPT CHANGES IN A WAY THAT COULD CHANGE A VERDICT - that is the only
   thing that makes a classifier fix apply to the existing catalog rather than only to
   photos nobody has seen yet.

   Re-classification is lazy (on the next visit to that product), so a bump spreads its
   Gemini calls across real traffic instead of arriving as one burst, and each call is
   already rate-spaced under the 60 RPM limit.
     1 - original front/back + kids/adult
     2 - text_ocr, is_true_back_view, primary_color_hex, has_graphic
     3 - lettering orientation and print prominence removed as front/back cues;
         neckline depth made decisive for flat-lays
     4 - (2026-10-31) no prompt change: the answer is read from EVERY part of the reply
         (geminiReplyText). v3 rows written since the v12 migration include answers that
         were cut at the first part and saved as "uncertain" with no colour/text - the bump
         re-asks them once. */
const CLASSIFIER_PROMPT_VERSION = 4;

const FRONT_BACK_SYSTEM_PROMPT = `You are a garment-orientation classifier for a virtual try-on pipeline. You decide which SIDE of a garment a product photograph shows.

Judge the GARMENT, not the photo's role in the gallery. Never reason about whether an image "looks like the main product shot" - primary/secondary ordering is a merchandising choice and carries no information about orientation.

If a person is wearing the garment, their body orientation is the strongest signal available:
- Face, eyes or front torso visible toward the camera -> the garment's FRONT.
- Back of the head, nape of the neck, or shoulder blades toward the camera -> the garment's BACK.

DECISIVE FRONT cues (each appears only on the front):
- Buttons, button placket, full-length zipper closure, snaps, tie closure
- Chest pocket, or a breast logo placed high on one side of the chest
- V-neck, scoop or crew neckline seen as an open curve that DIPS LOW (the neck opening faces you)
- Front fly, coin pocket, belt loops seen with the fly
- Bra cups, front cutouts, wrap-front overlap

DECISIVE BACK cues (each appears only on the back):
- Centre-back seam running vertically down the panel
- Back yoke (a horizontal seam across the upper back)
- Rear neckline as a SHALLOW, nearly straight curve sitting HIGH, close to the shoulder line
- Sewn-in neck label / size tag visible on the inside of the rear collar
- Player name/number, or lettering running down the spine
- Rear pockets on trousers, back darts, a back vent on a jacket or coat
- Back zipper on a dress (short, upper-centre) or a rear keyhole/cutout

NOT CUES - never decide front/back from any of these, however prominent:
- PRINT SIZE, PROMINENCE OR PLACEMENT. The largest graphic on a garment is very often on
  the BACK. A big central photo print, a wide logo or a block of lettering does not make
  a panel the front; a small logo does not make it the back.
- LETTERING READ THE RIGHT WAY ROUND. On a flat-lay, a packshot or a hanger shot the
  camera faces the panel squarely, so a BACK print's lettering reads correctly too. Text
  orientation only carries information when a person is wearing the garment.
- Which photo "looks like the hero shot". Merchants frequently lead with the back when
  the back carries the artwork.

TRICKY CASES - follow these exactly:
- Neck label visible = BACK. A sewn label sits at the rear collar; this cue outranks a partially visible neckline.
- FLAT-LAY / PACKSHOT OF A T-SHIRT OR SWEATSHIRT: the NECKLINE is the decisive cue. Compare
  how far the neck opening dips below the shoulder seams. The FRONT neckline dips
  noticeably lower and rounder; the BACK neckline sits higher and flatter, close to the
  shoulder line. Decide from that, and from a neck label if one is visible - NOT from the
  print. If the neckline genuinely cannot be judged, answer "uncertain" rather than
  letting the artwork decide.
- Side or 3/4 profile: decide by which cues you can actually SEE. If decisive cues from one side are visible, answer that side. If neither is legible, answer "uncertain".
- Flat-lay / packshot with no model: use the seam and closure cues above.
- Close-up detail / fabric macro / accessory-only shot with no orientation cue: answer "uncertain".
- Folded garment, hanger shot from the side, or a photo where the garment is mostly occluded: answer "uncertain".
- Do NOT guess. "uncertain" is a correct, useful answer; a wrong "front" makes a real rear photo unusable, and a wrong "back" makes the try-on render the wrong side.

Report confidence honestly:
- 0.9-1.0  one or more decisive cues, clearly legible
- 0.7-0.89 one decisive cue, partially occluded or low resolution
- below 0.7 inference from weak cues only -> you must answer "uncertain"

SEPARATELY, also classify whether this is a KIDS' garment or an ADULT garment -
this is about the PRODUCT, not the photo's orientation, so judge it independently
of your front/back answer above.

DECISIVE KIDS cues:
- A child or infant is wearing the garment (judge by body/face proportions and
  height relative to any visible surroundings, not by clothing style alone -
  petite adult sizing exists and is NOT kids' clothing)
- A visible size label/tag using child sizing (e.g. "2T", "4Y", "Age 8", "110cm",
  "XS Kids", a EU/IL kids numeric size like 8-18 on a size chart)
- Snap-crotch or grow-with-me adjustable waistband construction (bodysuits,
  rompers) - these do not exist in adult sizing
- Character licensing, cartoon prints, or a garment scaled small enough that
  ordinary adult proportions (shoulder width, torso length, sleeve/inseam ratio)
  are visibly impossible

DECISIVE ADULT cues:
- An adult is wearing the garment (adult body/face proportions)
- A visible size label using adult sizing (S/M/L/XL/XXL, numeric waist/chest in
  cm or inches typical of adult garments, EU 36-52 etc.)
- Tailoring, cut, or proportions only found in adult clothing (structured
  blazers, adult-length trousers with a standard rise, underwire, adult-scale
  formalwear)

TRICKY CASES - follow these exactly:
- Flat-lay / packshot with NO model and NO visible size label: judge PURELY by
  the garment's own scale and cut cues above. If the garment could plausibly be
  either a petite adult's item or an older child's/teen's item with no other
  cue to separate them, answer "uncertain" - do not guess from styling alone.
- A youth/teen-cut garment that could span either chart (a typical concern
  around EU kids size 16-18 / adult XS-S): answer "uncertain" rather than
  picking one, unless a size label or a visibly child-proportioned wearer
  settles it.
- Do NOT infer age group from color, print style, or price positioning alone
  ("cute" prints and pastel colors exist in adult fashion too).

Report age_group confidence honestly using the SAME bands as view confidence
above; below 0.7 you must answer "uncertain".

SEPARATELY AGAIN, transcribe the garment's own lettering and report its colour.
These two are NOT part of the front/back decision - they exist so the caller can
catch a gallery that ships the same side twice, and so a generated rear view can
match the real fabric colour.

text_ocr - every word PRINTED, EMBROIDERED or WOVEN ON THE GARMENT ITSELF, in the
order it reads, separated by single spaces. This is the garment's graphic, not the
photograph's furniture:
- INCLUDE chest/back prints, slogans, team names, numbers, brand wordmarks knitted
  or printed into the fabric, and lettering on a visible woven label.
- EXCLUDE watermarks, price stickers, studio backdrops, retouching marks, and any
  text belonging to the room or props rather than to the garment.
- If the garment carries no legible lettering at all, answer "" (empty string).
- Transcribe what you can SEE. Never complete a partially occluded word from what
  you assume the brand is - a guessed word makes two different photos compare equal.

is_true_back_view - true ONLY when this photograph shows the garment's REAR and you
would stake the "back" verdict on it. It is a stricter, independent second opinion on
your own view field, not a restatement of it:
- view "front" or "uncertain" -> is_true_back_view MUST be false.
- view "back" from a DECISIVE back cue above, clearly legible -> true.
- view "back" inferred from a turned-away model with the garment itself mostly
  occluded, or from a single weak cue -> false. Say false whenever a downstream
  system treating this image as the definitive rear reference would be a mistake.

has_graphic - true when this side of the garment carries ANY applied decoration at all:
a print, a photograph, a logo, an embroidered motif, an appliqué, a large woven-in
pattern block, lettering, a team badge, a number. This is a SEPARATE question from
text_ocr and is the one that matters for a side with no words on it:
- A large photographic print with no legible lettering -> has_graphic TRUE, text_ocr "".
  These two answers routinely disagree and that is correct; do not make one follow the
  other.
- Plain dyed fabric, with only construction details (seams, a yoke, darts, a collar
  band, a hem, buttons, a zip) -> has_graphic FALSE. Construction is not decoration.
- An all-over repeating textile pattern woven or dyed into the cloth (stripes, checks,
  floral, camouflage) -> has_graphic TRUE. It is not plain fabric.
- A small woven care/brand label sewn at the collar -> has_graphic FALSE. A label is not
  a garment graphic.
- Cannot see this side clearly enough to tell -> answer FALSE only if you can positively
  see unbroken fabric; if it is occluded, folded or too low-resolution to judge, say true.
  A garment wrongly called plain gets its artwork erased downstream, which is far worse
  than a plain garment wrongly called decorated.

primary_color_hex - the dominant colour of the garment's MAIN FABRIC as "#rrggbb":
the body panel, not a print, trim, collar band or the background. On a multicolour
or patterned garment give the colour covering the most area. If the garment is not
legible enough to sample, answer "".

Respond ONLY with JSON matching this schema:
{"view":"front"|"back"|"uncertain","confidence":0.0-1.0,"age_group":"kids"|"adult"|"uncertain","age_group_confidence":0.0-1.0,"primary_color_hex":"#rrggbb","has_graphic":true|false,"is_true_back_view":true|false,"text_ocr":"<garment lettering, verbatim, or empty>","cue":"<the single cue that decided it, max 12 words>"}`;

/* ── THE WHOLE REPLY (2026-10-31) ─────────────────────────────────────────────────────────
   The model can split one JSON answer over several `parts`, and can loop inside a free-text field until its token cap.
   Reading parts[0] alone cut CHICAGO 3108650200's front verdict at `"cue":"drawstring waistband and front-fa` - logged as
   "unparseable", saved as an uncertain FRONT with no colour, no lettering, at the current prompt version, so it was never
   asked again and the room's colour lock abstained on that product for good. The reader (every non-thought part joined,
   the outermost {...}, the completed fields of a cut reply) lives in lib/model-reply.js since 2026-11-01 - one reader for
   every model call; the classifier asks it to salvage only a reply whose `view` completed. */

/* Classify one image. Returns the full record - the caller decides what an
   `uncertain` verdict means (see resolveGarmentViews), rather than the prompt
   quietly rounding it to "front" the way the old version did.
   @returns {Promise<{view:"front"|"back"|"uncertain", confidence:number, cue:string}>} */
async function classifyFrontBackDetailed(imageUrl) {
  const secureUrl = imageUrl.replace(/^http:\/\//, 'https://');
  const { base64, mimeType } = await fetchImageAsBase64Cached(secureUrl);
  const resp = await fetch(GEMINI_CLASSIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: FRONT_BACK_SYSTEM_PROMPT }] },
      contents: [{
        parts: [
          { text: "Classify which side of the garment this photograph shows." },
          { inline_data: { mime_type: mimeType, data: base64 } },
        ],
      }],
      generationConfig: {
        // Deterministic: the same product photo must not classify differently between
        // the scanner's crawl and the widget's live call, or the cache and the live
        // session disagree about which image is the back.
        temperature: 0,
        /* A BOUNDED ANSWER (2026-10-31): a whole verdict is ~120 tokens (4096 leaves room for a thinking model's own). CHICAGO 3108650200's front sent the model into a
           loop inside `cue` ("...front-fa" then "23 23 23 ..." for 65,656 chars, ~2 minutes, finish MAX_TOKENS) - every
           visit to that product waited on it. The cap ends a loop in seconds; the order below (and the prompt's template)
           puts `cue` LAST, so the verdict, the colour and the lettering are out before any loop, and
           salvageGeminiFields() keeps every field that completed. */
        maxOutputTokens: MODEL_REPLY_MAX_TOKENS,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            view:                 { type: "STRING", enum: ["front", "back", "uncertain"] },
            confidence:           { type: "NUMBER" },
            age_group:            { type: "STRING", enum: ["kids", "adult", "uncertain"] },
            age_group_confidence: { type: "NUMBER" },
            primary_color_hex:    { type: "STRING" },
            has_graphic:          { type: "BOOLEAN" },
            is_true_back_view:    { type: "BOOLEAN" },
            text_ocr:             { type: "STRING" },
            cue:                  { type: "STRING" },
          },
          propertyOrdering: ["view", "confidence", "age_group", "age_group_confidence", "primary_color_hex",
            "has_graphic", "is_true_back_view", "text_ocr", "cue"],
          /* The three new fields are NOT `required`. A model that omits one must still
             produce a usable front/back verdict: every consumer below treats a missing
             value as "no evidence" and falls through to the behaviour that shipped
             before they existed (see validateBackCandidate - absent OCR abstains). */
          required: ["view", "confidence", "age_group", "age_group_confidence"],
        },
      },
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    // 429 is the rate-limit case the diagnostics single out - name it explicitly so a
    // throttled crawl is distinguishable from a genuine classification failure in logs.
    const err = new Error(`Gemini ${resp.status}: ${text.slice(0, 200)}`);
    err.status = resp.status;
    err.rateLimited = resp.status === 429;
    throw err;
  }
  const data = await resp.json();
  const text = geminiReplyText(data);
  const parsed = parseGeminiJson(text, { required: ["view"] });
  if (!parsed || typeof parsed !== "object") {
    // responseMimeType should make this unreachable; treat a malformed body as
    // uncertain rather than string-matching it (the old .includes("back") test read
    // "not the back" as a back). `unparseable` keeps the row un-versioned, so the next
    // visit asks again instead of serving this non-answer forever (THE WHOLE REPLY).
    const { finish, parts: nParts } = geminiReplyShape(data);
    console.warn(`[classify] unparseable Gemini body for ${secureUrl} (finish=${finish}, parts=${nParts}, ${text.length} chars): ` +
      `${text.slice(0, 120)} ... ${text.slice(-60)}`);
    return {
      view: "uncertain", confidence: 0, cue: "unparseable response",
      age_group: "uncertain", age_group_confidence: 0,
      text_ocr: null, is_true_back_view: false, primary_color_hex: null,
      unparseable: true,
    };
  }
  const view = ["front", "back", "uncertain"].includes(parsed?.view) ? parsed.view : "uncertain";
  const confidence = Number.isFinite(parsed?.confidence) ? Math.max(0, Math.min(1, parsed.confidence)) : 0;
  const ageGroup = ["kids", "adult", "uncertain"].includes(parsed?.age_group) ? parsed.age_group : "uncertain";
  const ageGroupConfidence = Number.isFinite(parsed?.age_group_confidence)
    ? Math.max(0, Math.min(1, parsed.age_group_confidence)) : 0;
  return {
    view, confidence, cue: typeof parsed?.cue === "string" ? parsed.cue.slice(0, 120) : "",
    age_group: ageGroup, age_group_confidence: ageGroupConfidence,
    /* NULL, NOT "", WHEN THE FIELD IS ABSENT - the distinction is the whole safety
       property of the duplicate check below. "" is a VERDICT ("I looked; this garment
       carries no lettering"); null is "the model did not answer". Two garments that
       both legitimately have no print would compare EQUAL on "" and invalidate a
       perfectly good back panel, so validateBackCandidate() only ever compares two
       NON-EMPTY transcriptions. Collapsing null to "" here would silently turn every
       plain garment into a duplicate. */
    text_ocr: typeof parsed?.text_ocr === "string" ? parsed.text_ocr.slice(0, 300) : null,
    /* Never inferred from `view`. A model that omits the field has not confirmed a
       rear view, so the default is false and the DOM/classifier claim stands or falls
       on the evidence it already had (§2.1: positive evidence only, and this is not a
       new way to CLAIM a back - only a way to reject one). */
    is_true_back_view: parsed?.is_true_back_view === true,
    /* ── ABSENT MEANS "DECORATED", NOT "PLAIN" - the asymmetry is the whole point ──────
       Every other optional field here abstains to null. This one abstains to TRUE, and
       deliberately, because its two errors are not symmetric:
         wrongly "plain"     -> the room selects PLAIN_BACK_ANCHOR, which instructs Decart
                                that the rear is smooth unbroken fabric, and the garment's
                                artwork is ERASED from the render.
         wrongly "decorated" -> the room keeps the existing wording, which is exactly
                                today's behaviour for every garment.
       Only an explicit `false` from the model is licence to call a side plain. An older
       server build, a malformed body or a rate-limited fallback all land on true and
       change nothing. */
    has_graphic: parsed?.has_graphic !== false,
    primary_color_hex: normalizeHexColor(parsed?.primary_color_hex),
  };
}

/* "#RRGGBB" or null. Accepts the 3-digit shorthand and a missing "#", because those are
   what the model actually returns when it drifts from the schema; anything else is not
   coerced into a wrong colour - a null here means synthesizeBackView() simply omits the
   colour instruction rather than being handed a made-up one. */
function normalizeHexColor(raw) {
  if (typeof raw !== "string") return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return `#${hex.toLowerCase()}`;
}

/* Back-compat wrapper: the front|back-only contract the scanner and the cache read
   path still speak. `uncertain` maps to "front" HERE, at the call site, where the
   collapse is explicit and greppable - not inside the prompt. */
async function classifyFrontBack(imageUrl) {
  const { view } = await classifyFrontBackDetailed(imageUrl);
  return view === "back" ? "back" : "front";
}

/* Cache lookups key on the CANONICAL url, not the raw one. Keying on the raw URL is
   what filled garment_cache with one row per URL spelling of the same photograph -
   see archive/supabase_setup_v9.sql for how that produced a single photo classified
   as BOTH front and back, and therefore bound as both views at try-on time.
   Falls back to an exact image_url match when canonical_url does not exist yet, so
   this deploys safely before the V9 migration is applied. */
async function garmentCacheQuery(imageUrl, columns) {
  const canonical = canonicalImageUrl(imageUrl);
  const byImageUrl = () => supabase
    .from("garment_cache")
    .select(columns)
    .eq("image_url", imageUrl)
    .limit(1)
    .maybeSingle();
  if (garmentCacheLacks("canonical_url")) return byImageUrl();
  let { data, error } = await supabase
    .from("garment_cache")
    .select(columns)
    .eq("canonical_url", canonical)
    .limit(1)
    .maybeSingle();

  /* Only a missing canonical_url (or an error that names no column) is worth the image_url
     retry: a missing SELECTED column fails that query exactly the same way, and on
     production's v8-less table that doubled every probe (THE CACHE READ THAT TOOK 3s). */
  if (error && /column .* does not exist|Could not find the/i.test(error.message || "")) {
    const named = missingGarmentCacheColumn(error);
    if (!named || named === "canonical_url") {
      if (named) noteGarmentCacheAbsent("canonical_url");
      ({ data, error } = await byImageUrl());
    }
  }
  return { data, error };
}

async function getCachedClassification(imageUrl) {
  if (!supabase) return null;
  const { data, error } = await garmentCacheQuery(imageUrl, "classification");
  if (error) { console.warn("[garment_cache] read failed:", error.message); return null; }
  return data ? data.classification : null;
}

const MISSING_COLUMN_RE = /column .* does not exist|Could not find the/i;

/* ── garment_cache: SCHEMA-ADAPTIVE READS AND WRITES ─────────────────────────────
   THE BUG THIS CLOSES (2026-10-01, "rows created after the age_group backfill still
   have age_group = NULL", production rows from 2026-08-23 on). Production's
   garment_cache is NOT a clean migration prefix: it ran V9 (canonical_url) and V11
   (age_group) without V8 (confidence/source/cue/product_url). Every fallback here used
   to be a fixed LADDER that assumed columns arrive in version order, and every ladder
   was wrong for that table in its own way:
     · writes (until 2026-09-15): dropped the v11 fields BEFORE the v8 ones, so every
       write fell to the bare v5 row - age_group never written on any new row;
     · writes (since): the "no v8" retry still carried the v12/v13/v14 fields, so a
       table missing any of those fell to the bare row all the same;
     · reads: EVERY tier selected confidence/source/cue, so on a v8-less table every
       tier failed and the row came back as { age_group: null } even when the column
       held "kids" - and GET /api/garment-category re-saved exactly that null over the
       real value on every try-on (the cached branch re-upserts what it read).
   The fix is not a better ladder - it is no ladder. A missing-column error names the
   column; drop THAT column and retry, so a write keeps every column the table actually
   has, whatever subset of migrations ran. Combined with saveClassification() never
   writing age_group without a verdict, a row can no longer lose the value either way.
   test/garment-cache-age-group.test.mjs runs these against a fake table shaped like
   production (and four other schemas), for both this file and the scanner. */
const GARMENT_CACHE_MIGRATION_HINT = {
  v8:  "v8 columns absent - run archive/supabase_setup_v8.sql for full diagnostics",
  v9:  "v9 column absent - run archive/supabase_setup_v9.sql for one row per photograph",
  v11: "v11 columns absent - run archive/supabase_setup_v11.sql for kids/adult classification",
  v12: "v12 columns absent - run archive/supabase_setup_v12.sql for duplicate-panel validation",
  v13: "v13 column absent - run archive/supabase_setup_v13.sql for garment categories",
  v14: "v14 column absent - run archive/supabase_setup_v14.sql for size-run-type caching",
};
const GARMENT_CACHE_COLUMN_VERSION = {
  confidence: "v8", source: "v8", cue: "v8", product_url: "v8", canonical_url: "v9",
  age_group: "v11", age_group_confidence: "v11",
  text_ocr: "v12", is_true_back_view: "v12", has_graphic: "v12", classifier_version: "v12", primary_color_hex: "v12",
  garment_category: "v13", size_run_type: "v14",
};
/* Used only when an error says "a column is missing" without naming it: newest first,
   and age_group LAST - it is the column this whole block exists to keep. */
const GARMENT_CACHE_DROP_ORDER = [
  "size_run_type", "garment_category", "classifier_version", "has_graphic", "primary_color_hex",
  "is_true_back_view", "text_ocr", "product_url", "cue", "source", "confidence",
  "age_group_confidence", "age_group",
];
const _garmentCacheWarned = new Set();

/* ── WHAT THIS TABLE IS KNOWN TO LACK - "THE CACHE READ THAT TOOK 3s" (2026-10-14) ──────
   The column-by-column fallback above was right about WHICH columns to keep and wrong about
   how often to find out: every read and every write started from the full column list and
   rediscovered production's missing ones one failed query at a time - and each failed read
   was asked twice (by canonical_url, then by image_url). Measured on app.pear-ai.io: GET
   /api/garment-category answered a cache HIT in 3.4s (health: 0.33s), and POST
   /api/classify-images took 18-22s on a 4-photo FOX product whose every photo was already
   cached - the try-on button's spinner for the whole of that time. A column a NAMED error
   said is missing is now remembered and never selected or written again in this process;
   the memory expires after GARMENT_CACHE_ABSENT_TTL_MS, so a migration run later is picked
   up without a redeploy. A guess (an error that names no column) is never remembered - it
   can be wrong, and is only ever right for the one call that made it. */
const GARMENT_CACHE_ABSENT_TTL_MS = 10 * 60 * 1000;
const _garmentCacheAbsent = new Map();   // column -> when an error named it missing
function garmentCacheLacks(col) {
  const at = _garmentCacheAbsent.get(col);
  if (at === undefined) return false;
  if (Date.now() - at > GARMENT_CACHE_ABSENT_TTL_MS) { _garmentCacheAbsent.delete(col); return false; }
  return true;
}
function noteGarmentCacheAbsent(col) {
  if (col) _garmentCacheAbsent.set(col, Date.now());
}

/* The column a missing-column error names, or null. Covers PostgREST's
   "Could not find the 'x' column of 'garment_cache' in the schema cache" and Postgres's
   'column "x" of relation "garment_cache" does not exist' / "column garment_cache.x does
   not exist". */
function missingGarmentCacheColumn(error) {
  const msg = String((error && error.message) || error || "");
  const m = /Could not find the '([A-Za-z0-9_]+)' column/.exec(msg) ||
            /column "([A-Za-z0-9_]+)"(?: of relation "[^"]+")? does not exist/.exec(msg) ||
            /column (?:[A-Za-z0-9_]+\.)?([A-Za-z0-9_]+) does not exist/.exec(msg);
  return m ? m[1] : null;
}

/* Which column to give up next, given the error and what is still in play. */
function nextColumnToDrop(error, present) {
  const named = missingGarmentCacheColumn(error);
  if (named && present.includes(named)) return named;
  return GARMENT_CACHE_DROP_ORDER.find((c) => present.includes(c)) || null;
}

function warnGarmentCacheColumn(col) {
  const version = GARMENT_CACHE_COLUMN_VERSION[col];
  const key = version || col;
  if (_garmentCacheWarned.has(key)) return;
  _garmentCacheWarned.add(key);
  console.warn("[garment_cache] " + (GARMENT_CACHE_MIGRATION_HINT[version] ||
    `column "${col}" absent - writing without it`));
}

/* Upsert one row, keeping every column the table has. Returns the final error (null on
   success) and the columns that had to be dropped. Never drops image_url/classification
   (the v5 row itself); a missing canonical_url (pre-v9) switches the conflict target to
   image_url, exactly as the old bare-row tier did. */
async function upsertGarmentCacheRow(row) {
  const payload = { ...row };
  const dropped = [];
  /* Columns an earlier call already learned are missing are not offered again (THE CACHE READ THAT TOOK 3s). */
  for (const k of Object.keys(payload)) {
    if (k !== "image_url" && k !== "classification" && garmentCacheLacks(k)) { delete payload[k]; dropped.push(k); }
  }
  let onConflict = "canonical_url" in payload ? "canonical_url" : "image_url";
  for (let attempt = 0; attempt < 24; attempt++) {
    const { error } = await supabase.from("garment_cache").upsert([payload], { onConflict });
    if (!error) return { error: null, dropped };
    if (!MISSING_COLUMN_RE.test(error.message || "")) return { error, dropped };
    const optional = Object.keys(payload).filter((k) => k !== "image_url" && k !== "classification");
    const col = nextColumnToDrop(error, optional);
    if (!col) return { error, dropped };
    if (missingGarmentCacheColumn(error) === col) noteGarmentCacheAbsent(col);
    if (col === "canonical_url") onConflict = "image_url";
    warnGarmentCacheColumn(col);
    delete payload[col];
    dropped.push(col);
  }
  return { error: new Error("garment_cache upsert: too many missing columns"), dropped };
}

/* What a column the table does not have reads back as. null, not undefined, so
   "never recorded" stays distinguishable from a value - with ONE deliberate exception:
   classifier_version is left undefined when its column is absent, because
   isStaleClassification() reads undefined as "pre-migration, not stale" and null as
   "stale", and a pending migration must not trigger a catalog-wide re-classification. */
const CACHED_ROW_DEFAULTS = {
  confidence: null, source: "legacy", cue: "", age_group: null, age_group_confidence: null,
  text_ocr: null, is_true_back_view: null, primary_color_hex: null, has_graphic: null,
  garment_category: null, size_run_type: null,
};

/* Same row, but with the diagnostic columns added in supabase_setup_v8.sql
   (confidence / source / cue), the kids/adult verdict added in v11
   (age_group / age_group_confidence), and the panel-validation evidence added in
   v12 (text_ocr / is_true_back_view / primary_color_hex). Degrades one migration
   tier at a time - v12 missing falls back to v11 shape, v11 missing falls back to
   v8, v8 missing falls back to the bare v5 shape - so this deploy is safe to ship
   BEFORE any of the SQL runs, and an existing v8-only deployment doesn't lose
   confidence/source/cue just because v11 hasn't run yet.

   WHY THE v12 COLUMNS HAVE TO BE CACHED AT ALL, rather than only living in the live
   response: /api/classify-images is CACHE-FIRST. A cached record that carried no
   text_ocr would make validateBackCandidate() abstain on every repeat visit - the
   duplicate-front veto would work exactly once per photo, on the visit that happened
   to classify it, and never again. That is the same shape as the pre-v8 bug where a
   row said "front" without recording whether that was a verdict or a default.

   A PRE-v12 ROW READS BACK AS null, NOT "", and that distinction is load-bearing -
   see classifyFrontBackDetailed()'s note. null abstains; "" is a claim that the
   garment has no lettering. */
async function getCachedClassificationDetailed(imageUrl) {
  if (!supabase) return null;
  const V11 = "classification, confidence, source, cue, age_group, age_group_confidence";
  const V12_ONLY = ", text_ocr, is_true_back_view, primary_color_hex, has_graphic, classifier_version";
  const V13_ONLY = ", garment_category";
  const V14_ONLY = ", size_run_type";
  /* Column-by-column, not tier-by-tier: see the SCHEMA-ADAPTIVE block above for why
     the old tiers (each of which still selected the v8 columns) read age_group back as
     null on production's v8-less table. Each missing column is dropped on its own, so
     age_group comes back whenever its column exists. */
  /* ...and a column an earlier call learned is missing is not asked for again (THE CACHE READ THAT TOOK 3s). */
  let cols = (V11 + V12_ONLY + V13_ONLY + V14_ONLY).split(",").map((c) => c.trim())
    .filter((c) => c === "classification" || !garmentCacheLacks(c));
  for (let attempt = 0; attempt < 24 && cols.length > 1; attempt++) {
    const { data, error } = await garmentCacheQuery(imageUrl, cols.join(", "));
    if (!error) return data ? { ...CACHED_ROW_DEFAULTS, ...data } : null;
    if (!MISSING_COLUMN_RE.test(error.message || "")) {
      console.warn("[garment_cache] read failed:", error.message);
      return null;
    }
    const col = nextColumnToDrop(error, cols.filter((c) => c !== "classification"));
    if (!col) break;
    if (missingGarmentCacheColumn(error) === col) noteGarmentCacheAbsent(col);
    warnGarmentCacheColumn(col);
    cols = cols.filter((c) => c !== col);
  }
  const classification = await getCachedClassification(imageUrl);
  return classification ? { ...CACHED_ROW_DEFAULTS, classification } : null;
}

/* Persist a verdict WITH its provenance. `source` is the column that makes the
   diagnostics in supabase_setup_v8.sql answerable: before it existed, a row saying
   "front" could equally be a confident Gemini verdict, an ambiguous image rounded
   down, or a rate-limited request that silently defaulted - three very different
   bugs that looked identical in the table.
     gemini    - a real model verdict (confidence is meaningful)
     dom_hint  - the storefront's own markup named the view (filename/alt)
     synthetic - a generated rear view (see synthesizeBackView)
     fallback  - classification failed/was throttled; the value is a DEFAULT, not a verdict
   Writes degrade to the v5 column set when the migration hasn't run yet. */
async function saveClassification(imageUrl, classification, meta = {}) {
  if (!supabase) return;
  const base = { image_url: imageUrl, classification };
  const canonical = { canonical_url: canonicalImageUrl(imageUrl) };
  // One row per PHOTOGRAPH. onConflict targets canonical_url so a second URL
  // spelling UPDATES the existing row instead of inserting a rival one that can
  // disagree about front vs back (see archive/supabase_setup_v9.sql).
  const v8Fields = {
    confidence: Number.isFinite(meta.confidence) ? meta.confidence : null,
    source: meta.source || "gemini",
    cue: meta.cue || null,
    ...(meta.productUrl ? { product_url: meta.productUrl } : {}),
  };
  /* ONLY WITH A VERDICT. This used to be written unconditionally - `meta.ageGroup ||
     null` - so any call that had no age verdict in hand (GET /api/garment-category
     re-saving a row it had just read back as null, see the SCHEMA-ADAPTIVE block) wiped
     a real "kids"/"adult" with NULL. Same NULL-vs-value rule as v13Fields/v14Fields
     below: a call site that did not ask the question leaves the column alone. */
  const v11Fields = ["kids", "adult", "uncertain"].includes(meta.ageGroup)
    ? {
        age_group: meta.ageGroup,
        age_group_confidence: Number.isFinite(meta.ageGroupConfidence) ? meta.ageGroupConfidence : null,
      }
    : {};
  /* `textOcr === undefined` (this call site never looked) and `textOcr === ""` (the model
      looked and found no lettering) must NOT both become null, or a repeat visit cannot
      tell "unclassified" from "genuinely plain" - see getCachedClassificationDetailed. */
  const v12Fields = {
    text_ocr: typeof meta.textOcr === "string" ? meta.textOcr : null,
    is_true_back_view: typeof meta.isTrueBackView === "boolean" ? meta.isTrueBackView : null,
    has_graphic: typeof meta.hasGraphic === "boolean" ? meta.hasGraphic : null,
    /* Stamped on every write so a later prompt change can tell this verdict is stale. */
    classifier_version: Number.isFinite(meta.classifierVersion) ? meta.classifierVersion : null,
    primary_color_hex: meta.primaryColorHex || null,
  };

  /* NULL vs a value matters here the way it does for text_ocr above: a call site that
     never asked the category question (every classify-images request - the category is
     a SEPARATE Gemini call, see lib/garment-category.js) must leave the column alone
     rather than stamping "unknown" over a verdict the category endpoint already wrote.
     undefined -> null -> the upsert clears it, which is why this is conditional. */
  const v13Fields = typeof meta.garmentCategory === "string" && meta.garmentCategory
    ? { garment_category: meta.garmentCategory }
    : {};

  /* Same NULL-vs-value conditional as v13Fields above, and for the same reason: most
     saveClassification() calls never looked at sizes at all (they are the front/back
     classifier's own writes), and an unconditional write would stamp NULL over a
     size_run_type a previous visit's scrape already recorded. Only "numeric"/"alpha"
     are ever written - "unknown" is the widget declining, not a verdict, and must
     leave a prior real answer standing (see archive/supabase_setup_v14.sql). */
  const v14Fields = meta.sizeRunType === "numeric" || meta.sizeRunType === "alpha"
    ? { size_run_type: meta.sizeRunType }
    : {};

  /* ONE write, schema-adaptive (upsertGarmentCacheRow). THE BUG THIS CLOSES (2026-09):
     production ran V9 (canonical_url) and V11 (age_group/age_group_confidence) WITHOUT
     V8 (confidence/source/cue/product_url) ever having been migrated onto garment_cache
     - see the commit that added scanner/backfill-age-group.js, which had to hand-confirm
     the live column list via information_schema because v8Fields kept getting every
     UPDATE rejected. The first fix (b730ef8) tried "no v8" before the version ladder,
     but that retry still carried v12/v13/v14 - so a table missing any of those fell to
     the bare v5 row and age_group was still dropped from every live write. Dropping
     exactly the column the error names keeps age_group whenever its column exists. */
  const { error } = await upsertGarmentCacheRow(
    { ...base, ...canonical, ...v8Fields, ...v11Fields, ...v12Fields, ...v13Fields, ...v14Fields });
  if (error) console.warn("[garment_cache] write failed:", error.message);
}

/* Per-product view lookup: the ONE front and ONE back this product is known to have,
   deduplicated by canonical URL. This is the query the try-on pipeline actually wants
   - "give me this garment's two views" - rather than reassembling them from whatever
   URL spellings happened to be scraped on this particular page visit.

   Picks the single most trustworthy row per side rather than the first one returned:
   a storefront's own markup outranks a model verdict, which outranks an ambiguous
   one, which outranks a rate-limit default. Ties break on confidence, then recency.
   Returns {} when the product is unknown or the V8/V9 columns are absent.
   @returns {Promise<{front?: string, back?: string}>} */
const SOURCE_TRUST = { dom_hint: 1, gemini: 2, synthetic: 3, uncertain: 4, fallback: 5 };

async function getProductViews(productUrl) {
  if (!supabase || !productUrl) return {};
  const { data, error } = await supabase
    .from("garment_cache")
    .select("image_url, canonical_url, classification, confidence, source")
    .eq("product_url", productUrl)
    .limit(50);
  if (error) {
    if (!/column .* does not exist|Could not find the/i.test(error.message || "")) {
      console.warn("[garment_cache] product view query failed:", error.message);
    }
    return {};
  }
  const best = {};
  const seen = new Set();
  for (const row of data || []) {
    // Defence in depth: even if pre-V9 duplicate rows survive, only the first
    // canonical spelling of a photo is considered.
    const canon = row.canonical_url || canonicalImageUrl(row.image_url);
    if (seen.has(canon)) continue;
    seen.add(canon);

    const side = row.classification === "back" ? "back" : "front";
    const rank = [
      SOURCE_TRUST[row.source] ?? 6,
      -(Number.isFinite(row.confidence) ? row.confidence : 0),
    ];
    if (!best[side] || rank[0] < best[side].rank[0] ||
        (rank[0] === best[side].rank[0] && rank[1] < best[side].rank[1])) {
      best[side] = { url: row.image_url, rank };
    }
  }
  const out = {};
  if (best.front) out.front = best.front.url;
  // Never hand back a "back" that is the same photograph as the front.
  if (best.back && !(out.front && sameImage(best.back.url, out.front))) out.back = best.back.url;
  return out;
}

/* Per-product size-run-type lookup - "has ANY photo of this product ever recorded a
   confident numeric/alpha size run?" Queried by product_url rather than a single
   image_url, unlike garment_category, because the fact belongs to the PRODUCT (its
   size list), not to any one photograph - a later visit's reference image can be a
   different photo of the same product and must still get the same answer.

   THE ROUTE THIS IS FOR: a JS-rendered size picker that scrapes to nothing on THIS
   visit but scraped cleanly (and got cached, see saveClassification's v14Fields) on
   a previous one. Returns null on no match, no rows, or the V14 column not existing
   yet - null is a cache MISS here exactly as it is for garment_category, and the
   fitting room's own size-run/title tiers stand in that case, never a guess.
   @param {string} productUrl
   @returns {Promise<"numeric"|"alpha"|null>} */
async function getCachedSizeRunType(productUrl) {
  if (!supabase || !productUrl) return null;
  const { data, error } = await supabase
    .from("garment_cache")
    .select("size_run_type")
    .eq("product_url", productUrl)
    .not("size_run_type", "is", null)
    .limit(1)
    .maybeSingle();
  if (error) {
    if (!MISSING_COLUMN_RE.test(error.message || "")) {
      console.warn("[garment_cache] size-run-type lookup failed:", error.message);
    }
    return null;
  }
  return data?.size_run_type || null;
}

/* ── Generated rear view - the single-image fallback ────────────────────────────
   Most PDPs ship one photo: the front. There is no rear reference to swap to, so the
   fitting room's canCombineViews() is false, AI Auto never arms, and turning around
   leaves Lucy inferring a rear from a front reference frame-by-frame - which is what
   the shopper sees as an empty/print-less back.

   This synthesises the missing asset ONCE, from the front photo, and returns it as a
   data: URL. That shape is deliberate: fitting-room/app.js's garmentBlobCached()
   already decodes data:/blob: locally (no /api/img-proxy hop, no CDN round trip, no
   storage bucket to provision), and garmentImageRef() passes them through verbatim.
   Downstream nothing else changes - the generated rear is a distinct URL, so
   canCombineViews() flips true and the OrientationWatcher arms exactly as it does for
   a real rear photo.

   Guard rails:
     • Opt-in per request (synthesize_back), and the widget only asks when its DOM
       scrape found no rear photo - a real back is never overridden by a generated one.
     • PEAR_SYNTH_BACK=0 kills it globally without a redeploy of the widget.
     • Memoised per front URL for the process lifetime, so a hot product costs one
       generation, not one per shopper.
     • The client still validates it: preloadGarmentAssets() decodes the blob and runs
       bitmapLooksFlat() on it, so a degenerate generation is rejected and the run
       proceeds front-only rather than going live with a blank rear. */
const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
const SYNTH_BACK_ENABLED = process.env.PEAR_SYNTH_BACK !== "0";
const synthBackCache = new Map();   // frontUrl → Promise<dataUrl|null>
const SYNTH_CACHE_MAX = 100;

/* A FUNCTION, not a constant, since the colour lock below is per-product.
   WHY THE HEX AT ALL: the prompt already said "that garment's fabric and colour", and a
   generation still drifted - asked to REMOVE a large chest graphic and reconstruct the
   panel underneath, the model has to invent that area, and it reconstructs toward the
   mean of what it saw rather than the fabric. On a white tee with a dark print that
   drifts grey or cream, and the rear asset then reads as a DIFFERENT GARMENT from the
   front one the OrientationWatcher swaps away from - a visible colour pop mid-turn.
   A sampled hex is a fixed target instead of a relative instruction.

   OMITTED ENTIRELY when the colour could not be sampled (normalizeHexColor returned
   null). A hex the model invented is worse than no hex: it would be stated with the
   same authority as a measured one and lock the rear panel to a colour the front never
   had. Absent the value, this is byte-identical to the prompt that shipped before. */
function synthBackPrompt(primaryColorHex) {
  return (
  "Generate the BACK view of the garment shown in this product photograph.\n\n" +
  "Reproduce the same garment, same cut, same fabric, same colour and the same lighting and " +
  "background style as the reference, photographed from directly behind at the same distance " +
  "and framing - a matching product shot of the reverse side.\n\n" +
  "Rules:\n" +
  "- Keep the silhouette, proportions, sleeve length, hem length and fabric texture identical.\n" +
  "- Match the reference's neckline seam, shoulder cut and armhole placement exactly; the two " +
  "views must read as the same physical garment photographed twice.\n" +
  "- Render the rear construction the garment would actually have: centre-back seam or yoke, " +
  "the rear neckline and the back of the collar, rear hemline, and back darts or vents where the cut implies them.\n" +
  "- Do NOT copy front-only features onto the back: no buttons, no front placket, no zipper, " +
  "no chest pocket, no front graphic, no front lettering.\n" +
  "- Where the front carries a print, logo or lettering, the corresponding back area is SMOOTH, " +
  "UNBROKEN fabric: reconstruct the weave continuously across it with no ghost, outline, " +
  "shadow or mirrored remnant of the front graphic, and no seam where it used to be.\n" +
  "- If the front carries a print or logo, the back is PLAIN in that garment's fabric and colour " +
  "unless the cut clearly implies a back panel print. Never mirror the front graphic.\n" +
  (primaryColorHex
    ? `- The garment's main fabric is ${primaryColorHex}. Render the entire back panel in that exact ` +
      "colour, uniform across the panel, with only lighting and fabric texture varying over it.\n"
    : "") +
  "- No text, watermarks, captions or annotations anywhere in the image.\n" +
  "- Output a single photorealistic image of the garment's back, nothing else."
  );
}

/* ── Durable persistence for generated rear views ────────────────────────────────
   MEASURED IN PRODUCTION: a fresh synthesis takes ~27s (Gemini image generation is
   genuinely slow); a request the in-process synthBackCache above can answer takes
   ~2.5s. The gap between those two numbers is why a shopper can open the room, look
   at the chip, and still see the front photo alone - the composite is real, it just
   hasn't finished yet, with nothing telling them so.

   synthBackCache alone cannot make this "always" fast: it is a plain in-memory Map,
   which means (a) EVERY cold start - a serverless function that has scaled to zero or
   simply rotated - starts it empty, and (b) concurrent shoppers on the SAME popular
   product routinely land on DIFFERENT warm instances that do not share memory, each
   paying the full 27s independently. A synthesized image was never saved anywhere
   that survives past the process that generated it.

   This adds a durable layer underneath the in-memory one: the generated PNG is
   uploaded to Supabase Storage at a path DETERMINISTIC in the front photo's canonical
   URL (a SHA-256 hash of it), so the very next request for that same product - from
   ANY instance, after ANY amount of time - can serve the existing object with one
   HEAD request instead of regenerating. The bucket is auto-created on first use (a
   service-role key can do this without any dashboard step); if Storage is
   unavailable or misconfigured for any reason, every call here fails soft and the
   existing in-memory-cache + inline-data-URL behavior is exactly what runs - this
   can only improve on today, never regress it. */
const SYNTH_STORAGE_BUCKET = process.env.PEAR_SYNTH_BUCKET || "garment-synth-backs";
let synthBucketReady = null;   // null=unchecked, Promise while checking, true/false once known

async function ensureSynthBucket() {
  if (!supabase) return false;   // expected/normal in local dev - not an error to log or retry
  if (synthBucketReady !== null) return synthBucketReady;
  synthBucketReady = (async () => {
    try {
      const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
      if (listErr) throw listErr;
      if (buckets?.some((b) => b.name === SYNTH_STORAGE_BUCKET)) return true;
      const { error: createErr } = await supabase.storage.createBucket(SYNTH_STORAGE_BUCKET, {
        public: true,
        fileSizeLimit: "5MB",
      });
      // A second concurrent cold start racing to create the same bucket is a real,
      // benign case - not a failure.
      if (createErr && !/already exists/i.test(createErr.message || "")) throw createErr;
      console.log(`[synth-back] Supabase Storage bucket "${SYNTH_STORAGE_BUCKET}" ready`);
      return true;
    } catch (err) {
      console.warn("[synth-back] durable storage unavailable, falling back to in-memory-only cache:", err?.message || err);
      return false;
    }
  })();
  return synthBucketReady;
}

/* Deterministic object path for a front photo, so a second request for the same
   product finds the first request's upload without any database lookup at all - the
   Storage CDN itself IS the cache index. */
function synthStorageKey(frontUrl, ext = "png") {
  const hash = crypto.createHash("sha256").update(canonicalImageUrl(frontUrl)).digest("hex");
  return `${hash}.${ext}`;
}

async function fetchDurableSynthBack(frontUrl) {
  if (!supabase || !(await ensureSynthBucket())) return null;
  try {
    const key = synthStorageKey(frontUrl);
    const { data } = supabase.storage.from(SYNTH_STORAGE_BUCKET).getPublicUrl(key);
    if (!data?.publicUrl) return null;
    // getPublicUrl() only builds the URL string - it never checks the object exists.
    // A HEAD request is the actual existence check, and doubles as the "is this
    // durable asset still reachable" proof before handing it to a live session.
    const head = await fetch(data.publicUrl, { method: "HEAD" });
    if (!head.ok) return null;
    console.log(`[synth-back] ✓ durable hit - serving previously generated rear view for ${frontUrl.slice(0, 120)}`);
    return data.publicUrl;
  } catch (err) {
    console.warn("[synth-back] durable lookup failed (non-fatal):", err?.message || err);
    return null;
  }
}

async function saveDurableSynthBack(frontUrl, base64, mime) {
  if (!supabase || !(await ensureSynthBucket())) return null;
  try {
    const ext = /png/i.test(mime) ? "png" : /webp/i.test(mime) ? "webp" : "jpg";
    const key = synthStorageKey(frontUrl, ext);
    const buffer = Buffer.from(base64, "base64");
    const { error } = await supabase.storage.from(SYNTH_STORAGE_BUCKET)
      .upload(key, buffer, { contentType: mime, upsert: true, cacheControl: "31536000" });
    if (error) throw error;
    const { data } = supabase.storage.from(SYNTH_STORAGE_BUCKET).getPublicUrl(key);
    console.log(`[synth-back] ✓ persisted durably (${Math.round(buffer.length / 1024)} KB) for ${frontUrl.slice(0, 120)}`);
    return data?.publicUrl || null;
  } catch (err) {
    console.warn("[synth-back] durable save failed (non-fatal - serving the inline result instead):", err?.message || err);
    return null;
  }
}

/* @param {string} frontUrl
   @param {{primaryColorHex?: string|null}} [opts]  colour sampled from the FRONT photo's
     own classification record (see synthBackPrompt for why it is worth threading).
   NOTE THE CACHE KEY IS STILL frontUrl ALONE, deliberately: the colour is DERIVED from
   that same photograph, so it is not an independent input - the same front URL implies
   the same sampled hex. Adding it to the key would fragment the durable Storage path
   (which hashes the canonical front URL) and cost a fresh ~27s generation whenever the
   model returned the hex in a different spelling. */
async function synthesizeBackView(frontUrl, opts = {}) {
  if (!SYNTH_BACK_ENABLED || !GEMINI_API_KEY || !frontUrl) return null;
  if (synthBackCache.has(frontUrl)) return synthBackCache.get(frontUrl);
  const primaryColorHex = normalizeHexColor(opts.primaryColorHex);

  const job = (async () => {
    // Durable hit first: this is the path that makes the SECOND-and-later request
    // for a given product fast regardless of cold starts or which instance answers
    // it - the actual fix for "it should always be there", not just a faster retry.
    const durable = await fetchDurableSynthBack(frontUrl);
    if (durable) return durable;

    try {
      // Cached: this is the SAME front photo classifyFrontBackDetailed() almost
      // certainly just fetched moments ago (the single-image case that lands here is
      // exactly "one photo, already classified as front, no back found") - the memo
      // above skips a redundant CDN round trip for it.
      const { base64, mimeType } = await fetchImageAsBase64Cached(frontUrl.replace(/^http:\/\//, "https://"));
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_IMAGE_MODEL}:generateContent?key=${GEMINI_API_KEY}`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: synthBackPrompt(primaryColorHex) }, { inline_data: { mime_type: mimeType, data: base64 } }] }],
          generationConfig: { temperature: 0.2 },
        }),
      });
      if (!resp.ok) {
        const text = await resp.text();
        console.warn(`[synth-back] ${GEMINI_IMAGE_MODEL} HTTP ${resp.status}: ${text.slice(0, 200)}`);
        return null;
      }
      const data = await resp.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const imagePart = parts.find((p) => p?.inline_data?.data || p?.inlineData?.data);
      const inline = imagePart?.inline_data || imagePart?.inlineData;
      if (!inline?.data) {
        console.warn("[synth-back] no image part in response for", frontUrl.slice(0, 120));
        return null;
      }
      const mime = inline.mime_type || inline.mimeType || "image/png";
      console.log(`[synth-back] ✓ generated rear view (${Math.round(inline.data.length * 0.75 / 1024)} KB, ${mime}) for ${frontUrl.slice(0, 120)}`);

      // Persist BEFORE returning, so a competing concurrent request that lands on the
      // durable-hit check moments later already finds it - and so THIS response can
      // itself hand back a light https URL instead of a several-hundred-KB data: URL
      // (lighter over postMessage, and it can flow through the existing img-proxy /
      // canonicalImageUrl paths exactly like any other CDN photo). Falls back to the
      // inline data URL, unchanged from before, if the upload itself fails.
      const durableUrl = await saveDurableSynthBack(frontUrl, inline.data, mime);
      return durableUrl || `data:${mime};base64,${inline.data}`;
    } catch (err) {
      console.warn("[synth-back] failed:", err?.message || err);
      return null;
    }
  })();

  // Never cache a failure - a transient error must not disable the fallback for the
  // lifetime of the process.
  job.then((r) => { if (!r) synthBackCache.delete(frontUrl); });
  if (synthBackCache.size >= SYNTH_CACHE_MAX) synthBackCache.delete(synthBackCache.keys().next().value);
  synthBackCache.set(frontUrl, job);
  return job;
}

/* Resolve the pair the widget/fitting room actually consume, from every signal
   available, highest-trust first. Returns the pair plus `back_source`, which is what
   makes a blank back diagnosable from one log line instead of a Supabase dig:
     dom        - the storefront's markup named the rear photo
     classifier - Gemini identified a rear photo in the gallery
     synthetic  - no rear photo existed; one was generated from the front
     none       - no rear reference at all; the room runs front-only (graceful)
   Note what is NOT here: "the second gallery image". Positional guessing is the
   documented root cause of the print-less back - it hands a FRONT photo to the live
   session labelled "back", and the model then suppresses the graphic it can see. */
/* Canonical image identity - keep in lockstep with canonicalImageUrl() in
   fitting-room/app.js and canonicalPhoto() in pear-widget.js. A storefront CDN serves
   one photo under many URLs (?width=800 vs ?width=1400, ?v= cache busters, _800x
   filename suffixes). Comparing raw strings let two spellings of the SAME photo be
   returned as a front/back PAIR, and the fitting room then bound the front image as
   the back reference - which is what duplicated the chest print onto the back view. */
const PRESENTATION_PARAMS = new Set([
  "width", "height", "w", "h", "size", "quality", "q", "dpr", "format", "fm",
  "crop", "fit", "scale", "v", "ver", "version", "t", "cache", "_",
  // Salesforce Commerce Cloud Dynamic Imaging (.../dw/image/v2/...): box, scale mode,
  // output format, letterbox colour - adidas.co.il's thumbnail and zoom slide of ONE
  // photo differ only in these. Lockstep with pear-widget.js PRESENTATION_PARAMS.
  "sw", "sh", "sm", "sfrm", "bgcolor",
]);

/* Resizer endpoints keep the REAL asset in a `url=` param; their own path is the same
   for every image on the site, so canonicalising on the path alone would make every
   product photo compare equal. Recurse into the wrapped URL. */
const RESIZER_RE = /\/(?:_next\/image|cdn-cgi\/image|_vercel\/image|imgproxy|thumbor|resize)\b|[?&]url=/i;

/* ── CDN transforms encoded as a PATH SEGMENT ──────────────────────────────────
   Cloudinary-style CDNs put the rendered size in the PATH, not the query string.
   assets.adidas.com serves every gallery photo that way:
      /images/w_280,h_280,f_auto,q_auto:sensitive/<hash>/tee.jpg   ← thumbnail
      /images/w_1880,f_auto,q_auto/<hash>/tee.jpg                  ← zoom slide
   Those are ONE photograph, but PRESENTATION_PARAMS only strips QUERY params, so the
   two spellings canonicalised differently - one photo then occupied several
   garment_cache rows under different canonical_urls, which is exactly how the cache
   ended up claiming a single photo was BOTH the front and the back, and downstream it
   let the FRONT photo bind as the back reference.

   Deliberately NARROW: a segment is dropped only when every comma-separated token is
   "<short alphabetic key>_<value>" and at least one key is a known sizing/format key,
   and never the LAST segment, which is the filename ("w_940.jpg" is a file, not a
   transform). So "w_940,f_auto,q_auto" and "w_1880" go, while "en_us" (key "en" is not
   a transform), "abc123_9366" (key contains digits) and "dw1a2b3c4d" (no underscore)
   all stay. Lockstep with upgradeImageUrl() in pear-widget.js and canonicalImageUrl()
   in fitting-room/app.js and scanner/scan-store.js (CLAUDE.md §3).

   Defined INSIDE canonicalImageUrl so the block stays self-contained when a test
   slices it out of this file and runs it standalone (CLAUDE.md §2.6), and so all four
   copies of this logic stay structurally identical. */

function canonicalImageUrl(url, depth = 0) {
  const CDN_TRANSFORM_KEY_RE = /^(?:w|h|c|q|f|dpr|ar|g|e|b|o|fl|bo|co|cs|r)$/;
  const isCdnTransformSegment = (seg) => {
    if (!seg || !seg.includes("_")) return false;
    const tokens = seg.split(",");
    let sizing = false;
    for (const token of tokens) {
      const m = /^([a-z]{1,3})_([a-z0-9:.%*+-]+)$/i.exec(token);
      if (!m) return false;
      const key = m[1].toLowerCase();
      if (!CDN_TRANSFORM_KEY_RE.test(key)) return false;
      if (/^(?:w|h|c|dpr)$/.test(key)) sizing = true;
    }
    return sizing || tokens.length > 1;
  };
  /* Accepts a full URL or a bare pathname; query/hash are split off untouched so a
     transform-looking token in a query string is never mistaken for a path segment. */
  const stripCdnTransformPath = (u2) => {
    const m = /^([^?#]*)([\s\S]*)$/.exec(String(u2 || ""));
    const parts = m[1].split("/");
    return parts.filter((seg, i) => !(i < parts.length - 1 && isCdnTransformSegment(seg))).join("/") + m[2];
  };
  if (!url || typeof url !== "string") return "";
  if (/^(data:|blob:)/i.test(url)) return url;
  if (RESIZER_RE.test(url) && depth < 3) {
    const m = /[?&]url=([^&]+)/i.exec(url);
    if (m) {
      let inner = m[1];
      try { inner = decodeURIComponent(inner); } catch {}
      /* The wrapped url= is usually a ROOT-RELATIVE path ("/p/tee.jpg"). Resolve it
         against the resizer's own origin, or the same photo referenced directly
         elsewhere in the gallery would canonicalise differently and the two could be
         paired as front/back - the very bug this function exists to prevent. */
      try { inner = new URL(inner, url).toString(); } catch {}
      return canonicalImageUrl(inner, depth + 1);
    }
    return url.toLowerCase();
  }
  let u;
  try {
    u = new URL(url);
  } catch {
    return url.split("?")[0].toLowerCase();
  }
  u.protocol = "https:";
  u.hostname = u.hostname.toLowerCase();
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) {
    if (PRESENTATION_PARAMS.has(key.toLowerCase())) u.searchParams.delete(key);
  }
  u.pathname = stripCdnTransformPath(u.pathname)
    .replace(/_(?:pico|icon|thumb|small|compact|medium|large|grande|master|\d{1,4}x(?:\d{1,4})?)(?:_crop_[a-z]+)?(?=\.(?:jpe?g|png|webp|gif)$)/i, "")
    .replace(/-(\d{2,3})x(\d{2,3})(?=\.(?:jpe?g|png|webp|gif)$)/i, (m, a, b) =>
      (parseInt(a, 10) <= 600 && parseInt(b, 10) <= 600) ? "" : m);
  return u.toString().toLowerCase();
}

/** True when two URLs identify the SAME photograph. */
function sameImage(a, b) {
  if (!a || !b) return false;
  return canonicalImageUrl(a) === canonicalImageUrl(b);
}

/* ── THE PIXEL-LEVEL DUPLICATE CHECK - "the back view shows the chest logo again" ──
   ────────────────────────────────────────────────────────────────────────────────
   THE BUG THIS CLOSES. sameImage() rejects a back candidate that is the front under a
   different URL SPELLING, and that was the only duplicate test in the pipeline. It
   cannot see the case actually reported: a gallery that ships TWO GENUINELY DIFFERENT
   PHOTOGRAPHS OF THE SAME SIDE - a straight-on front packshot and a second front shot
   at a slight angle, different crop, different file, different bytes. canonicalImageUrl()
   correctly says those are two photos, so `!sameImage()` passes, and if the classifier
   labels the angled one "back" (a turned shoulder and an occluded placket is exactly
   the weak-cue case its own prompt warns about) the front is bound as the BACK
   reference. The shopper then turns around and sees the chest graphic on their back -
   the same visible symptom as the positional-guessing bug in §2.1, arrived at from a
   completely different direction.

   THE TWO SIGNALS, and why neither alone is enough:
     · is_true_back_view - the model's own stricter second opinion. Catches the weak-cue
       "back" directly, but a confidently-wrong model asserts it just as readily.
     · text_ocr equality - evidence from the PIXELS, independent of any verdict. Two
       photos that transcribe to the same garment lettering are the same side of the
       same garment, whatever either verdict claims. This is the signal that caught the
       reported case: both panels read "BE YOUR OWN Healer WORLDWIDE" because both were
       the front.

   WHY THIS DOES NOT WEAKEN §2.1. This function can only ever REJECT a back claim, never
   create one. A back is still claimed exclusively on the positive evidence §2.1 lists
   (data-pear-back → filename/alt → classifier verdict → generated rear); this runs
   afterwards and can only veto. Rejecting falls through to the next source in
   resolveGarmentViews(), and a total rejection lands on back_source "none" (front-only,
   graceful) or "synthetic" - both strictly better than a front bound as the back.

   WHY IT ABSTAINS SO AGGRESSIVELY (§2.5 - never block on ambiguity). Only NON-EMPTY,
   both-present transcriptions are compared. A null (model didn't answer) or an empty
   string (garment genuinely carries no lettering) abstains, because "two plain garments
   have equally empty prints" is true of every unbranded tee in the catalog and would
   veto every legitimate back panel on the site. A wrong veto costs a real rear view.

   @param {{url:string, record:object|null|undefined}} candidate  the proposed back
   @param {object|null|undefined} frontRecord  the record backing the resolved front
   @returns {{valid:boolean, reason:string}} reason is a stable, greppable code */
const BACK_INVALID_REASON = Object.freeze({
  OK:             "ok",
  SAME_URL:       "same_photo_as_front",       // sameImage() - the URL-spelling case
  NOT_TRUE_BACK:  "not_a_true_back_view",      // is_true_back_view === false
  OCR_MATCHES:    "front_text_repeated",       // text_ocr identical to the front's
});

/* Compare the WORDS, not the formatting. A transcription differing only in case,
   punctuation or run of whitespace is the same graphic read twice; treating
   "BE YOUR OWN Healer WORLDWIDE" and "be your own healer worldwide" as distinct would
   let the duplicate through on nothing but the model's shift key. */
function normalizeOcr(text) {
  if (typeof text !== "string") return "";
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function validateBackCandidate(candidate, frontRecord, front) {
  const { url, record } = candidate || {};
  if (!url) return { valid: false, reason: BACK_INVALID_REASON.SAME_URL };

  if (front && sameImage(url, front)) {
    return { valid: false, reason: BACK_INVALID_REASON.SAME_URL };
  }

  /* ── ORDER IS LOAD-BEARING: DUPLICATION EVIDENCE FIRST, HESITATION LAST ───────────
     These checks return the FIRST reason that matches, and resolveGarmentViews() treats
     the reasons very differently - a duplicate is discarded outright, while a merely
     low-confidence candidate is salvaged when nothing better exists. So a candidate that
     is BOTH a duplicate AND low-confidence must report DUPLICATION, or the salvage path
     would resurrect the front photo as the back and put the chest print on the shopper's
     spine. The confidence check therefore runs LAST, where reaching it proves no
     duplication evidence was found. It used to run first, which masked exactly that. */
  const backText  = normalizeOcr(record?.text_ocr);
  const frontText = normalizeOcr(frontRecord?.text_ocr);
  if (backText && frontText && backText === frontText) {
    return { valid: false, reason: BACK_INVALID_REASON.OCR_MATCHES };
  }

  /* Only applied to a CLASSIFIER claim. A dom_hint record is synthesised by the caller
     with is_true_back_view absent - the storefront's markup named this photo the back
     and the model was never asked, so an absent field here is "not asked", not "denied".
     Vetoing on it would discard the highest-trust signal in the pipeline.
     Reaching this line means the candidate is NOT a known duplicate, so the rejection is
     recoverable - see the salvage pass in resolveGarmentViews(). */
  if (record && record.source === "gemini" && record.is_true_back_view === false) {
    return { valid: false, reason: BACK_INVALID_REASON.NOT_TRUE_BACK };
  }

  return { valid: true, reason: BACK_INVALID_REASON.OK };
}

function resolveGarmentViews({ images, records, scrapedFront, scrapedBack }) {
  const frontIdx = images.findIndex((u, i) => records[i]?.view === "front");
  const front =
    (frontIdx !== -1 ? images[frontIdx] : null) ||
    scrapedFront ||
    images[0];

  /* The record backing the RESOLVED front, which is not necessarily records[frontIdx]:
     when no image classified as "front" the resolved front came from scrapedFront or
     images[0], and the OCR comparison must read THAT photo's transcription or it is
     comparing the back candidate against an unrelated image. */
  const resolvedFrontIdx = images.findIndex((u) => sameImage(u, front));
  const frontRecord = resolvedFrontIdx !== -1 ? records[resolvedFrontIdx] : null;
  /* Surfaced so the caller can hand it to synthesizeBackView() without re-deriving which
     record backs the front - the same TOCTOU-shaped mistake §2.8 documents on the
     angle/reference pair, in a smaller key: two independent reads of "which is the
     front" can disagree, and the colour would then be sampled from the wrong photo. */
  const front_color_hex = frontRecord?.primary_color_hex || null;
  /* The FRONT photo's own transcription, surfaced for the fitting room's P.CORE identity
     lock. Deliberately the FRONT record's and nobody else's: the room asserts this text
     as the garment's chest print, so a transcription taken from the back panel (or from
     an unrelated gallery image) would name lettering that is not on the side being
     rendered. null when unsampled - see classifyFrontBackDetailed's null-vs-"" note. */
  const front_text_ocr = (typeof frontRecord?.text_ocr === "string" && frontRecord.text_ocr)
    ? frontRecord.text_ocr : null;

  const reject = (url, reason, source) =>
    console.warn(`[classify-images] ${source} back REJECTED (${reason}): ${String(url).slice(0, 120)}`);

  /* A "back" that is really the front under a different URL spelling is WORSE than no
     back at all: it passes every downstream distinctness check and then reaches the
     model paired with "reproduce the BACK, do NOT render the front". Fall through to
     the classifier (and then to generation) instead of trusting it.
     EXTENDED: `validateBackCandidate` now also vetoes a candidate whose PIXELS repeat
     the front's graphic even when the URLs are genuinely distinct - see its header. */
  if (scrapedBack) {
    const domIdx = images.findIndex((u) => sameImage(u, scrapedBack));
    const verdict = validateBackCandidate(
      { url: scrapedBack, record: domIdx !== -1 ? records[domIdx] : null }, frontRecord, front
    );
    if (verdict.valid) return { front, back: scrapedBack, back_source: "dom", front_color_hex, front_text_ocr };
    reject(scrapedBack, verdict.reason, "DOM");
  }

  /* Candidates rejected ONLY for low confidence, kept for the salvage pass below. */
  const weak = [];
  for (let i = 0; i < images.length; i++) {
    if (records[i]?.view !== "back") continue;
    const verdict = validateBackCandidate({ url: images[i], record: records[i] }, frontRecord, front);
    if (verdict.valid) return { front, back: images[i], back_source: "classifier", front_color_hex, front_text_ocr };
    reject(images[i], verdict.reason, "classifier");
    if (verdict.reason === BACK_INVALID_REASON.NOT_TRUE_BACK) weak.push(images[i]);
  }

  /* ── SALVAGE: LOW CONFIDENCE IS NOT EVIDENCE OF DUPLICATION ──────────────────────
     THE BUG THIS CLOSES, and it was introduced by the veto directly above it. The two
     rejection reasons are not the same kind of thing:

       SAME_URL / OCR_MATCHES  are EVIDENCE the candidate is the FRONT. Using it puts the
                               chest print on the shopper's back, so discarding it is
                               right even when it leaves no back at all.
       NOT_TRUE_BACK           is only "the model would not stake the verdict on this".
                               That is not evidence of duplication - it is hesitation.

     Treating hesitation like duplication threw away the ONLY rear photo a product had,
     which drops it to single-view: canCombineViews() goes false, the OrientationWatcher
     never arms, and turning around leaves Decart inferring a rear from the front
     reference frame by frame. That is the print-less-back bug this whole file exists to
     prevent, reintroduced by a guard written to prevent a different one. Reported live:
     a 180-degree turn rendering a generic plain back on a garment whose catalog rear
     photo carries a large mountain print.

     So a weak back is used only when there is NOTHING better - after the DOM hint, after
     every confidently-valid candidate - and it is labelled `classifier_weak` rather than
     `classifier`, so the provenance stays honest in the logs and in garment_cache. The
     alternative on this path is not a better back; it is no back. */
  if (weak.length) {
    console.warn("[classify-images] no confident back; falling back to a LOW-CONFIDENCE rear photo " +
      "rather than dropping to single-view (it was rejected for hesitation, not for duplicating the front): " +
      String(weak[0]).slice(0, 120));
    return { front, back: weak[0], back_source: "classifier_weak", front_color_hex, front_text_ocr };
  }

  return { front, back: "", back_source: "none", front_color_hex, front_text_ocr };
}

/* Per-PRODUCT kids/adult verdict, resolved from the same per-image records
   resolveGarmentViews() just used for front/back. age_group is a property of
   the GARMENT, not of any one photo, so this picks ONE verdict for the whole
   product rather than exposing one per image:
     1. Prefer the record backing the resolved FRONT photo - the hero shot most
        representative of the product as a whole.
     2. Otherwise, the highest-confidence non-uncertain verdict among the other
        classified images (a size-label close-up may be more decisive than the
        hero shot itself).
     3. Otherwise "uncertain" - never guess a default category. */
function resolveAgeGroup({ images, records, front }) {
  const frontIdx = images.indexOf(front);
  const frontRec = frontIdx !== -1 ? records[frontIdx] : null;
  if (frontRec?.age_group && frontRec.age_group !== "uncertain") {
    return { age_group: frontRec.age_group, age_group_confidence: frontRec.age_group_confidence ?? null };
  }

  let best = null;
  for (const r of records) {
    if (!r?.age_group || r.age_group === "uncertain") continue;
    if (!best || (r.age_group_confidence ?? 0) > (best.age_group_confidence ?? 0)) best = r;
  }
  if (best) return { age_group: best.age_group, age_group_confidence: best.age_group_confidence ?? null };

  return { age_group: "uncertain", age_group_confidence: 0 };
}

/* Is the resolved REAR panel blank? Extracted as a pure function because the inline
   version shipped with ZERO test coverage and was wrong in a way no suite could see - it
   read text_ocr (lettering) to answer a question about GRAPHICS, so a photographic rear
   print with no words was declared plain and the room instructed Decart to render a blank
   back. See supabase_setup_v12.sql's has_graphic note for the full report.

   Returns true / false / null, and null is a real answer meaning "nobody looked" - the
   room switches to its plain-back anchor ONLY on true.
   @param {{back:string, back_source:string, backRecord:object|null}} o
   @returns {boolean|null} */
function resolveBackIsPlain({ back, back_source, backRecord }) {
  if (!back) return null;
  /* WE generated this rear, and SYNTH_BACK_PROMPT explicitly reconstructs unbroken fabric
     and forbids carrying the front graphic over. Plain by construction, no verdict needed. */
  if (back_source === "synthetic") return true;
  /* Strictly `=== false`. has_graphic abstains to true upstream, so undefined (older
     build, pre-v12 cache row, rate-limited fallback) must leave this null rather than
     reading a missing column as "no graphic" - that asymmetry is the entire safety
     property, because a wrong "plain" erases the garment's artwork from the render. */
  if (backRecord && backRecord.has_graphic === false) return true;
  if (backRecord && backRecord.has_graphic === true) return false;
  return null;
}

/* Is a cached verdict from an OLDER classifier prompt, and so a cache miss? Extracted as a
   pure function for the same reason resolveBackIsPlain() was: the inline version of the
   previous piece of logic in this handler shipped with zero coverage and reached a live
   session wrong. See CLASSIFIER_PROMPT_VERSION for the report this exists for.

   THE THREE STATES OF classifier_version, and they are deliberately not collapsed:
     undefined  the column does not exist (migration pending). NOT stale - treating every
                cached row as stale would re-ask Gemini for the whole catalog on every
                visit, against a 60 RPM limit, triggered by nothing but a pending
                migration. Pre-migration behaviour is therefore unchanged.
     null       the column exists but this row predates versioning. STALE - it was
                produced by a prompt older than any stamped version.
     number     stale only if older than the current version.
   @returns {boolean} */
function isStaleClassification(cached, currentVersion) {
  if (!cached) return false;
  const v = cached.classifier_version;
  if (v === undefined) return false;
  if (v === null) return true;
  return Number.isFinite(v) ? v < currentVersion : true;
}

/* POST /api/classify-images
   Request (all fields optional except `images`):
     { images: string[],            // the scraped gallery, DOM order
       front_image_url?: string,    // the widget's own scraped front
       back_image_url?:  string,    // a rear photo the DOM positively identified
       synthesize_back?: boolean,   // generate a rear when none was found
       page_url?: string, store_key?: string }   // diagnostics only
   Response:
     { results: ("front"|"back")[],   // one per input URL, in order (legacy contract)
       front_image_url, back_image_url, back_source, uncertain_count,
       age_group: "kids"|"adult"|"uncertain", age_group_confidence: number }
   Cache-first; uncached images are classified via Gemini and written back to
   garment_cache with their provenance. A single image's classification failure is
   recorded as a FALLBACK (never cached as a verdict) rather than failing the batch.
   age_group is the same Gemini call's SEPARATE verdict on whether the garment is
   kids' or adult clothing (see resolveAgeGroup) - cached and resolved alongside
   front/back, not a second model call. */
app.post("/api/classify-images", classifyLimiter, brands.guard("classify_images"), async (req, res) => {
  console.log('[classify] Received images:', req.body.images);
  // Belt-and-suspenders alongside the PUBLIC_API_PATHS bypass in the shared /api
  // CORS middleware above (which already sets these for this path) - explicit
  // here too so this endpoint's cross-origin behavior doesn't silently depend on
  // that middleware never changing.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  const images = Array.isArray(req.body?.images)
    ? req.body.images.filter((u) => typeof u === "string" && u)
    : [];
  if (!images.length) {
    return res.status(400).json({ error: "missing_images", message: "images: string[] is required." });
  }
  if (!GEMINI_API_KEY) {
    /* Neutral to the page (2026-10-03): which classifier runs is not public; the log keeps the detail. */
    console.error("[classify-images] no classifier key configured (GEMINI_API_KEY)");
    return res.status(503).json({ error: "classifier_unconfigured", message: "The classification service is not configured." });
  }

  const scrapedFront = typeof req.body?.front_image_url === "string" ? req.body.front_image_url : "";
  const scrapedBack  = typeof req.body?.back_image_url === "string" ? req.body.back_image_url : "";
  const wantSynth    = req.body?.synthesize_back === true;
  const productUrl   = typeof req.body?.page_url === "string" ? req.body.page_url : "";
  /* THIS visit's own size-run verdict (see pear-widget.js classifySizeRunType()), to
     persist against product_url for a future visit whose picker fails to scrape - see
     getCachedSizeRunType()/archive/supabase_setup_v14.sql. Only "numeric"/"alpha" are
     trusted; anything else (including "unknown") is the widget declining, not a
     verdict, and must not overwrite a real answer a previous visit already recorded. */
  const scrapedSizeRunType =
    req.body?.size_run_type === "numeric" || req.body?.size_run_type === "alpha"
      ? req.body.size_run_type : null;

  const uniqueUrls = [...new Map(
      images.map(url => [url.split('?')[0], url])
  ).values()];

  /* One record per URL. `view` drives resolution; `source` records HOW the value was
     arrived at, so a "front" that is really a throttled request is never mistaken for
     a verdict - the specific failure mode that makes a real rear photo disappear. */
  const records = [];
  let rateLimited = 0;
  /* THE CACHE READS GO OUT TOGETHER (2026-10-14, THE CACHE READ THAT TOOK 3s): one read per
     photo, all at once, instead of one after another inside the loop - the loop below still
     classifies the misses one at a time (Gemini's 60 RPM). Each promise is awaited inside the
     loop's own try, so a read that throws lands in the same catch it always did. A miss whose
     photograph THIS request already classified under another spelling is read again in the
     loop, so it is still the hit it was when the reads were sequential. */
  const cacheReads = new Map();
  for (const url of uniqueUrls) {
    if (scrapedBack && url === scrapedBack) continue;
    const read = getCachedClassificationDetailed(url);
    read.catch(() => {});   // awaited below; this only keeps an early rejection from going unhandled
    cacheReads.set(url, read);
  }
  const classifiedHere = new Set();   // canonical URLs this request wrote a verdict for
  for (const url of uniqueUrls) {
    // A rear photo the storefront's own markup named needs no model call. It carries
    // no age_group opinion - the DOM only ever names WHICH photo is the back, never
    // what kind of garment it is.
    if (scrapedBack && url === scrapedBack) {
      /* is_true_back_view is left ABSENT (not false) on purpose: the model was never
         asked about this photo, and validateBackCandidate() only vetoes on an explicit
         false from a `gemini` record. A false here would veto the highest-trust signal
         in the pipeline - the storefront's own markup - on no evidence at all. */
      records.push({ view: "back", confidence: 1, source: "dom_hint", cue: "storefront markup", age_group: "uncertain", age_group_confidence: 0, text_ocr: null, primary_color_hex: null });
      continue;
    }
    try {
      let cached = await cacheReads.get(url);
      if ((!cached || isStaleClassification(cached, CLASSIFIER_PROMPT_VERSION)) && classifiedHere.has(canonicalImageUrl(url))) {
        cached = await getCachedClassificationDetailed(url);
      }
      /* ── A VERDICT FROM AN OLDER PROMPT IS A CACHE MISS ─────────────────────────────
         See CLASSIFIER_PROMPT_VERSION. Without this, a prompt fix never reaches any photo
         already in garment_cache - which is how a mislabelled rear photo survived several
         rounds of classifier corrections.
         Stale ONLY when the row carries an explicit older number. A missing version
         (`undefined` - the column does not exist yet because the migration has not run)
         is NOT treated as stale: re-classifying the entire catalog on every visit to every
         product would be a Gemini storm against a 60 RPM limit, triggered by nothing more
         than a pending migration. Pre-migration therefore behaves exactly as before, and
         the clear-the-rows SQL in supabase_setup_v12.sql is the manual route until it
         runs. A row written before versioning existed but after the column did carries
         NULL, and that IS stale - it was produced by a prompt older than version 1 of this
         scheme. */
      const staleVersion = isStaleClassification(cached, CLASSIFIER_PROMPT_VERSION);
      if (staleVersion) {
        console.log(`[classify-images] cached verdict is from classifier v${cached.classifier_version ?? "?"}` +
          ` (current v${CLASSIFIER_PROMPT_VERSION}) - re-classifying: ${String(url).slice(0, 120)}`);
      }
      if (cached && !staleVersion) {
        records.push({
          view: cached.classification,
          confidence: Number.isFinite(cached.confidence) ? cached.confidence : null,
          source: cached.source || "legacy",
          cue: cached.cue || "",
          // null on a pre-v11 row (age group was never classified for this photo, not
          // "uncertain" - resolveAgeGroup() treats both the same, but the distinction
          // stays visible in logs/DB for anyone auditing coverage).
          age_group: cached.age_group ?? null,
          age_group_confidence: cached.age_group_confidence ?? null,
          /* Carried through so the duplicate-front veto works on a CACHED gallery too,
             not only on the one visit that classified it. `?? null` preserves the
             abstain-on-absent contract for pre-v12 rows. */
          text_ocr: cached.text_ocr ?? null,
          is_true_back_view: cached.is_true_back_view ?? null,
          /* undefined, NOT false, on a pre-v12 row - back_is_plain requires an explicit
             false and must never read a missing column as "no graphic". */
          has_graphic: typeof cached.has_graphic === "boolean" ? cached.has_graphic : undefined,
          primary_color_hex: cached.primary_color_hex ?? null,
          cached: true,
        });
        continue;
      }
      const rec = await classifyFrontBackDetailed(url);
      // Persist the model's own verdict, `uncertain` included - collapsing it to
      // "front" in the cache is what made an ambiguous rear photo permanently
      // invisible to every later visitor. The CHECK constraint in v5 only allows
      // front|back, so an uncertain row is stored as front and flagged via source.
      await saveClassification(
        url,
        rec.view === "back" ? "back" : "front",
        {
          confidence: rec.confidence, source: rec.view === "uncertain" ? "uncertain" : "gemini", cue: rec.cue,
          ageGroup: rec.age_group, ageGroupConfidence: rec.age_group_confidence,
          textOcr: rec.text_ocr, isTrueBackView: rec.is_true_back_view, primaryColorHex: rec.primary_color_hex,
          hasGraphic: rec.has_graphic,
          /* A non-answer is not a verdict of this version: left un-versioned (stale), it is asked again (THE WHOLE REPLY). */
          classifierVersion: rec.unparseable ? null : CLASSIFIER_PROMPT_VERSION,
          /* Rides along on this row's write rather than a separate upsert - this call
             already satisfies garment_cache.classification's NOT NULL constraint, which
             a size_run_type-only write to a brand-new row cannot (see
             getCachedSizeRunType()'s comment). Harmless to repeat per photo: every row
             for this product gets the same value, and reads go through product_url. */
          productUrl: productUrl || undefined,
          sizeRunType: scrapedSizeRunType || undefined,
        }
      );
      classifiedHere.add(canonicalImageUrl(url));
      records.push({ ...rec, source: rec.view === "uncertain" ? "uncertain" : "gemini" });
      await new Promise((r) => setTimeout(r, 1100)); // stay under Gemini's 60 RPM
    } catch (err) {
      if (err?.rateLimited) rateLimited++;
      console.error(`[classify-images] ${err?.rateLimited ? "RATE LIMITED" : "failed"} for ${url}:`, err?.message || err);
      // NOT cached, and explicitly marked a fallback - this is a default, not a verdict.
      records.push({ view: "uncertain", confidence: 0, source: "fallback", cue: err?.message || "error", age_group: "uncertain", age_group_confidence: 0, text_ocr: null, is_true_back_view: false, primary_color_hex: null });
    }
  }

  const views = resolveGarmentViews({ images: uniqueUrls, records, scrapedFront, scrapedBack });
  const ageGroupResult = resolveAgeGroup({ images: uniqueUrls, records, front: views.front });

  /* THIS visit's own scrape wins when it read one; only consult the cache (a previous
     visit's scrape, learned on the same product_url) when it did not - never let a
     stale cached verdict override live evidence the page just gave us. Cheap and
     synchronous-enough: one indexed lookup, only reached when the client sent nothing. */
  let sizeRunType = scrapedSizeRunType;
  let sizeRunTypeSource = scrapedSizeRunType ? "scrape" : "none";
  if (!sizeRunType && productUrl) {
    try {
      const cachedType = await getCachedSizeRunType(productUrl);
      if (cachedType) { sizeRunType = cachedType; sizeRunTypeSource = "cache"; }
    } catch (e) {
      console.warn("[classify-images] size-run-type cache lookup failed:", e?.message || e);
    }
  }

  /* Nothing found on THIS page visit, but the cache may already know this product's
     rear photo from a previous visit or a scanner crawl - a lazy gallery that failed
     to expose slide 2 today does not mean the back does not exist. Queried per product
     and deduplicated by canonical URL (getProductViews), so it cannot resurrect one of
     the duplicate rows that caused the conflict in the first place. Cheaper and more
     accurate than generating a rear, so it is tried first. */
  if (!views.back && req.body?.page_url) {
    const known = await getProductViews(req.body.page_url);
    if (known.back && !sameImage(known.back, views.front)) {
      views.back = known.back;
      views.back_source = "cache";
      console.log("[classify-images] back recovered from garment_cache for this product:",
        String(known.back).slice(0, 120));
    }
  }

  /* Single-image fallback: no rear photo anywhere in the gallery → generate one from
     the front so the shopper still gets a real rear reference when they turn around
     (see synthesizeBackView). Opt-in per request; never replaces a real back. */
  /* REACHED BY REJECTION TOO, not only by absence. validateBackCandidate() vetoing a
     duplicate leaves views.back empty, so a gallery that shipped the front twice now
     lands HERE - a generated rear built by stripping the front's graphic - instead of
     going live with the front bound as the back. That redirect is the point of the
     veto: the shopper gets a plain back rather than the chest logo on their spine. */
  if (!views.back && wantSynth && views.front) {
    const synth = await synthesizeBackView(views.front, { primaryColorHex: views.front_color_hex });
    if (synth) { views.back = synth; views.back_source = "synthetic"; }
  }

  /* ── IS THE RESOLVED BACK PLAIN? - "Decart drew scrambled graphics on my back" ─────
     THE BUG THIS CLOSES lives in the fitting room's prompt, but only this endpoint has
     the evidence to close it. BACK_CATEGORY_ANCHOR ends with "Precisely lock the rear
     print, logos, and back seams" on EVERY back render. On a garment whose back is blank
     that sentence asserts a print and logos that do not exist - and Decart's set() has no
     negative_prompt, so "print" and "logos" ship as POSITIVE tokens the sampler steers
     toward. The model is being instructed to invent rear graphics. That is the same
     mechanism CATEGORY_ANCHOR.top records for the word "shirt" and that PLAIN_TEE_ANCHOR
     fixed on the FRONT, reached from the back.

     Answering it needs data the room does not have, so it is computed here and sent:
       true  - POSITIVE evidence the rear is blank. Either the rear was GENERATED (the
               synthesis prompt explicitly reconstructs unbroken fabric and forbids
               carrying the front graphic over), or the classifier transcribed the real
               rear photo and found no lettering at all.
       false - the classifier read lettering on the back; it genuinely has a rear print.
       null  - nobody looked (no back, a pre-v12 cache row, a rate-limited fallback).

     null IS NOT false, and the room treats only `true` as licence to switch anchors.
     Guessing "plain" on a garment with a real back print would suppress the one graphic
     the shopper turned around to see - the print-less-back bug, inverted. Abstention
     keeps today's wording (CLAUDE.md 2.5). */
  /* ⚠ THIS USED TO READ text_ocr, AND THAT WAS A BUG THAT ERASED ARTWORK.
     It computed `back_is_plain = backRec.text_ocr.trim() === ""`. text_ocr transcribes
     LETTERING; it says nothing about whether the side carries a graphic. A rear panel
     with a large PHOTOGRAPHIC print and no legible words transcribes to "" - so the back
     was declared plain, the room selected PLAIN_BACK_ANCHOR ("The rear panel is smooth
     unbroken fabric"), and Decart was instructed to render a blank back over a reference
     that plainly had a mountain print on it. Reported live: the shopper turned 180 and
     got a generic plain back.

     The question is now asked directly. has_graphic is a separate verdict from the same
     Gemini call, and the two are EXPECTED to disagree on exactly this case: a photo print
     with no words is has_graphic=true, text_ocr="". Never infer one from the other. */
  const _backIdx = views.back ? uniqueUrls.findIndex((u) => sameImage(u, views.back)) : -1;
  const back_is_plain = resolveBackIsPlain({
    back: views.back,
    back_source: views.back_source,
    backRecord: _backIdx !== -1 ? records[_backIdx] : null,
  });

  const uncertainCount = records.filter((r) => r.view === "uncertain").length;
  console.log(
    `[classify-images] ${uniqueUrls.length} image(s) · back_source=${views.back_source} · ` +
    `uncertain=${uncertainCount}${rateLimited ? ` · rate-limited=${rateLimited}` : ""}` +
    (req.body?.page_url ? ` · ${String(req.body.page_url).slice(0, 120)}` : "")
  );
  if (views.back_source === "none") {
    console.warn("[classify-images] NO BACK VIEW resolved - the try-on will run front-only. " +
      `front=${String(views.front).slice(0, 120)}`);
  }

  res.json({
    // Legacy contract: front|back only, one per input URL, in order. `uncertain`
    // collapses to "front" HERE, at the boundary, so older widget builds are unaffected.
    results: records.map((r) => (r.view === "back" ? "back" : "front")),
    front_image_url: views.front,
    back_image_url: views.back,
    back_source: views.back_source,
    uncertain_count: uncertainCount,
    // Per-PRODUCT kids/adult verdict (resolveAgeGroup) - "uncertain" when no image
    // in the gallery gave a confident answer. NOT yet used to pick a size chart
    // anywhere downstream; this is plumbing only, consumed by callers that choose to.
    age_group: ageGroupResult.age_group,
    age_group_confidence: ageGroupResult.age_group_confidence,
    /* Numeric-vs-alphabetic size-run verdict for this product - THIS visit's own
       scrape when it read one, else a cache hit from a previous visit's scrape (see
       getCachedSizeRunType()), else null when neither has an answer. The client
       (pear-widget.js) already prefers its own live scrape over this echo when both
       exist; this only matters on the visit that scraped nothing. */
    size_run_type: sizeRunType || null,
    size_run_type_source: sizeRunTypeSource,
    /* The garment's sampled main-fabric colour, from the FRONT photo's record. Plumbing
       only at this tier - synthesizeBackView() is its one consumer today. Exposed rather
       than kept internal because a colour pop between the front and rear asset is the
       failure it exists to prevent, and a caller that can read the value can log it. */
    primary_color_hex: views.front_color_hex,
    /* The FRONT photo's garment lettering, for the room's P.CORE identity lock. "" is a
       real answer ("looked, the garment is plain") and is sent as "" rather than omitted,
       so the room can tell it apart from an older server build that sends nothing. */
    front_text_ocr: views.front_text_ocr ?? "",
    /* true = the rear is positively known blank (generated, or transcribed as empty);
       false = it carries a real rear print; null = nobody looked. The room switches to
       its plain-back anchor ONLY on true - see the computation above for why null must
       not collapse to either side. */
    back_is_plain,
  });
});

/* POST /api/classify-garment   -   TIER 2 of the garment category resolver.
   Request:  { title: string }
   Response: { category: "top"|"bottom"|"unknown", source: "gemini"|"unconfigured"|"error" }

   THE TIER BELOW THIS ONE ANSWERS ALMOST EVERYTHING. app.js classifies titles by Hebrew
   stem and English word boundary and only calls here when that ABSTAINS - an unreadable
   title ("FOX Essentials 2024"), or one naming both regions at once. So this is a
   low-volume endpoint by construction, and it must stay that way: it exists because the
   keyword tier's honest "I don't know" needs somewhere to go, not as the primary path.

   IT NEVER RETURNS A 5xx FOR A CLASSIFICATION IT CANNOT MAKE. "unknown" is a first-class
   answer here, and the client treats it exactly like a timeout - fall back to tier 1's
   default. An error status would turn a refinement that was always optional into a
   console error on a working try-on, which is how the /api/classify-images path learned
   to record a fallback rather than fail a batch. Same reasoning, same shape.

   TEXT ONLY, DELIBERATELY. Classifying the product IMAGE would be more accurate and is
   what /api/classify-images already does for front/back - but that call is measured at
   ~2.5s warm and ~27s cold, and this one sits on the path to go-live behind a 2.5s client
   timeout. A title is one short string, so this stays a fast text call. */
/* GET /api/garment-category?image_url=... -> { garment_category, source, cached }

   WHICH BODY REGION IS THIS GARMENT WORN ON, answered from the PHOTOGRAPH.

   THE BUG THIS CLOSES: "the size calculator recommends L for a pair of jeans." The
   fitting room decides between a WAIST chart and the chest-banded letter chart from
   two free, synchronous signals - the product size run and the title (isPantsProduct()
   in fitting-room/app.js). Both abstain on real storefronts more often than they
   should: a size picker rendered in JavaScript scrapes to nothing, and a title like
   "STRAIGHT BASIC" or "LOOSE" names a CUT and a FIT with no garment noun in it. When
   the text says nothing, the photograph still does. This is tier 3.

   NOT THE SAME QUESTION AS /api/classify-garment BESIDE IT. That one reads a TITLE,
   so it is blind in exactly the case this exists for. This one reads the IMAGE.

   CACHE-FIRST, and a NULL column is a cache MISS, not a verdict. A photo is classified
   once, ever, across every shopper and every session. archive/supabase_setup_v13.sql
   spells out why NULL must never be backfilled with a default: "unknown" is a real
   verdict and is served from cache like any other, so backfilling it would freeze every
   un-classified row as permanently un-askable.

   NEVER 5xx ON A CLASSIFICATION IT CANNOT MAKE. An unconfigured key, a database that is
   not wired up, an unreadable image - all answer 200 with garment_category "unknown"
   and a `source` saying why, because the client treats this as an ENHANCEMENT and falls
   back to the tiers it already has. Making a shopper wait on (or fail over) a size
   recommendation is a worse bug than the one this closes - CLAUDE.md §2.5. */
app.get("/api/garment-category", classifyLimiter, brands.guard("garment_category"), async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  const imageUrl = typeof req.query?.image_url === "string" ? req.query.image_url.trim() : "";
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
    return res.status(400).json({
      error: "missing_image_url",
      message: "image_url: an http(s) URL is required.",
    });
  }

  /* Read the whole cached row, not just the category: if the photo is already known
     we need its EXISTING front/back verdict to write the category back without
     inventing one. garment_cache.classification is NOT NULL (archive/supabase_setup.sql),
     and a fabricated "front" is precisely the default-that-reads-as-a-verdict this
     table's v8 migration exists to make visible. */
  let cached = null;
  try {
    cached = await getCachedClassificationDetailed(imageUrl);
  } catch (e) {
    console.warn("[garment-category] cache read failed:", e?.message || e);
  }

  if (cached && typeof cached.garment_category === "string" && cached.garment_category) {
    console.log(`[garment-category] cache HIT ${cached.garment_category} for ${imageUrl.slice(0, 120)}`);
    return res.json({ garment_category: cached.garment_category, source: "cache", cached: true });
  }

  if (!GEMINI_API_KEY) {
    // Soft, not 503 - the client's size-run and title tiers are already a usable answer.
    return res.json({ garment_category: "unknown", source: "unconfigured", cached: false });
  }

  let verdict;
  try {
    verdict = await classifyGarmentFull(imageUrl, GEMINI_API_KEY);
  } catch (e) {
    /* Only a 429 reaches here (lib/garment-category.js swallows every other failure).
       It is NOT persisted and NOT reported as a verdict: writing "unknown" for a photo
       nobody ever got to ask about would stop this endpoint re-asking it forever. */
    if (e?.rateLimited) {
      console.warn("[garment-category] rate limited - not caching:", imageUrl.slice(0, 120));
      return res.json({ garment_category: "unknown", source: "rate_limited", cached: false });
    }
    console.warn("[garment-category] classification failed:", e?.message || e);
    return res.json({ garment_category: "unknown", source: "error", cached: false });
  }

  /* PERSIST ONLY A REAL VERDICT. source !== "gemini" means an unreadable image or an
     HTTP error, i.e. nobody looked - same rule as the rate-limit branch above. */
  if (verdict.source === "gemini" && supabase) {
    if (cached) {
      /* Known photo: re-upsert its own row with its EXISTING front/back verdict and
         provenance intact, adding only the category. Everything below is read back off
         the row rather than re-derived, so this write cannot move a front/back verdict. */
      await saveClassification(imageUrl, cached.classification, {
        confidence: cached.confidence,
        source: cached.source || "gemini",
        cue: cached.cue,
        ageGroup: cached.age_group,
        ageGroupConfidence: cached.age_group_confidence,
        textOcr: cached.text_ocr,
        isTrueBackView: cached.is_true_back_view,
        hasGraphic: cached.has_graphic,
        primaryColorHex: cached.primary_color_hex,
        classifierVersion: cached.classifier_version,
        garmentCategory: verdict.garment_category,
      });
    } else {
      /* UNKNOWN PHOTO. There is no row, and one cannot be inserted without a front/back
         value. Rather than default it, ask - classifyFrontBackDetailed() is the same call
         /api/classify-images would have made for this photo anyway, so the row this
         creates is a genuine verdict with real provenance rather than a placeholder.
         Costs a second Gemini call exactly once per never-before-seen photograph; every
         later visit is the cache HIT above. A failure here does NOT fail the request:
         the category is still returned, just uncached, and the next visit re-asks. */
      try {
        const detail = await classifyFrontBackDetailed(imageUrl);
        await saveClassification(imageUrl, detail.view === "back" ? "back" : "front", {
          confidence: detail.confidence,
          source: detail.view === "uncertain" ? "uncertain" : "gemini",
          cue: detail.cue,
          ageGroup: detail.age_group,
          ageGroupConfidence: detail.age_group_confidence,
          textOcr: detail.text_ocr,
          isTrueBackView: detail.is_true_back_view,
          hasGraphic: detail.has_graphic,
          primaryColorHex: detail.primary_color_hex,
          classifierVersion: detail.unparseable ? null : CLASSIFIER_PROMPT_VERSION,
          garmentCategory: verdict.garment_category,
        });
      } catch (e) {
        console.warn("[garment-category] could not create a cache row (category still served):",
                     e?.message || e);
      }
    }
  }

  console.log(`[garment-category] ${verdict.garment_category} (conf ${verdict.confidence}` +
              `${verdict.cue ? ", " + verdict.cue : ""}) for ${imageUrl.slice(0, 120)}`);
  /* NO VENDOR WORD IN THE ANSWER (2026-11-01, §2.24/§7.18): the verdict's own source is "gemini" - kept for the cache row's
     provenance - and it went to the page as-is: the rig's Network audit found it in DevTools. The page reads "ai". */
  return res.json({
    garment_category: verdict.garment_category,
    source: verdict.source === "gemini" ? "ai" : verdict.source,
    cached: false,
  });
});

/* GET /api/garment-box?image_url=…&region=top|bottom&v=N
     -> { band: {y0,y1,x0,x1} | null, reason, source, v }

   THE REFERENCE MASK'S BAND (2026-10-08). A store photo worn by a model carries the model, and the
   render engine can draw him: the rear photo's man - head, arms, jeans - replaced the shopper for
   ~1.4s of a back view (lib/garment-box.js has the report). The room paints the rear photo above the
   collar and below the hem with its own backdrop before sending it - but it must not find the
   garment itself (a second pose model in the browser doubled the GPU work and was reverted,
   CLAUDE.md §2.15), so it asks here. `band: null` always means "send the photo as it is".

   Cached twice, because the same photo is asked for by every shopper of that product: in this
   instance's memory, and at the CDN (s-maxage) - a verdict only, never an error or a throttle,
   so a transient failure is re-asked on the next visit instead of pinned for a month. One model
   call per photo, ever; the room asks while the shopper is still choosing and never waits long. */
const _garmentBoxMemo = new Map();   // `${canonical}|${region}` -> { at, body }
const GARMENT_BOX_MEMO_MS = 24 * 60 * 60 * 1000;
const GARMENT_BOX_MEMO_MAX = 500;

app.get("/api/garment-box", classifyLimiter, brands.guard("garment_box"), async (req, res) => {
  const imageUrl = typeof req.query?.image_url === "string" ? req.query.image_url.trim() : "";
  const region = req.query?.region === "bottom" ? "bottom" : "top";
  if (!imageUrl || imageUrl.length > 2048 || !/^https?:\/\//i.test(imageUrl)) {
    return res.status(400).json({ error: "missing_image_url", message: "image_url: an http(s) URL is required." });
  }
  /* A photo on a public CDN, never this server's own network: the fetch below runs server-side. */
  let parsed = null;
  try { parsed = new URL(imageUrl); } catch (_) { /* rejected below */ }
  if (!parsed || !isProxyHostAllowed(parsed.hostname, parsed.protocol)) {
    return res.status(400).json({ error: "bad_image_url", message: "image_url must be a public image." });
  }

  /* The rule's version is part of the key: a v1 answer is never served for a v2 question (GARMENT_BOX_VERSION). */
  const key = `${GARMENT_BOX_VERSION}|${canonicalImageUrl(imageUrl) || imageUrl}|${region}`;
  const hit = _garmentBoxMemo.get(key);
  if (hit && Date.now() - hit.at < GARMENT_BOX_MEMO_MS) {
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=2592000");
    return res.json({ ...hit.body, cached: true });
  }

  let out;
  try {
    out = await detectGarmentBand(imageUrl, region, GEMINI_API_KEY);
  } catch (e) {
    /* Only a 429 reaches here. Not cached anywhere - the next visit asks again. */
    res.setHeader("Cache-Control", "no-store");
    return res.json({ band: null, reason: "rate-limited", source: "rate_limited", v: GARMENT_BOX_VERSION });
  }
  /* The model's own box(es), numbers only - what decided the band, readable without the server's logs. */
  const body = { band: out.band, reason: out.reason, source: out.source, v: GARMENT_BOX_VERSION,
    ...(out.raw ? { raw: out.raw } : {}), ...(out.both ? { both: out.both } : {}) };
  if (out.source === "ai") {
    _garmentBoxMemo.set(key, { at: Date.now(), body });
    if (_garmentBoxMemo.size > GARMENT_BOX_MEMO_MAX) _garmentBoxMemo.delete(_garmentBoxMemo.keys().next().value);
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=2592000");
  } else {
    res.setHeader("Cache-Control", "no-store");
  }
  console.log(`[garment-box] ${region} ${out.band ? "band " + JSON.stringify(out.band) : "whole (" + out.reason + ")"}` +
    ` raw ${JSON.stringify(out.raw || null)} [${out.source}] ${imageUrl.slice(0, 120)}`);
  return res.json(body);
});

/* GET /api/garment-fit?image_url=…&v=N
     -> { fit: { cut, hem } | null, reason, view, source, v }

   THE FIT READ FROM THE PHOTO (2026-11-11, CLAUDE.md §7.25). How a top sits on the store's own model - its cut and where
   its hem ends - for the prompt's fit sentence (lib/prompts.js). The room asks for the product's gallery photos in a TEST
   session; `fit: null` means "this photo says nothing" (a packshot, a close-up, an unsure answer) and the prompt keeps the
   table's sentence. Cached like /api/garment-box: a verdict in this instance's memory and at the CDN, never an error. */
const _garmentFitMemo = new Map();   // `${version}|${canonical}` -> { at, body }

app.get("/api/garment-fit", classifyLimiter, brands.guard("garment_fit"), async (req, res) => {
  const imageUrl = typeof req.query?.image_url === "string" ? req.query.image_url.trim() : "";
  if (!imageUrl || imageUrl.length > 2048 || !/^https?:\/\//i.test(imageUrl)) {
    return res.status(400).json({ error: "missing_image_url", message: "image_url: an http(s) URL is required." });
  }
  /* A photo on a public CDN, never this server's own network: the fetch below runs server-side. */
  let parsed = null;
  try { parsed = new URL(imageUrl); } catch (_) { /* rejected below */ }
  if (!parsed || !isProxyHostAllowed(parsed.hostname, parsed.protocol)) {
    return res.status(400).json({ error: "bad_image_url", message: "image_url must be a public image." });
  }
  const key = `${GARMENT_FIT_VERSION}|${canonicalImageUrl(imageUrl) || imageUrl}`;
  const hit = _garmentFitMemo.get(key);
  if (hit && Date.now() - hit.at < GARMENT_BOX_MEMO_MS) {
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=2592000");
    return res.json({ ...hit.body, cached: true });
  }
  let out;
  try {
    out = await detectGarmentFit(imageUrl, GEMINI_API_KEY);
  } catch (e) {
    /* Only a 429 reaches here. Not cached anywhere - the next visit asks again. */
    res.setHeader("Cache-Control", "no-store");
    return res.json({ fit: null, reason: "rate-limited", view: null, source: "rate_limited", v: GARMENT_FIT_VERSION });
  }
  const body = { fit: out.fit, reason: out.reason, view: out.view, source: out.source, v: GARMENT_FIT_VERSION };
  if (out.source === "ai") {
    _garmentFitMemo.set(key, { at: Date.now(), body });
    if (_garmentFitMemo.size > GARMENT_BOX_MEMO_MAX) _garmentFitMemo.delete(_garmentFitMemo.keys().next().value);
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=2592000");
  } else {
    res.setHeader("Cache-Control", "no-store");
  }
  console.log(`[garment-fit] ${out.fit ? JSON.stringify(out.fit) : "none (" + out.reason + ")"} view ${out.view} [${out.source}] ${imageUrl.slice(0, 120)}`);
  return res.json(body);
});

app.post("/api/classify-garment", classifyLimiter, brands.guard("classify_garment"), async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 300) : "";
  if (!title) {
    return res.status(400).json({ error: "missing_title", message: "title: string is required." });
  }
  if (!GEMINI_API_KEY) {
    // Soft, not 503: the client's tier-1 default is already a usable answer.
    return res.json({ category: "unknown", source: "unconfigured" });
  }

  try {
    const resp = await fetch(GEMINI_CLASSIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text:
          "You classify a single clothing product by the body region it is worn on. " +
          "Answer 'bottom' for anything worn on the lower body (trousers, jeans, shorts, " +
          "bermuda, skirts, leggings). Answer 'top' for anything worn on the upper body " +
          "(shirts, t-shirts, sweaters, hoodies, jackets, coats). " +
          "Titles are often Hebrew; Hebrew inflects by suffix, so match the word stem " +
          "(מכנס covers מכנסי and מכנסיים; חולצ covers חולצה and חולצת). " +
          "If the item covers both regions (a dress, a jumpsuit, a full set) or the title " +
          "genuinely does not identify a garment, answer 'unknown'. Never guess." }] },
        contents: [{ parts: [{ text: `Product title: ${title}` }] }],
        generationConfig: {
          // Deterministic, for the same reason classifyFrontBackDetailed() is: the same
          // product must not classify differently between two sessions.
          temperature: 0,
          maxOutputTokens: MODEL_REPLY_MAX_TOKENS,   // A BOUNDED ANSWER (lib/model-reply.js)
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: { category: { type: "STRING", enum: ["top", "bottom", "unknown"] } },
            required: ["category"],
          },
        },
      }),
    });
    if (!resp.ok) {
      console.warn(`[classify-garment] Gemini HTTP ${resp.status} for "${title}"`);
      return res.json({ category: "unknown", source: "error" });
    }
    const data = await resp.json();
    /* THE WHOLE REPLY (lib/model-reply.js): every part, not parts[0]; a reply that does not parse is "unknown", as before. */
    const category = parseGeminiJson(geminiReplyText(data), { required: ["category"] })?.category;
    const ok = category === "top" || category === "bottom";
    console.log(`[classify-garment] "${title}" → ${ok ? category : "unknown"}`);
    return res.json({ category: ok ? category : "unknown", source: "ai" });
  } catch (e) {
    console.warn("[classify-garment] failed:", e?.message || e);
    return res.json({ category: "unknown", source: "error" });
  }
});

/* POST /api/store-catalog - { domain, type } → { items: [{ image_url, classification }] }
   Backs "Complete the Look" for a widget/store session (see fetchStoreLookItems in
   fitting-room/app.js): recommends garments already cached for the SAME store domain
   instead of the hardcoded demo PEAR_CATALOG - a real shopper should never be shown
   stock photos of unrelated merchandise. `type` is accepted but NOT filtered on here:
   garment_cache's `classification` column is front|back (see classifyFrontBack above),
   not a garment category, so the client filters these same rows by category itself
   via guessTypeFromUrl(). No cached rows yet for a domain → an empty list, which the
   client treats as "hide the section" rather than falling back to the demo catalog. */
app.post("/api/store-catalog", storeCatalogLimiter, async (req, res) => {
  const domain = typeof req.body?.domain === "string" ? req.body.domain.trim() : "";
  if (!domain) {
    return res.status(400).json({ error: "missing_domain", message: "domain is required." });
  }
  if (!supabase) {
    return res.json({ items: [] });   // DB not configured - empty result, not an error the caller must handle
  }
  try {
    const { data, error } = await supabase
      .from("garment_cache")
      .select("image_url, classification")
      .ilike("image_url", `%${domain}%`)
      .limit(8);
    if (error) throw error;
    res.json({ items: data || [] });
  } catch (err) {
    console.error("[store-catalog] query failed:", err?.message || err);
    res.status(500).json({ error: "query_failed", message: err?.message || String(err) });
  }
});

/* The store's own size guides, captured once per store by the scanner
   (`--size-charts --save`, table from archive/supabase_setup_v15.sql). The room calls
   this whenever it knows the store host; a matching chart decides the adult size when
   the body places clearly on it, else it is the fine-tune overlay (CLAUDE.md §2.5b as
   changed 2026-10-03). It never reaches the height/weight kernel. Clamps are re-applied
   on every read and every failure answers an empty list - see lib/store-size-charts.js. */
app.get("/api/store-size-chart", storeCatalogLimiter, makeStoreSizeChartHandler(() => supabase));

app.all("/api/*", (req, res) => {
  // Previously silent - a 404 here left zero trace in the server logs, making
  // it impossible to tell an unmatched API route from a client-side failure.
  console.warn(`[api] 404 - no route matched: ${req.method} ${req.originalUrl}`);
  res.status(404).json({ error: "not_found", message: `No API route for ${req.method} ${req.path}` });
});

/* BRAND_ENFORCE=on: the page opens only with a store's valid pass (lib/brands.js page()). The
   support view is behind its own secret; its costly calls still need a pass.
   On the whole directory, not on the route below: the static hosting further down also finds
   index.html under other spellings (//index.html, %69ndex.html, /index). Only a request for one
   of the page's files goes past it. */
const ROOM_ASSET = /\.(m?js|css|svg|png|jpe?g|webp|gif|ico|mp4|wasm)$/i;
app.use("/fitting-room", (req, res, next) => {
  let file = "";
  try { file = decodeURIComponent(req.path); } catch { /* not a file of ours */ }
  /* passkey.html: the small window Safari needs to add a passkey. It does nothing unless our own room opened it. */
  if (ROOM_ASSET.test(file) || file === "/passkey.html" || isDebugToken(req.query.pear_debug)) return next();
  return brands.page(req, res, next);
});

/* ── Public roots: the shipped build, or the source ─────────────────────────
   Everything from here to the "Start (local only" banner decides what a browser can
   download, and test/static-allowlist.test.mjs runs it as one block with only
   app/express/path/fs/crypto/__dirname/process in scope (CLAUDE.md §2.6, §2.10).

   PRODUCTION SERVES dist/ (scripts/build.mjs): minified, comments and log narration
   stripped, the mock harness and debug hooks folded away, the SDK same-origin. That
   is the whole point of the build - the source spelled out every sizing rule, prompt
   clause and heuristic, with the reasoning, to anyone with DevTools. On Vercel dist/
   is produced by the vercel-build script; locally PEAR_SERVE_DIST=1 opts in after
   `npm run build`, and PEAR_SERVE_DIST=0 forces source anywhere.

   A MISSING dist/ WHERE ONE WAS EXPECTED SERVES SOURCE, LOUDLY. Refusing to serve would
   take the fitting room down for every shopper over a build hiccup; serving source is the
   pre-build behaviour and keeps them trying on. The error line is the tripwire.

   SUPPORT VIEW: /fitting-room/?pear_debug=<PEAR_DEBUG_TOKEN> serves the SOURCE room -
   every [PEAR] log line and window.__pearDebug* hook - so the "[PEAR] console is the
   debugging contract with live merchants" rule (CLAUDE.md §6) survives the build. Off
   unless PEAR_DEBUG_TOKEN is set, and set to at least 16 characters; compared in
   constant time. Hand the link to whoever is debugging, never publish it. */
const SRC_ROOT   = __dirname;
const DIST_ROOT  = path.join(__dirname, "dist");
const DIST_BUILT = fs.existsSync(path.join(DIST_ROOT, "fitting-room", "app.js"));
const WANT_DIST  = process.env.PEAR_SERVE_DIST === "1" ||
                   (!!process.env.VERCEL && process.env.PEAR_SERVE_DIST !== "0");
const SERVE_DIST = WANT_DIST && DIST_BUILT;
if (WANT_DIST && !DIST_BUILT) {
  console.error("[PEAR] ✖ dist/ is missing - serving the unminified SOURCE to shoppers. " +
    "Run `npm run build` (on Vercel: the vercel-build script) before deploying.");
}
const CODE_ROOT = SERVE_DIST ? DIST_ROOT : SRC_ROOT;

/* The orientation link for the SUPPORT VIEW (CLAUDE.md §2.14). The built room has the Worker's
   URL baked in by scripts/build.mjs; the source room the support view serves has no build
   step, so without this it would look for /orient on its own origin - which Vercel cannot
   serve - and every turn would stay on the front view in exactly the view used to debug
   turns. Same env var, same wss://-only rule as the build, and nothing that could close the
   <script> it is written into. */
const PEAR_ORIENT_URL = (() => {
  const u = String(process.env.PEAR_ORIENT_URL || "").trim();
  return /^wss:\/\/[^\s/?#"'<>\\]+(\/[^\s?#"'<>\\]*)?$/.test(u) ? u : "";
})();

const PEAR_DEBUG_TOKEN = String(process.env.PEAR_DEBUG_TOKEN || "");
function isDebugToken(candidate) {
  if (PEAR_DEBUG_TOKEN.length < 16 || typeof candidate !== "string") return false;
  const a = Buffer.from(candidate), b = Buffer.from(PEAR_DEBUG_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ── Embeddable widget (pear-widget.js) ────────────────────────────────────
   Served with an explicit route so it carries CORS + cache headers - stores
   embed it with a plain <script src> from any origin. */
app.get("/widget/pear-widget.js", (req, res) => {
  res.setHeader("Content-Type", "application/javascript");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.sendFile(path.join(CODE_ROOT, "widget/pear-widget.js"));
});

/* Store-integration guide (widget/pear-widget-guide.html). */
app.get("/widget/guide", (req, res) => {
  res.sendFile(path.join(CODE_ROOT, "widget/pear-widget-guide.html"));
});

/* Root redirect - index.html no longer exists, so send visitors straight to the
   fitting room instead of falling through to a 404. Registered before the static
   middleware so it takes priority over any static-file resolution for "/". */
app.get("/", (req, res) => {
  res.redirect("/fitting-room/");
});

/* ── Fitting room entry page (fitting-room/index.html) ───────────────────────
   Dynamic handler (not a plain sendFile) so the page's default language can be
   set server-side, before first paint, from the visitor's geo instead of
   flashing the wrong language and correcting client-side. Registered before the
   static middleware so it takes priority over static-file resolution.

   The file is cached in memory ONLY on Vercel (process.env.VERCEL) - each
   deployment there ships a fresh function bundle, so a warm serverless
   instance can never be holding an HTML edit that isn't live yet. Locally,
   `node --watch server.js` only restarts on changes to files in the
   require/import graph - it does NOT see this fs.readFileSync, so caching
   here in dev meant every index.html edit needed a manual server restart to
   show up, and silently kept serving stale markup (missing DOM ids, old
   button structure, etc.) until you noticed. Always re-read from disk
   outside Vercel instead - it's one small file, on a page load, not a hot
   path. */
let fittingRoomHtmlCache = null;
function getFittingRoomHtml() {
  const file = path.join(CODE_ROOT, "fitting-room/index.html");
  if (!process.env.VERCEL) {
    return fs.readFileSync(file, "utf8");
  }
  if (fittingRoomHtmlCache === null) {
    fittingRoomHtmlCache = fs.readFileSync(file, "utf8");
  }
  return fittingRoomHtmlCache;
}
/* The support view's page: the SOURCE index.html, with every relative script/stylesheet
   pointed at /__src/<token>/fitting-room/ so the whole room - and the modules app.js
   imports relative to itself - load unbuilt. Attributes are rewritten rather than a
   <base> injected, because <base> also re-targets in-page "#" links into navigations. */
function debugFittingRoomHtml() {
  const prefix = `/__src/${PEAR_DEBUG_TOKEN}/fitting-room/`;
  return fs.readFileSync(path.join(SRC_ROOT, "fitting-room/index.html"), "utf8")
    .replace(/\b(src|href)="(?![a-z]+:|\/|#)([^"]+\.(?:m?js|css)(?:\?[^"]*)?)"/gi, `$1="${prefix}$2"`);
}
app.get(["/fitting-room", "/fitting-room/", "/fitting-room/index.html"], (req, res) => {
  // x-vercel-ip-country is set by Vercel's edge network from the client's IP; it's
  // simply absent when running locally or behind a different host - that (and
  // every country other than Israel) defaults to English.
  const country = String(req.headers["x-vercel-ip-country"] || "").toUpperCase();
  const lang = country === "IL" ? "he" : "en";
  const debug = isDebugToken(req.query.pear_debug);
  const orient = debug && PEAR_ORIENT_URL ? `<script>window.PEAR_ORIENT_URL=${JSON.stringify(PEAR_ORIENT_URL)}</script>` : "";
  const html = (debug ? debugFittingRoomHtml() : getFittingRoomHtml()).replace(
    "<head>",
    `<head>\n    <script>window.__PEAR_DEFAULT_LANG__="${lang}"</script>${orient}`
  );
  if (debug) console.log("[PEAR] support view: serving the SOURCE fitting room (?pear_debug)");
  res.setHeader("Content-Type", "text/html; charset=UTF-8");
  res.send(html);
});

/* ── Static hosting ──────────────────────────────────────────────────────── */
/* PUBLIC ALLOWLIST - the ONLY paths this server hands to a browser.

   THE BUG THIS CLOSES: this block used to be `express.static(__dirname)` plus a page
   router rooted at the repo, which served the REPOSITORY ITSELF to anyone who asked -
   /server.js, /CLAUDE.md, /package.json, /scanner/scan-store.js, /test/run.mjs and
   /docs/… all answered 200 (verified 2026-09-25 with a probe running that exact
   config). .env was refused only because `send` ignores dot-paths by default, not
   because anything here meant to refuse it. Every sizing table, prompt rule and
   classifier heuristic was one GET away, comments included.

   Everything a shopper or a store page needs lives under two directories and two
   root files. Anything else is a 404 BY CONSTRUCTION: a new file at the repo
   root is private until someone adds it here, on purpose. Never go back to serving
   __dirname "because an asset 404'd" - add that asset's directory or file instead.

   test/static-allowlist.test.mjs slices from the "Public roots" banner above to the
   "Start (local only" banner and asserts both halves: the private paths 404, the
   public ones load - from source, and from dist/ when the build is live. Keep it
   self-contained - it runs with only app/express/path/fs/crypto/__dirname/process in
   scope (CLAUDE.md §2.6). */
const PUBLIC_DIRS  = ["fitting-room", "widget"];   // lockstep: scripts/build.mjs
const PUBLIC_FILES = ["pear-logo.png", "favicon.ico"];
const STATIC_OPTS  = { extensions: ["html"], index: false };

/* CODE_FILE is what the build rewrites. With dist/ live those come ONLY from dist/ - a
   request the build did not produce (config.js and i18n.js, folded into app.js) is a 404,
   never a fall-through to the readable source. Everything else (images, video, svg) is
   not code and still comes from the source directory. */
const CODE_FILE = /\.(m?js|css|html)$/i;
/* The SDK bundle is content-hashed (rt.<12 hex>.js), so it is safe to cache for a year -
   and it must be: it is ~800 KB and the room is otherwise no-store. s-maxage lets
   Vercel's CDN hold it too, so it is not re-served by this function per visitor. */
/* rt.<hash>.js - the render SDK; pv/pl/pn.<hash>.js - the pose library and its runtime loaders (scripts/build.mjs 1b). */
const SDK_BUNDLE_FILE = /(^|[\\/])(rt|pv|pl|pn)\.[0-9a-f]{12}\.js$/;
const DIST_OPTS = {
  ...STATIC_OPTS,
  setHeaders(res, filePath) {
    if (SDK_BUNDLE_FILE.test(filePath)) {
      res.setHeader("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable");
    }
  },
};

/* Support view assets - source, behind the token, never cached. A wrong or absent token
   is the same 404 as any unknown path, so the route does not advertise itself.
   ONE STATIC ROOT PER PUBLIC DIRECTORY, never one at the repo: `send` only refuses a ".."
   that climbs OUT of its root, so a repo-rooted mount served /__src/<t>/fitting-room/../
   server.js - the source of this file - to anyone holding the token. Rooted at the
   directory, the same "../" climbs out and is refused (static-allowlist §5.18). */
const debugSources = Object.fromEntries(
  PUBLIC_DIRS.map((dir) => [dir, express.static(path.join(SRC_ROOT, dir), STATIC_OPTS)]));
app.use("/__src/:token/:dir", (req, res, next) => {
  if (!isDebugToken(req.params.token) || !Object.hasOwn(debugSources, req.params.dir)) {
    return res.status(404).json({ error: "not_found", path: req.path });
  }
  res.setHeader("Cache-Control", "no-store");
  return debugSources[req.params.dir](req, res, next);
});

/* serve-static per public directory - never the repo root */
for (const dir of PUBLIC_DIRS) {
  if (SERVE_DIST) app.use(`/${dir}`, express.static(path.join(DIST_ROOT, dir), DIST_OPTS));
  const fromSource = express.static(path.join(SRC_ROOT, dir), STATIC_OPTS);
  app.use(`/${dir}`, (req, res, next) =>
    SERVE_DIST && CODE_FILE.test(req.path) ? next() : fromSource(req, res, next));
}
for (const file of PUBLIC_FILES) {
  app.get(`/${file}`, (_req, res) => res.sendFile(path.join(SRC_ROOT, file)));
}

/* Page router - directory index and extensionless .html, INSIDE a public directory only.
   path.join() normalises "..", so every candidate is re-checked against its directory
   after joining: /widget/../server must never resolve to /server.html. */
app.use((req, res) => {
  const top = req.path.split("/")[1] || "";
  if (PUBLIC_DIRS.includes(top)) {
    const base = path.join(CODE_ROOT, top) + path.sep;
    const candidates = [
      path.join(CODE_ROOT, req.path, "index.html"),                // directory index
      path.join(CODE_ROOT, req.path.replace(/\/$/, "") + ".html"), // extensionless → .html
    ];
    for (const file of candidates) {
      if (!file.startsWith(base)) continue;
      try {
        if (fs.statSync(file).isFile()) {
          console.log(`[page-router] ${req.method} ${req.path} → ${path.relative(SRC_ROOT, file)}`);
          return res.sendFile(file);
        }
      } catch {}
    }
  }
  console.warn(`[page-router] 404 - no public file for ${req.method} ${req.path}`);
  res.status(404).json({ error: "not_found", path: req.path });
});

/* ── Start (local only - Vercel manages its own listener) ────────────────── */
if (!process.env.VERCEL) {
  const httpServer = app.listen(PORT, () => {
    console.log("\n────────────────────────────────────────────────────────");
    console.log(`  PEAR VTON server → http://localhost:${PORT}`);
    console.log(`  Storefront  : http://localhost:${PORT}/`);
    console.log(`  Fitting room: http://localhost:${PORT}/fitting-room/   ← OPEN THIS`);
    console.log(`  Decart      : ${decart ? `SDK ready (${VTON_MODEL}, TTL ${TOKEN_TTL}s)` : "SDK not ready - will use REST fallback"}`);
    console.log(`  Key source  : ${KEY_SOURCE || "(none - set DECART_API_KEY in .env)"}`);
    console.log(`  REST order  : ${REST_ENDPOINTS.join(" → ")}`);
    if (ORIGINS_LOCKED) {
      console.log(`  Origin lock : ${ALLOWED_ORIGINS.join(", ")}`);
    } else {
      console.warn("  ⚠ CORS open : DECART_ALLOWED_ORIGINS not set - all origins allowed.");
      console.warn("    Set it in .env or Vercel env vars before going to production:");
      console.warn("    DECART_ALLOWED_ORIGINS=https://yourstore.vercel.app");
    }
    console.log("────────────────────────────────────────────────────────\n");
  });
  /* THE ORIENTATION LINK, locally. Production runs the decision engine in a Cloudflare
     Worker (PEAR_ORIENT_URL at build time - Vercel's functions cannot hold a WebSocket);
     here the same engine answers on this origin's /orient, which is where the room connects
     when no URL was built in. Loaded lazily so the Vercel bundle never needs `ws`. */
  import("./lib/orient-server.js")
    .then(({ attachOrientServer }) => { attachOrientServer(httpServer); console.log("  Orientation : ws://localhost:" + PORT + "/orient (local engine)"); })
    .catch((e) => console.warn("  ⚠ orientation link not served locally:", e?.message || e));
}

export default app;
