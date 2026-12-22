/* ============================================================================
   PEAR - the "?" in the header: short guidance for the step on screen.
   ----------------------------------------------------------------------------
   Three steps know how to explain themselves: the name/email form, the
   measurements form and the fitting room. Additive only - it reads the SAME DOM
   state app.js uses to switch screens (.screen.active, #sizeForm's [hidden]) and
   never writes back to it or imports app.js. The language is read off
   <html lang>, which i18n.js keeps in sync; a MutationObserver follows both.
   ============================================================================ */
"use strict";

/* ── copy ─────────────────────────────────────────────────────────────────
   Hebrew and English side by side per string, same shape as i18n.js's I18N
   table. Kept local to this file rather than merged into i18n.js: nothing
   here is static markup i18n.js's data-i18n walk would ever touch, and this
   widget must keep working even if i18n.js's dictionary changes shape. */
const COPY = {
  helpAria:  { he: "עזרה",  en: "Help" },
  closeAria: { he: "סגירה", en: "Close" },
  steps: {
    email: {
      title: { he: "כניסה עם אימייל", en: "Signing in with email" },
      items: [
        { he: "הזינו שם מלא וכתובת אימייל כדי להתחיל.",
          en: "Enter your full name and email to get started." },
        { he: "בפעם הראשונה נשלח לאימייל קוד בן 6 ספרות. הזינו אותו כדי לאמת את הכתובת.",
          en: "The first time, we'll email you a 6-digit code. Enter it to verify your address." },
        { he: "בביקור הבא מאותו מכשיר לא תצטרכו להזין את הפרטים שוב.",
          en: "Next time, on the same device, you won't need to enter your details again." },
      ],
    },
    profile: {
      title: { he: "גובה, משקל ומידות", en: "Height, weight and measurements" },
      items: [
        { he: "לפי הגובה והמשקל נמליץ על המידה שתתאים לכם.",
          en: "Your height and weight are what we base the size on." },
        { he: "להתאמה מדויקת יותר, הוסיפו תחת \"מידות נוספות\" היקף חזה, היקף מותניים ואורך רגליים.",
          en: "For a closer match, add chest, waist and leg length under \"More measurements\"." },
        { he: "המידה המומלצת מופיעה מיד. משם ממשיכים לחדר המדידה.",
          en: "Your recommended size appears right away. From there, continue to the fitting room." },
      ],
    },
    liveTryOn: {
      title: { he: "המדידה", en: "The fitting" },
      items: [
        { he: "הניחו את המכשיר במקום יציב והתרחקו עד שכל הגוף בפריים. עדיף שהאור יהיה מולכם.",
          en: "Set the device down somewhere steady and step back until your whole body is in frame, facing the light." },
        { he: "לחצו על התחלת מדידה. אם צריך זמן להתמקם, הפעילו את הטיימר שבפינת המצלמה.",
          en: "Tap Start fitting. If you need time to get in place, use the timer in the camera corner." },
        { he: "הסתובבו כדי לראות את הפריט גם מאחור.",
          en: "Turn around to see the item from behind." },
        { he: "אפשר להחליף מידה בכל רגע ולראות איך היא יושבת.",
          en: "Switch sizes at any point to see how each one fits." },
      ],
    },
  },
};

/* ── DOM refs, filled in by build() ──────────────────────────────────────── */
let rootEl, btnEl, popoverEl, titleEl, listEl;

function currentLang() {
  return document.documentElement.lang === "he" ? "he" : "en";
}

/* Mirrors the exact screen/step signals app.js itself flips: .screen.active
   for the three top-level screens, #sizeForm.hidden for the identity-vs-
   measurements sub-step inside #screen-calculator (see showSizeForm() /
   hideAllScreen1Forms() in app.js). Returns null on the "already used" locked
   screen, where there is nothing left to help with. */
function currentStep() {
  const fitting = document.getElementById("screen-fitting");
  if (fitting && fitting.classList.contains("active")) return "liveTryOn";
  const locked = document.getElementById("screen-locked");
  if (locked && locked.classList.contains("active")) return null;
  const sizeForm = document.getElementById("sizeForm");
  if (sizeForm && !sizeForm.hidden) return "profile";
  return "email"; // identityForm and/or #screen-otp - both part of the email/identity flow
}

