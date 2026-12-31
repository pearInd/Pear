/* The browser's half of a passkey (CLAUDE.md §7.43): asking the device for a face, a fingerprint or its screen lock.
   Loaded twice - by the room (window.PearPasskey, app.js decides when) and by passkey.html, the small window.

   THE SMALL WINDOW: Safari, and so every browser on an iPhone, refuses to ADD a passkey inside another site's page,
   and the room lives inside the store's. There the room opens passkey.html, which is a page of its own and may. The
   window only asks the device; every call to the server stays with the room. */
(function () {
  "use strict";
  var WINDOW_PAGE = "/fitting-room/passkey.html";

  function bytes(s) {
    var b = atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), out = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  }
  function text(buf) {
    var b = new Uint8Array(buf), s = "";
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function ids(list) {
    return (list || []).map(function (c) {
      var o = { type: "public-key", id: bytes(c.id) };
      if (c.transports && c.transports.length) o.transports = c.transports;
      return o;
    });
  }

  /* Ask the device. Resolves to the plain object the server reads; rejects as the browser does. */
  async function ask(mode, options) {
    var pk = Object.assign({}, options, { challenge: bytes(options.challenge) }), cred, r;
    if (mode === "create") {
      pk.user = Object.assign({}, options.user, { id: bytes(options.user.id) });
      pk.excludeCredentials = ids(options.excludeCredentials);
      cred = await navigator.credentials.create({ publicKey: pk });
      r = cred.response;
      return { id: cred.id, rawId: text(cred.rawId), type: cred.type, clientExtensionResults: {},
        response: { clientDataJSON: text(r.clientDataJSON), attestationObject: text(r.attestationObject),
          transports: r.getTransports ? r.getTransports() : [] } };
    }
    pk.allowCredentials = ids(options.allowCredentials);
    cred = await navigator.credentials.get({ publicKey: pk });
    r = cred.response;
    return { id: cred.id, rawId: text(cred.rawId), type: cred.type, clientExtensionResults: {},
      response: { clientDataJSON: text(r.clientDataJSON), authenticatorData: text(r.authenticatorData),
        signature: text(r.signature), userHandle: r.userHandle ? text(r.userHandle) : undefined } };
  }

  /* ── the small window ─────────────────────────────────────────────────────── */
  if (document.documentElement.dataset.passkeyWindow !== undefined) {
    var room = window.opener, btn = document.getElementById("go"), err = document.getElementById("err"), job = null;
    var tell = function (m) { room.postMessage(m, location.origin); };
    if (!room) { btn.hidden = true; return; }
    window.addEventListener("message", function (e) {
      if (e.source !== room || e.origin !== location.origin || !e.data || e.data.type !== "PEAR_PASSKEY_START") return;
      job = e.data;
      document.documentElement.lang = job.lang;
      document.documentElement.dir = job.lang === "he" ? "rtl" : "ltr";
      document.getElementById("title").textContent = job.words.title;
      document.getElementById("text").textContent = job.words.text;
      btn.textContent = job.words.button;
      btn.disabled = false;
    });
    btn.addEventListener("click", async function () {
      if (!job || btn.disabled) return;
      btn.disabled = true; err.textContent = "";
      try {
        tell({ type: "PEAR_PASSKEY_DONE", credential: await ask(job.mode, job.options) });
        window.close();
      } catch (e) {
        if (e && e.name === "InvalidStateError") { tell({ type: "PEAR_PASSKEY_FAILED", name: e.name }); window.close(); return; }
        err.textContent = job.words.failed;
        btn.disabled = false;
      }
    });
    tell({ type: "PEAR_PASSKEY_READY" });
    return;
  }

  /* ── the room ─────────────────────────────────────────────────────────────── */
  function named(name) { var e = new Error(name); e.name = name; return e; }

  function needsWindow(mode) {
    if (window.parent === window) return false;
    if (mode === "create" && /^Apple/.test(navigator.vendor || "")) return true;
    /* A store whose page does not pass the permission on (an old copy of the widget, or its own policy). */
    var policy = document.permissionsPolicy || document.featurePolicy;
    try { return !!policy && !policy.allowsFeature("publickey-credentials-" + mode); } catch (e) { return false; }
  }

  function throughWindow(mode, optionsReady, words, lang) {
    var w = window.open(WINDOW_PAGE, "pearPasskey", "popup,width=440,height=560");
    if (!w) return Promise.reject(named("WindowBlocked"));
    return new Promise(function (resolve, reject) {
      var finish = function (fn, v) {
        clearInterval(timer); window.removeEventListener("message", onMessage);
        fn(v);
      };
      /* A second of grace: the answer and the window closing can arrive in either order. */
      var closedFor = 0;
      var timer = setInterval(function () {
        if (w.closed && ++closedFor > 2) finish(reject, named("NotAllowedError"));
      }, 400);
      var onMessage = function (e) {
        if (e.source !== w || e.origin !== location.origin || !e.data) return;
        if (e.data.type === "PEAR_PASSKEY_READY") {
          optionsReady.then(function (options) {
            w.postMessage({ type: "PEAR_PASSKEY_START", mode: mode, options: options, words: words, lang: lang }, location.origin);
          }, function (x) { w.close(); finish(reject, x); });
        } else if (e.data.type === "PEAR_PASSKEY_DONE") finish(resolve, e.data.credential);
        else if (e.data.type === "PEAR_PASSKEY_FAILED") finish(reject, named(e.data.name));
      };
      window.addEventListener("message", onMessage);
    });
  }

  window.PearPasskey = {
    /* A device that can check a face, a fingerprint or a screen lock itself. */
    supported: async function () {
      try {
        return !!(window.isSecureContext && window.PublicKeyCredential && navigator.credentials &&
          await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
      } catch (e) { return false; }
    },
    /* Call straight from the press: the window opens before anything is awaited, or the browser blocks it. */
    ask: function (mode, optionsReady, words, lang) {
      if (needsWindow(mode)) return throughWindow(mode, optionsReady, words, lang);
      return optionsReady.then(function (options) { return ask(mode, options); });
    },
  };
})();
