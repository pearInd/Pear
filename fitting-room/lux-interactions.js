/* ============================================================================
   PEAR - the cart button, the item picture's placeholder and the touch switch
   ----------------------------------------------------------------------------
   Never touches app.js state or the session: it listens to the cart button, tells
   the host page, and shows the outcome in the room's one notification
   (window.pearToast, app.js). Honours prefers-reduced-motion.
   ============================================================================ */
(function () {
  "use strict";

  const $      = (id) => document.getElementById(id);
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  function init() {
    initCart();
    initSkeletons();
    /* iOS Safari applies :active (the buttons' press) only when a touchstart listener exists somewhere up the
       tree. An empty passive one is the documented switch: it costs nothing and never blocks scrolling. */
    document.addEventListener("touchstart", () => {}, { passive: true });
  }

  /* The page's language as i18n.js keeps it on <html lang> - this classic script imports nothing. */
  function byLang(he, en) { return document.documentElement.lang === "en" ? en : he; }

  function springToast(msg) { if (typeof window.pearToast === "function") window.pearToast(msg); }

  /* ── Add to cart: the item is identified, a dot flies from the stage to the bag, the host is told on landing ── */
  function initCart() {
    const btn   = $("addToCartBtn");
    const cart  = $("cartBtn");
    const badge = $("cartCount");
    if (!btn || !cart) return;

    let count = parseInt(localStorage.getItem("pear_cart_count") || "0", 10) || 0;
    renderBadge();

    function renderBadge() {
      if (!badge) return;
      badge.textContent = String(count);
      badge.classList.toggle("is-empty", count === 0);
    }

    function inIframe() {
      try { return window.self !== window.top; } catch (_) { return true; }
    }

    /* ── Active-garment guard ────────────────────────────────────────────────
       app.js's window.pearGetActiveGarment() returns NULL when no garment is selected -
       a correct, honest answer. The `|| {}` that used to sit here turned that null into
       an empty object, and every field below then fell back to "" - so a click with
       nothing selected posted PEAR_ADD_TO_CART with sku:"", variantId:"" to the host
       store. The host has no way to tell that apart from a real request for a product
       whose SKU it simply doesn't recognise, so it either 404s or, worse, adds the
       wrong line. Never send an unidentified garment.

       A garment counts as usable only if it carries an identity the host can resolve.
       Name and image are for OUR toast; sku/variantId are what the store actually needs. */
    function usableGarment() {
      try {
        const g = window.pearGetActiveGarment && window.pearGetActiveGarment();
        if (!g || typeof g !== "object") return null;
        return (g.sku || g.variantId) ? g : null;
      } catch (err) {
        // pearGetActiveGarment reads app.js module state; if that throws, treat it as
        // "not ready" rather than letting the exception kill the click handler.
        console.warn("[PEAR lux] pearGetActiveGarment threw:", err && err.message);
        return null;
      }
    }

    /* app.js populates activeItem asynchronously on a handoff (parseHandoff → catalog
       lookup → classification), so a fast click right after the room opens can land in
       the gap. Retry a few times before giving up rather than failing a click that would
       have worked 200ms later. Bounded and short: this runs under a real click, so it
       must never leave the button hanging. */
    const GARMENT_RETRIES = 4;
    const GARMENT_RETRY_MS = 150;
    function resolveGarment(tries, cb) {
      const g = usableGarment();
      if (g) return cb(g);
      if (tries <= 0) return cb(null);
      setTimeout(() => resolveGarment(tries - 1, cb), GARMENT_RETRY_MS);
    }

    function landWithGarment(garment) {
      // ADMIN COUNT (2026-11-25): one "cart_add" row per add the room actually sends (a click
      // with no identifiable garment was blocked above and is not counted). The size is the
      // one the shopper finally chose - the admin's hesitation view reads it as such.
      // The garment id/name default to the room's active item (as size_pick's do). Fire-and-
      // forget through app.js's window.pearLogRoomEvent; never blocks the add.
      logCartEvent("cart_add", {
        size: garment.size || "",
        data: { variantId: garment.variantId, sku: garment.sku, embedded: inIframe() },
      });
      if (inIframe()) {
        // Embedded in a store (e.g. fox.co.il) - hand the garment off to the host
        // page's own Host Cart Integration (see pear-widget.js's PEAR_ADD_TO_CART
        // listener: platform auto-detection -> host cart request -> pear:addToCart
        // broadcast -> a PEAR_ADD_TO_CART_RESULT reply, listened for below).
        // `payload` is the documented contract other integrations key off of;
        // garmentUrl/garmentName ride alongside it for the host's own toast/UI,
        // same as before.
        /* sku/variantId are NOT ""-defaulted any more. usableGarment() has already
           guaranteed at least one of them is present, so an empty string here would be a
           real identity we are discarding rather than a missing one we are papering over -
           and the host must be able to tell "not provided" (undefined, key omitted) from
           "provided as blank". `color` rides along so the host's own cart UI can show the
           variant the shopper actually picked. */
        window.parent.postMessage({
          type: "PEAR_ADD_TO_CART",
          payload: {
            sku: garment.sku || undefined,
            size: garment.size || "",
            quantity: garment.quantity || 1,
            variantId: garment.variantId || undefined,
            color: garment.color || undefined,
          },
          garmentUrl: garment.url || "",
          garmentName: garment.name || "",
        }, "*");
        // The Full Bi-directional Cart Sync module in app.js owns #cartCount
        // in iframe mode from here (PEAR_ADD_TO_CART_RESULT / PEAR_CART_SYNC
        // land a moment after this resolves) - NOT bumped here too, so the
        // two never fight over the same badge with two competing counts.
        // Optimistic toast only - fires immediately so the interaction still
        // feels instant even on a slow host network. PEAR_ADD_TO_CART_RESULT
        // below only ever CORRECTS this on an explicit, host-reported
        // failure; a widget build that never replies (older embeds) simply
        // leaves this as the final word, exactly like the fire-and-forget
        // behaviour before it. Names the size when known (adult letter scale or
        // kids numeric scale alike) so the confirmation matches what was actually
        // tried on, not just "something was added".
        springToast(garment.size
          ? byLang(`מידה ${garment.size} נוספה לסל`, `Size ${garment.size} added to cart`)
          : byLang("נוסף לסל", "Added to cart"));
      } else {
        // Standalone (PEAR demo site, no host store to sync with) - this
        // local counter IS the source of truth here, so it still owns the badge.
        count += 1;
        localStorage.setItem("pear_cart_count", String(count));
        renderBadge();
        springToast(byLang("נוסף לסל", "Added to cart"));
      }
    }

    // Feedback Sync - pear-widget.js replies with this once its Host Cart
    // Integration actually resolves (see the PEAR_ADD_TO_CART listener there).
    // Only ever downgrades the optimistic toast above on an explicit,
    // host-reported failure (e.data.ok === false); an ok:true, or an older
    // widget build that never replies at all, leaves the optimistic toast as
    // the only - and final - word, so nothing regresses for merchants who
    // haven't updated pear-widget.js yet. e.source is checked against
    // window.parent (not a fixed origin allowlist - this page is embedded on
    // arbitrary, unknown-in-advance host stores) so only a reply from the
    // actual embedding page is ever acted on.
    window.addEventListener("message", (e) => {
      if (e.source !== window.parent) return;
      if (!e.data || e.data.type !== "PEAR_ADD_TO_CART_RESULT") return;
      if (e.data.ok === false) {
        springToast(byLang("לא הצלחנו להוסיף לסל של החנות. אפשר להוסיף מעמוד המוצר.", "We couldn't add this to the store's cart. You can add it from the product page."));
      }
    });

    // ADMIN COUNT (2026-11-25): a click on the room's cart icon is a "cart_open" row.
    cart.addEventListener("click", () => logCartEvent("cart_open", {}));

    function logCartEvent(type, fields) {
      try {
        if (typeof window.pearLogRoomEvent === "function") window.pearLogRoomEvent(type, fields);
      } catch (_) { /* a lost count never breaks the cart */ }
    }

    let busy = false;
    btn.addEventListener("click", () => {
      if (busy) return;
      busy = true;
      btn.setAttribute("aria-busy", "true");
      btn.classList.add("is-loading");      // seen only while a late garment is still arriving
      const free = () => { btn.classList.remove("is-loading", "is-done"); btn.removeAttribute("aria-busy"); busy = false; };

      resolveGarment(GARMENT_RETRIES, (garment) => {
        if (!garment) {
          /* Blocked, and SAID so. The previous behaviour was silent: an empty payload
             went out and the optimistic toast claimed success, so the shopper believed
             the item was in their cart. Failing visibly is the point. */
          console.warn("[PEAR lux] add-to-cart blocked: no identifiable active garment " +
            `after ${GARMENT_RETRIES + 1} attempts (sku/variantId both empty)`);
          free();
          springToast(byLang("לא נבחר פריט. בחרו פריט ונסו שוב.", "No active item - pick a garment and try again"));
          return;
        }
        btn.classList.remove("is-loading");
        btn.classList.add("is-done");
        const land = () => { bounceCart(); landWithGarment(garment); };
        if (reduce) land(); else flyToCart(land);
        setTimeout(free, 1500);
      });
    });

    function bounceCart() {
      cart.classList.remove("is-bounce");
      void cart.offsetWidth;                 // restart the keyframe
      cart.classList.add("is-bounce");
      setTimeout(() => cart.classList.remove("is-bounce"), 560);
    }
  }

  /* One dot, from the button to the bag. Lands exactly once, even if the tab is hidden and onfinish never comes. */
  function flyToCart(onLand) {
    const from = $("addToCartBtn").getBoundingClientRect();
    const to   = $("cartBtn").getBoundingClientRect();
    const dot = document.createElement("div");
    dot.className = "cart-fly";
    dot.style.left = from.left + from.width / 2 - 11 + "px";
    dot.style.top  = from.top + from.height / 2 - 11 + "px";
    document.body.appendChild(dot);

    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    let landed = false;
    const land = () => { if (landed) return; landed = true; dot.remove(); onLand(); };
    const anim = dot.animate(
      [
        { transform: "translate(0,0) scale(1)" },
        { transform: `translate(${dx}px, ${dy}px) scale(.4)` },
      ],
      { duration: 520, easing: "cubic-bezier(.5, 0, .2, 1)", fill: "forwards" }
    );
    anim.onfinish = land;
    setTimeout(land, 900);
  }

  /* The item's picture box is filled until its image loads, so nothing jumps. */
  function initSkeletons() {
    const media = $("activeGarmentMedia");
    if (!media || !("MutationObserver" in window)) return;
    const tag = () => {
      media.querySelectorAll("img:not([data-lux])").forEach((img) => {
        img.dataset.lux = "1";
        if (img.complete && img.naturalWidth) return;
        const host = img.closest("span") || media;
        host.classList.add("lux-skeleton");
        const clear = () => host.classList.remove("lux-skeleton");
        img.addEventListener("load",  clear, { once: true });
        img.addEventListener("error", clear, { once: true });
      });
    };
    new MutationObserver(tag).observe(media, { childList: true, subtree: true });
    tag();
  }
})();