function build() {
  rootEl = document.createElement("div");
  rootEl.className = "pear-help-widget";
  rootEl.id = "pearHelpWidget";

  btnEl = document.createElement("button");
  btnEl.type = "button";
  btnEl.className = "icon-btn pear-help-widget__btn";
  btnEl.id = "pearHelpBtn";
  btnEl.setAttribute("aria-haspopup", "dialog");
  btnEl.setAttribute("aria-expanded", "false");
  btnEl.innerHTML = "<span>?</span>";

  popoverEl = document.createElement("div");
  popoverEl.className = "popover popover--start pear-help-widget__popover";
  popoverEl.id = "pearHelpPopover";
  popoverEl.setAttribute("role", "dialog");
  popoverEl.setAttribute("aria-labelledby", "pearHelpTitle");
  popoverEl.hidden = true;

  const header = document.createElement("div");
  header.className = "pear-help-widget__header";

  titleEl = document.createElement("h2");
  titleEl.className = "pear-help-widget__title";
  titleEl.id = "pearHelpTitle";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-btn pear-help-widget__close";
  closeBtn.id = "pearHelpClose";
  closeBtn.innerHTML = '<svg class="lg-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 7l10 10M17 7 7 17"/></svg>';

  header.append(titleEl, closeBtn);

  listEl = document.createElement("ol");
  listEl.className = "pear-help-widget__steps";

  popoverEl.append(header, listEl);
  rootEl.append(btnEl);
  const appHeader = document.getElementById("appHeader");
  appHeader.querySelector(".app-header__side").append(rootEl);
  appHeader.append(popoverEl);

  btnEl.addEventListener("click", (e) => { e.stopPropagation(); toggle(); });
  closeBtn.addEventListener("click", (e) => { e.stopPropagation(); close(); });
  document.addEventListener("click", (e) => {
    if (popoverEl.hidden) return;
    if (popoverEl.contains(e.target) || btnEl.contains(e.target)) return;
    close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popoverEl.hidden) close();
  });
}

function renderText() {
  const lang = currentLang();
  btnEl.setAttribute("aria-label", COPY.helpAria[lang]);
  closeButtonLabel(lang);
  const step = currentStep();
  const content = step && COPY.steps[step];
  if (!content) return;
  titleEl.textContent = content.title[lang];
  listEl.innerHTML = "";
  content.items.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item[lang];
    listEl.appendChild(li);
  });
}

function closeButtonLabel(lang) {
  const closeBtn = document.getElementById("pearHelpClose");
  if (closeBtn) closeBtn.setAttribute("aria-label", COPY.closeAria[lang]);
}

function open() {
  const step = currentStep();
  if (!step) return; // nothing to show on the locked screen
  renderText();
  popoverEl.hidden = false;
  btnEl.setAttribute("aria-expanded", "true");
}
function close() {
  popoverEl.hidden = true;
  btnEl.setAttribute("aria-expanded", "false");
}
function toggle() { popoverEl.hidden ? open() : close(); }

/* Shows/hides the button itself (locked screen = nothing to help with) and
   keeps an already-open popover's copy in sync with the step/language it is
   CURRENTLY reporting - a visitor mid-way through submitting the identity
   form and opening the popover shouldn't see stale copy if the step changes
   under them a moment later. */
function sync() {
  const step = currentStep();
  rootEl.hidden = !step;
  if (!step) { close(); return; }
  if (!popoverEl.hidden) renderText();
}

function init() {
  if (document.getElementById("pearHelpWidget")) return; // idempotent - defensive against double-inclusion
  build();
  sync();

  const observer = new MutationObserver(sync);
  ["screen-calculator", "screen-fitting", "screen-locked"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) observer.observe(el, { attributes: true, attributeFilter: ["class"] });
  });
  const sizeForm = document.getElementById("sizeForm");
  if (sizeForm) observer.observe(sizeForm, { attributes: true, attributeFilter: ["hidden"] });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "dir"] });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
