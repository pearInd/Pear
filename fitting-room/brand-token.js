/* =============================================================================
   PEAR - the store's brand token on the room's costly calls (CLAUDE.md §2.47)
   -----------------------------------------------------------------------------
   The widget opens the room with ?pear_brand=<token> (signed by our server for this
   store, about 30 minutes). Every call to a guarded route carries it as X-Pear-Brand;
   lib/brands.js on the server reads it. The room does not check it - it only carries it.

   ONE PLACE, NOT NINE: the calls live in nine spots of app.js, several inside blocks the
   tests slice out and run alone (CLAUDE.md §2.6), so the header is added here, around
   fetch, for exactly the paths below and nothing else.

   A token that is missing-but-coming (?pear_brand_pending=1) or about to run out is asked
   for from the widget (PEAR_BRAND_TOKEN_REQUEST) and waited for briefly. No answer: the call goes
   out as it is, and the server decides. A room opened without either parameter never waits.

   Loaded as a plain script before app.js.
   ============================================================================= */
(function () {
  "use strict";
  /* Lockstep with the brands.guard(...) routes in server.js (test/brands.test.mjs). */
  var GUARDED = ["/api/realtime-token", "/api/tryon", "/api/photo-tryon", "/api/body-estimate",
    "/api/classify-images", "/api/garment-category", "/api/garment-box", "/api/garment-fit", "/api/classify-garment"];
  var WAIT_MS = 2000, MARGIN_MS = 60 * 1000, RETRY_MS = 60 * 1000;

  var token = "", pending = false;
  try {
    var q = new URLSearchParams(location.search);
    token = q.get("pear_brand") || "";
    pending = q.get("pear_brand_pending") === "1";
  } catch (e) {}
  if (!token && !pending) return;

  /* When the token runs out, read from its own payload (v1.<payload>.<signature>). */
  function expiresAt(t) {
    try {
      return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp * 1000 || 0;
    } catch (e) { return 0; }
  }
  function fresh() { return !!token && expiresAt(token) - Date.now() > MARGIN_MS; }

  var job = null, askAgainAt = 0;
  function ask() {
    if (job) return job;
    job = new Promise(function (resolve) {
      function done() {
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        job = null;
        if (!fresh()) askAgainAt = Date.now() + RETRY_MS;   // one wait, not one per call
        resolve();
      }
      function onMessage(e) {
        if (e.source !== window.parent || !e.data || e.data.type !== "PEAR_BRAND_TOKEN") return;
        if (typeof e.data.token === "string" && e.data.token) token = e.data.token;
        done();
      }
      var timer = setTimeout(done, WAIT_MS);
      window.addEventListener("message", onMessage);
      window.parent.postMessage({ type: "PEAR_BRAND_TOKEN_REQUEST" }, "*");   // carries nothing
    });
    return job;
  }

  var realFetch = window.fetch;
  function send(self, input, init) {
    if (!token) return realFetch.call(self, input, init);
    var headers = new Headers((init && init.headers) || {});
    headers.set("X-Pear-Brand", token);
    return realFetch.call(self, input, Object.assign({}, init, { headers: headers }));
  }
  window.fetch = function (input, init) {
    var url = null;
    if (typeof input === "string" || input instanceof URL) {
      try { url = new URL(input, location.href); } catch (e) {}
    }
    if (!url || url.origin !== location.origin || GUARDED.indexOf(url.pathname) === -1) {
      return realFetch.apply(this, arguments);
    }
    if (fresh() || window.parent === window || Date.now() < askAgainAt) return send(this, input, init);
    var self = this;
    return ask().then(function () { return send(self, input, init); });
  };
})();
