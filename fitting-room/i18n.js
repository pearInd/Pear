/* ============================================================================
   PEAR - i18n: geo-IP language detection + manual toggle
   ----------------------------------------------------------------------------
   Boot sequence (see initLanguage() near the bottom of this file, invoked at
   module top-level so it fires as early as possible - it is NOT gated behind
   app.js's init()/DOMContentLoaded):
     1. Apply the best guess we already have (a GENUINE prior toggle click,
        else the server's SSR guess in window.__PEAR_DEFAULT_LANG__, else
        "en") immediately, so there's no flash of the wrong language while
        geo-IP resolves.
     2. Unless the visitor already made an explicit choice via the toggle,
        kick off client-side geo-IP lookup (shared timeout budget, multiple
        providers) and silently correct the DOM in place once it resolves.
        Any country other than "IL", or a total lookup failure/timeout,
        ALWAYS resolves to English - this never touches navigator.language
        (OS/browser locale is not a reliable proxy for the visitor's
        storefront market).
     3. A manual toggle click always wins from that point on: it's persisted
        with an explicit flag so no later geo-IP check on a future page load
        can override it.

   BUG HISTORY - read before touching the explicit flag again: an earlier
   version of the legacy-key migration below unconditionally treated ANY
   pre-existing localStorage value as if it came from a real click, setting
   the explicit flag on the visitor's behalf. That silently locked whatever
   language happened to already be in storage (e.g. "he" from a stale/older
   visit) FOREVER - geo-IP never ran again, on any device/network, including
   a US VPN - because initLanguage() returns immediately once explicit+stored
   are both truthy. A server restart naturally can't fix this: the broken
   state lives in the visitor's own browser, not on the server.

   Fixing the migration going forward (a plain, non-explicit app_lang seed)
   stops NEW corruption, but does nothing for browsers that already have the
   bad explicit=true sitting in storage from before that fix shipped - those
   still need a one-time, fully automatic purge (see sanitizeLanguageStorage
   below) so nobody has to open DevTools or click a toggle to get unstuck. */
"use strict";

const LANG_KEY = "app_lang";
const LANG_EXPLICIT_KEY = "app_lang_explicit";
const SANITIZED_KEY = "i18n_v2_sanitized";

/* One-time, fully automatic storage reset - runs at most once per browser
   (gated by SANITIZED_KEY), the instant this module boots, no reload/dialog/
   console command required. Wipes any language state that could be sitting
   around from before the explicit-flag bug fix (or any earlier scheme:
   app_lang, app_lang_explicit, the old pear_lang key) so initLanguage() below
   always starts from a clean slate and lets geo-IP make a fresh call. Safe to
   run unconditionally on a version-flag basis: if this browser was never
   corrupted, clearing already-empty keys is a no-op. */
(function sanitizeLanguageStorage() {
  try {
    if (localStorage.getItem(SANITIZED_KEY)) return; // already done - never repeat
    localStorage.removeItem(LANG_EXPLICIT_KEY);
    localStorage.removeItem(LANG_KEY);
    localStorage.removeItem("pear_lang");
    localStorage.setItem(SANITIZED_KEY, "true");
    console.log("[PEAR i18n] Storage sanitized and fresh geo-IP evaluation initiated.");
  } catch {}
})();

/* Only the static markup tagged with data-i18n / data-i18n-placeholder /
   data-i18n-aria in index.html is translated here - anything app.js writes
   itself at runtime (result labels, profile fields, OTP hints, catalog/gallery
   cards, etc.) stays exactly as it already was; those call sites hardcode
   their own Hebrew and are untouched by this dictionary.

   Hebrew is the source of truth (and the fallback if a key or lang is ever
   missing); English is a natural translation, not word-for-word. Bilingual
   "· English" sub-labels that already exist alongside some of these strings
   in the markup (e.g. "· Size", "· Complete the Look") are separate, static
   DOM nodes outside these data-i18n spans - they are intentionally left as
   embedded HTML and never touched here. */
const I18N = {
  docTitle:                 { he: "PEAR | חדר מדידה וירטואלי", en: "PEAR | Virtual fitting room" },

  stepLabel:                 { he: "שלב 1 מתוך 2", en: "Step 1 of 2" },
  calcHeading:                { he: "נתאים לכם מידה", en: "Find your size" },
  calcSubtitle:               { he: "כמה פרטים קצרים, ונמליץ על המידה שתשב עליכם הכי טוב.", en: "A few details, and we'll recommend the size that fits you best." },

  labelFullName:             { he: "שם מלא", en: "Full name" },
  labelEmail:                { he: "אימייל", en: "Email" },
  /* THE ARROW IS PER LANGUAGE, IN THE STRING. Arrows are not Bidi_Mirrored, so the
     glyph is drawn exactly as typed in either direction: the original shared "→" made
     Hebrew point BACKWARD. Each language now carries its own forward arrow - "←" for
     Hebrew (it sits at the visual left end of an RTL run), "→" for English. Kept as
     text (the baseline button structure, one node, data-i18n on the <button>) rather
     than an SVG child, so the button's layout is exactly the 1912c0b one. */
  btnContinue:               { he: "המשך", en: "Continue" },

  otpTitle:                  { he: "אימות האימייל", en: "Verify your email" },
  otpPlaceholder:            { he: "קוד בן 6 ספרות", en: "6-digit code" },
  btnVerifyOtp:              { he: "אימות", en: "Verify" },
  btnResendOtp:              { he: "שליחת קוד חדש", en: "Send a new code" },

  passkeyOr:                 { he: "או", en: "or" },
  btnPasskeySignIn:          { he: "כניסה עם פנים או טביעת אצבע", en: "Sign in with face or fingerprint" },
  passkeyOfferTitle:         { he: "בפעם הבאה, בלי קוד", en: "Skip the code next time" },
  passkeyOfferText:          { he: "היכנסו עם זיהוי פנים, טביעת אצבע או נעילת המסך. הפנים והאצבע נשארים במכשיר שלכם ולא נשלחים אלינו.", en: "Sign in with your face, fingerprint or screen lock. They stay on your device and are never sent to us." },
  btnPasskeyAdd:             { he: "הפעלת Passkey", en: "Set up a passkey" },
  btnPasskeySkip:            { he: "לא עכשיו", en: "Not now" },
  passkeyDone:               { he: "זיהינו אתכם", en: "You're in" },
  passkeySaved:              { he: "מעכשיו אפשר להיכנס בלי קוד", en: "You can sign in without a code from now on" },
  passkeyAddFailed:          { he: "ה-Passkey לא הופעל. אפשר לנסות שוב או להמשיך בלי.", en: "The passkey wasn't set up. Try again, or continue without one." },
  passkeyTryAgain:           { he: "זה לא הצליח. אפשר לנסות שוב, או לסגור את החלון ולהמשיך בלי.", en: "That didn't work. Try again, or close this window and continue without it." },
  passkeyFailed:             { he: "הכניסה לא הושלמה. אפשר לנסות שוב, או להמשיך עם שם ואימייל.", en: "Sign-in wasn't completed. Try again, or continue with your name and email." },
  passkeyUnknown:            { he: "ה-Passkey הזה לא מוכר לנו. המשיכו עם שם ואימייל.", en: "We don't recognise this passkey. Continue with your name and email." },

  measurementsRefreshNotice: { he: "עבר חודש מהמדידה האחרונה. כדאי לוודא שהמידות עדיין נכונות.", en: "It's been a month since your last fitting. Check that your measurements are still right." },
  // labelAge / placeholderAge / profileLabelAge removed with the age field itself -
  // see the "AGE - REMOVED" note in app.js.
  labelGender:               { he: "מגדר", en: "Gender" },
  genderMen:                 { he: "גבר", en: "Men" },
  genderWomen:               { he: "אישה", en: "Women" },
  labelHeight:               { he: "גובה (ס״מ)", en: "Height (cm)" },
  labelWeight:               { he: "משקל (ק״ג)", en: "Weight (kg)" },
  /* Estimate from a photo (setupPhotoEstimate() in app.js). Shipped text: never name
     the model behind it (CLAUDE.md §2.24). */
  photoEstimateBtn:          { he: "הערכת מידות מתמונה", en: "Estimate from a photo" },
  photoEstimateBusy:         { he: "מחשבים את המידות", en: "Working out your measurements" },
  photoEstimateAgain:        { he: "תמונה אחרת", en: "Try another photo" },
  photoEstimateNote:         { he: "התמונה משמשת לחישוב בלבד ואינה נשמרת", en: "The photo is used only for this and isn't stored" },
  photoEstimateDone:         { he: "בדקו את המספרים ותקנו אם צריך", en: "Check the numbers and correct them if needed" },
  photoEstimateFailed:       { he: "לא הצלחנו להעריך מהתמונה. נסו תמונה של כל הגוף, או מלאו ידנית.", en: "We couldn't estimate from this photo. Try a full-body photo, or fill in the fields." },
  photoEstimateHeightTip:    { he: "עמדו ליד משהו שגודלו מוכר, כמו דלת, מקרר, שולחן או מכונית, וצלמו מהראש ועד כפות הרגליים עם הרצפה. אפשר גם להקליד גובה קודם.", en: "Stand next to something of a familiar size, like a door, fridge, table or car, head to feet with the floor in view. Or type your height first." },
  photoEstimateNeedHeight:   { he: "אין מספיק פרטים בתמונה כדי לזהות את הגובה. הקלידו גובה ונשלים את השאר מאותה תמונה, או נסו תמונה אחרת.", en: "There isn't enough detail in this photo to work out your height. Type it and we'll work out the rest from the same photo, or try another photo." },
  photoEstimateFull:         { he: "כל המידות כבר מלאות. מחקו מידה כדי להעריך אותה מתמונה.", en: "Every measurement is already filled in. Clear one to estimate it from a photo." },
  photoSourceCamera:         { he: "צילום עכשיו", en: "Take a photo" },
  photoSourcePhoto:          { he: "בחירת תמונה", en: "Choose a photo" },
  photoSourceFile:           { he: "העלאת קובץ", en: "Upload a file" },
  photoCamHint:              { he: "התרחקו עד שכל הגוף בפריים", en: "Step back until your whole body is in frame" },
  photoCamHold:              { he: "מצוין, עמדו בלי לזוז", en: "Great, hold still" },
  photoCamShot:              { he: "צולם", en: "Got it" },
  photoCamManualHint:        { he: "עמדו כך שכל הגוף בפריים ולחצו על צילום", en: "Stand with your whole body in frame and tap Take photo" },
  photoCamShoot:             { he: "צילום", en: "Take photo" },
  photoCamCancel:            { he: "ביטול", en: "Cancel" },
  photoCamDenied:            { he: "אין גישה למצלמה. אפשר לבחור תמונה במקום.", en: "No camera access. You can choose a photo instead." },
  estimateTag:               { he: "הערכה", en: "Estimate" },
  btnNextScreen:             { he: "המשך לחדר המדידה", en: "Continue to the fitting room" },   /* arrow: see btnContinue */
  fineTuneLabel:             { he: "מידות נוספות, לא חובה", en: "More measurements, optional" },
  labelChest:                { he: "היקף חזה (ס״מ)", en: "Chest (cm)" },
  labelWaist:                { he: "היקף מותניים (ס״מ)", en: "Waist (cm)" },
  labelLegs:                 { he: "אורך רגליים (ס״מ)", en: "Leg length (cm)" },

  /* Terms & accuracy consent - ONE checkbox row inside #resultActions plus the policy
     popup (#termsModal) it links to (see the COMPLIANCE block in app.js).
     consentDisclaimer is the spec'd sentence verbatim in Hebrew; do not paraphrase it -
     it is legal copy, not UI copy. The row's sentence is three keys because its middle
     is the link <button>: each language keeps its own word order around it (Hebrew
     "...את [link] של PEAR." / English "I accept PEAR's [link]."). termsDataText carries
     the consent the retired second checkbox used to ask for, so ticking the one box
     still covers measurement processing - and says so. */
  consentTitle:              { he: "תנאים ומדיניות", en: "Terms & Policy" },
  consentDisclaimer:         { he: "<strong>שימו לב:</strong> דיוק הדיגום מתבסס על הנתונים הוויזואליים והמידות המוזנות. אי-מילוי מלא של כל שדות המדידה עלול להשפיע על דיוק האלגוריתם, ואין המערכת מתחייבת ל-100% דיוק במקרים אלו.",
                               en: "<strong>Please note:</strong> sizing accuracy is based on the visual data and the measurements you enter. Leaving any measurement field incomplete may affect the algorithm's accuracy, and the system does not guarantee 100% accuracy in those cases." },
  consentTermsPrefix:        { he: "אני מאשר/ת את", en: "I accept PEAR's" },
  consentTermsLink:          { he: "תנאי השימוש ומדיניות הפרטיות", en: "Terms of Use and Privacy Policy" },
  consentTermsSuffix:        { he: " של PEAR.", en: "." },
  consentGateHint:           { he: "יש לסמן את התיבה כדי להמשיך", en: "Tick the box to continue" },
  termsAccuracyTitle:        { he: "דיוק הדיגום", en: "Sizing accuracy" },
  termsDataTitle:            { he: "עיבוד נתוני המידות", en: "Your measurement data" },
  termsDataText:             { he: "בסימון התיבה את/ה מסכים/ה לעיבוד נתוני המידות שהזנת לצורך התאמת גודל אישית.",
                               en: "By ticking the box you agree to the processing of the measurements you entered for personalized size matching." },
  termsGotIt:                { he: "הבנתי", en: "Got it" },

  /* Cookie / local-storage banner (cookie-consent.js). The two category descriptions
     name what the room ACTUALLY stores - keep them in step with the storage keys. */
  cookieBannerAria:          { he: "הסכמה לעוגיות", en: "Cookie consent" },
  cookieText:                { he: "אנחנו משתמשים בעוגיות ובזיכרון מקומי כדי לשמור את העדפות המידה שלכם ולשפר את חוויית המדידה.", en: "We use cookies and local storage to remember your size preferences and improve your fitting." },
  cookieAcceptAll:           { he: "אישור הכול", en: "Accept all" },
  cookieSettings:            { he: "הגדרות", en: "Settings" },
  cookieEssentialTitle:      { he: "חיוניים", en: "Essential" },
  cookieEssentialDesc:       { he: "זיהוי המכשיר, התחברות מאובטחת ושמירת בחירות ההסכמה שלכם.", en: "Device recognition, secure sign-in and your consent choices." },
  cookieAlwaysOn:            { he: "תמיד פעיל", en: "Always on" },
  cookiePrefsTitle:          { he: "העדפות", en: "Preferences" },
  cookiePrefsDesc:           { he: "שפת הממשק, תזכורות לעדכון מידות ורשימת המדידות הקודמות.", en: "Interface language, measurement reminders and your previous fittings." },
  cookieSaveChoices:         { he: "שמירת הבחירה", en: "Save choices" },

  profileAria:               { he: "החשבון שלי", en: "My account" },
  profileLabelHeight:        { he: "גובה", en: "Height" },
  profileLabelWeight:        { he: "משקל", en: "Weight" },
  profileLabelSize:          { he: "מידה", en: "Size" },
  profileLogout:             { he: "התנתקות", en: "Log out" },

  /* Fullscreen segmented switch (was "Back to Store") - icon-only, so just the
     two paired accessible names, cycled by setupFullscreenToggle() in app.js
     as document.fullscreenElement changes. */
  fullscreenToggleAria:      { he: "מסך מלא", en: "Full screen" },
  fullscreenExitAria:        { he: "יציאה ממסך מלא", en: "Exit full screen" },
  editMeasurementsLabel:     { he: "עריכת מידות", en: "Edit measurements" },
  appHeaderSub:              { he: "חדר מדידה וירטואלי", en: "Virtual fitting room" },
  cartBtnAria:               { he: "סל הקניות", en: "Shopping cart" },
  /* Cart dropdown - mirrors the host store's real cart (see the Full
     Bi-directional Cart Sync comment block in app.js). */
  cartDropdownTitle:         { he: "הסל שלכם", en: "Your cart" },
  cartDropdownEmpty:         { he: "הסל ריק", en: "Your cart is empty" },
  /* Shown when the host store's cart COUNT is known but its line items are
     not readable - see the countOnly branch in renderCartDropdown(). */
  cartDropdownCountOnly:     { he: "{n} פריטים בסל בחנות", en: "{n} items in your store cart" },
  cartRemoveItemAria:        { he: "הסרת הפריט", en: "Remove item" },

  personalTitlePrefix:       { he: "כך נראית עליכם מידה", en: "Size" },
  personalTitleSuffix:       { he: "", en: "on you" },

  flipCamAria:               { he: "החלפת מצלמה", en: "Switch camera" },
  swatchesAria:              { he: "צבע", en: "Colour" },
  liveCountdownLabel:        { he: "שניות", en: "sec" },
  /* Shown by the body-presence gate while it waits for the shopper to step into frame -
     see awaitBodyPresence() in app.js. Worded as "step BACK", not "step in": the gate's
     commonest miss is a shopper too close for the required landmarks (hips/knees
     cropped), and the overlay's step-back animation acts out the same instruction. */
  presencePrompt:            { he: "נא להתרחק כדי להציג גוף מלא", en: "Please step back to fit full body" },
  /* ...and what exactly is missing (fullBodyGuidance() in app.js), read from across the room. */
  presenceNoBody:            { he: "עמדו מול המצלמה, כך שכל הגוף בתמונה", en: "Stand in front of the camera with your whole body in view" },
  presenceFeet:              { he: "לא רואים את כפות הרגליים. התרחקו עוד קצת, או הטו את המצלמה למטה.", en: "We can't see your feet. Step back a little, or tilt the camera down." },
  presenceHead:              { he: "הראש חתוך. התרחקו עוד קצת, או הטו את המצלמה למעלה.", en: "Your head is cut off. Step back a little, or tilt the camera up." },
  presenceSide:              { he: "זוזו למרכז התמונה", en: "Move to the middle of the frame" },
  presenceCenter:            { he: "עמדו במרכז התמונה", en: "Stand in the middle of the picture" },
  presenceHands:             { he: "הרחיקו מעט את הידיים מהגוף, כך ששתיהן ייראו", en: "Hold your arms slightly away from your body, both hands in view" },
  presenceHidden:            { he: "חלק מהגוף מוסתר. עמדו במקום פנוי, עם הפנים למצלמה.", en: "Part of your body is hidden. Stand in a clear spot, facing the camera." },
  presenceHold:              { he: "מצוין, הישארו במקום", en: "Great, stay right there" },
  presenceNotFull:           { he: "לא רואים את כל הגוף בפריים. התרחקו עד שרואים אתכם מהראש ועד כפות הרגליים, ונסו שוב.", en: "Your whole body isn't in the frame. Step back until you're visible from head to feet, then try again." },
  /* The camera guide (#camGuide) - shown once per room load, between "open the camera" and
     the camera itself, and the self-timer (#timerBtn / #goCountdown). See "CAMERA GUIDE +
     SELF-TIMER" in app.js. Step 1 is the one that matters most: the render is only as
     complete as the body it can see. */
  camGuideTitle:             { he: "לפני שמתחילים", en: "Before you start" },
  camGuideStep1Title:        { he: "כל הגוף בפריים", en: "Your whole body in frame" },
  camGuideStep1:             { he: "התרחקו עד שרואים אתכם מהראש ועד כפות הרגליים.", en: "Step back until you're visible from head to feet." },
  camGuideStep2Title:        { he: "מכשיר יציב ואור מלפנים", en: "Steady device, light in front" },
  camGuideStep2:             { he: "הניחו את המכשיר במקום יציב, ועמדו כשהאור מולכם.", en: "Set the device down somewhere steady and face the light." },
  camGuideStep3Title:        { he: "זמן להתמקם", en: "Time to get in place" },
  camGuideStep3:             { he: "בטיימר שבפינת המצלמה אפשר לבחור 3, 5 או 10 שניות.", en: "The timer in the camera corner gives you 3, 5 or 10 seconds." },
  camGuideGo:                { he: "פתיחת המצלמה", en: "Open the camera" },
  timerAria:                 { he: "טיימר לפני המדידה", en: "Timer before the fitting" },
  timerOff:                  { he: "כבוי", en: "Off" },
  timerSecShort:             { he: "שנ׳", en: "s" },
  timerValue:                { he: "{n} שנ׳", en: "{n}s" },
  otpVerifiedTitle:          { he: "האימייל אומת", en: "Email verified" },
  countdownHint:             { he: "התרחקו עד שכל הגוף בפריים", en: "Step back until your whole body is in frame" },
  countdownHintReady:        { he: "מתחילים", en: "Starting" },
  countdownHintPrep:         { he: "מתכוננים. התרחקו עד שכל הגוף בפריים.", en: "Getting ready. Step back until your whole body is in frame." },
  /* Progressive loading-state guidance (#scanStepText) - cycled by
     startScanTimer()/updateScanTimer() in app.js while #scanOverlay is up,
     one step at a time, so the shopper always knows what's happening and how
     to help (frame themselves, hold still, wait for the garment). */
  scanStepFrame:             { he: "התרחקו מעט, כדי שנראה אתכם מהראש ועד הרגליים", en: "Step back a little so we can see you from head to feet" },
  scanStepCalibrate:         { he: "מתאימים את התאורה והפרופורציות", en: "Adjusting to your light and proportions" },
  scanStepFitting:           { he: "מלבישים את הפריט", en: "Putting the item on you" },
  camPlaceholderText:        { he: "כדי למדוד נבקש גישה למצלמה. הצילום משמש למדידה בלבד ואינו נשמר בשרתים שלנו.", en: "We need your camera for the fitting. The video is used only for that and is never stored on our servers." },
  startCamBtn:               { he: "הפעלת המצלמה", en: "Turn on camera" },
  captureBtnLabel:           { he: "התחלת מדידה", en: "Start fitting" },
  addToCartAria:             { he: "הוספה לסל", en: "Add to cart" },
  addToCartLabel:            { he: "הוספה לסל", en: "Add to cart" },

  catalogTitle:              { he: "בחירת בגד מהקטלוג", en: "Choose a garment" },
  clTitle:                   { he: "השלמת הלוק", en: "Complete the look" },
  captureBtnStop:           { he: "עצירה", en: "Stop" },
  replayTitle:              { he: "ההקלטה שלכם", en: "Your recording" },
  replayAgain:              { he: "צפייה חוזרת", en: "Watch again" },
  replayDownload:           { he: "הורדה", en: "Download" },
  sizePicked:               { he: "מידה {size}", en: "Size {size}" },
  sizeFitTighter:           { he: "צמודה יותר מהמומלצת", en: "Tighter than recommended" },
  sizeFitLooser:            { he: "משוחררת יותר מהמומלצת", en: "Looser than recommended" },
  sizeFitExact:             { he: "המידה המומלצת לכם", en: "Your recommended size" },
  szSoldOutLegend:          { he: "מידה עם קו חוצה אזלה מהמלאי", en: "A crossed-out size is out of stock" },
  clTried:                   { he: "מדדת", en: "Tried" },   // a garment you tried, on its Complete the Look card
  focusSizeWord:             { he: "מידה", en: "Size" },
  lookTypeLabel:             { he: "לוק מלא, חולצה ומכנסיים", en: "Full look, top and bottoms" },
  szRecommendedHint:         { he: "המומלצת לכם: {size}", en: "Recommended for you: {size}" },
  lookViewFront:             { he: "חזית", en: "Front" },
  lookViewBack:              { he: "גב", en: "Back" },
  lookViewNoBack:            { he: "אין גב", en: "No back" },
  clArrowPrevAria:           { he: "גלילה שמאלה", en: "Scroll left" },
  clArrowNextAria:           { he: "גלילה ימינה", en: "Scroll right" },

  pearGalleryAria:           { he: "מדידות קודמות", en: "Previous fittings" },
  pipTitle:                  { he: "מדידות קודמות", en: "Previous fittings" },
  pipRetakeLabel:            { he: "מדידה חוזרת", en: "Fit again" },
  galleryClearLabel:         { he: "ניקוי", en: "Clear" },
  compareBarLabel:           { he: "השוואת המראות שנבחרו", en: "Compare selected looks" },

  pearCompareAria:           { he: "השוואת מדידות", en: "Compare fittings" },
  pcmpTitle:                 { he: "השוואת מדידות", en: "Compare fittings" },
  ariaClose:                 { he: "סגירה", en: "Close" },

  garmentDetectAria:         { he: "בחירת בגד מהתמונה", en: "Choose a garment from the photo" },
  gdTitle:                   { he: "בחירת הבגד", en: "Choose the garment" },
  gdTabsAria:                { he: "סוג הבגד", en: "Garment type" },
  gdTabTop:                  { he: "חלק עליון", en: "Top" },
  gdTabBottom:               { he: "חלק תחתון", en: "Bottom" },
  gdLoadingLabel:            { he: "מחפשים בגדים בתמונה", en: "Looking for garments" },
  gdEmptyText:               { he: "לא מצאנו בגדים בתמונה. נסו תמונה אחרת, ברורה יותר.", en: "We couldn't find a garment in this photo. Try another, clearer one." },
  gdRetryBtn:                { he: "בחירת תמונה אחרת", en: "Choose another photo" },
  gdHint:                    { he: "הקישו על המסגרת שסביב הבגד שתרצו למדוד", en: "Tap the frame around the garment you'd like to try on" },

  lockedHeading:             { he: "המדידה הושלמה", en: "Your fitting is complete" },
  lockedSubtitle:            { he: "ההדגמה כוללת מדידה אחת. תודה שניסיתם את PEAR.", en: "The demo includes one fitting. Thank you for trying PEAR." },

  resultLabelDefault:       { he: "המידה המומלצת לכם", en: "Your recommended size" },
  resultLabelError:         { he: "כדאי לבדוק את המספרים", en: "Please check the numbers" },
  sizeResultInvalid:        { he: "הערכים לא נראים נכונים", en: "These values don't look right" },
  // bestSizeOutOfRange above is DEAD (the old unbounded "closest match" fallback).
  // resultLabelApprox is LIVE again since 2026-10-13: lib/sizing.js's THE SUGGESTED SIZE
  // offers the nearest row when none fits exactly (verdict.approx) - applySizeVerdict().
  resultLabelApprox:        { he: "אין מידה מדויקת עבורכם. המידה הקרובה ביותר:", en: "No exact size for you. The closest one:" },
  // Screen 1's "item selected" banner (app.js init(), focusCalcHint) - {name} is the garment.
  focusCalcHint:            { he: "הפריט שנבחר: <strong>{name}</strong>", en: "Selected item: <strong>{name}</strong>" },
  // Shown when height+weight genuinely fit NEITHER chart - see calculateSize()'s
  // "fits neither" branch.
  resultLabelNoMatch:       { he: "לא מצאנו מידה מתאימה", en: "We couldn't find a matching size" },
  sizeResultNoMatch:        { he: "אין התאמה", en: "No match" },
  // Narrower than sizeResultNoMatch above: shown specifically when height/weight sit
  // ABOVE the resolved adult chart's own bounds (not merely in the gap between charts) -
  // see calculateSize()'s "fits neither" branch. There is no bigger size to suggest,
  // so the copy says so plainly rather than implying the input might still be fixable.
  sizeResultOverflow:       { he: "אין מידה מתאימה", en: "No size available" },
  // The size service (POST /api/size) did not answer, after one retry - see
  // calculateSize()'s failure branch. Not a verdict about the shopper, so it says
  // nothing about their measurements; the next keystroke or Enter asks again.
  resultLabelServiceError:  { he: "לא הצלחנו לחשב מידה כרגע", en: "We couldn't work out your size right now" },
  sizeResultServiceError:   { he: "נסו שוב בעוד רגע", en: "Try again in a moment" },
  // Appended to a bare child-chart size ("12" -> "12 (ילדים)") everywhere a size
  // value is displayed or logged - see formatSizeLabel(). Adult sizes are never
  // touched by this key; the number alone ("M"/"L") is unambiguous on its own.
  sizeLabelKidsSuffix:      { he: "(ילדים)", en: "(Kids)" },
  /* ── STOCK: the recommended size is real, but the shopper cannot buy it ──────────
     Four keys rather than one assembled at runtime, because stockFallbacksFor() can
     honestly return a smaller size, a larger one, both, or neither (see its own
     comment), and each of those is a different SENTENCE in both languages - Hebrew
     needs "או" only when there really are two options, and English's "or" the same.
     Gluing clauses together in app.js would put Hebrew grammar in JavaScript; keeping
     four whole sentences here keeps each language editable as a sentence.

     The direction words describe the GARMENT's fit, never the shopper's body - the
     same rule CLAUDE.md §2.4 imposes on the VTON fit language, applied to the UI copy
     for the same reason: "צמוד/tighter" is a property of how the fabric sits, and
     nothing here may read as a remark about the person wearing it.

     Note {down} is always the SMALLER size and {up} the larger, whatever the ladder's
     tokens look like (letters, EU numbers, waist inches) - renderStockNotice() resolves
     both off purchasableLadder() before this copy ever sees them. */
  stockSoldOutBoth: {
    he: "המידה המומלצת שלך היא {size}, אך היא אזלה מהמלאי. ניתן לנסות {down} (התאמה צמודה יותר) או {up} (התאמה משוחררת יותר).",
    en: "Your recommended size is {size}, but it's out of stock. You can try {down} (a closer fit) or {up} (a looser fit).",
  },
  stockSoldOutDown: {
    he: "המידה המומלצת שלך היא {size}, אך היא אזלה מהמלאי. ניתן לנסות {down} (התאמה צמודה יותר).",
    en: "Your recommended size is {size}, but it's out of stock. You can try {down} (a closer fit).",
  },
  stockSoldOutUp: {
    he: "המידה המומלצת שלך היא {size}, אך היא אזלה מהמלאי. ניתן לנסות {up} (התאמה משוחררת יותר).",
    en: "Your recommended size is {size}, but it's out of stock. You can try {up} (a looser fit).",
  },
  /* No alternative in EITHER direction is still worth saying out loud: the shopper
     otherwise reads the size display, adds to cart and finds out from the storefront.
     Deliberately does NOT invent an alternative to soften it. */
  stockSoldOutNone: {
    he: "המידה המומלצת לכם היא {size}, והיא אזלה מהמלאי כרגע.",
    en: "Your recommended size is {size}, but it's currently out of stock.",
  },
  /* The in-room ladder's marker for a size the store cannot sell. Short because it is
     rendered inside a size button's accessible name, not as visible text. */
  /* OTHER COLOURS OF THIS GARMENT (app.js) - said when other colours still have the size. */
  stockSoldOutColors: {
    he: "אין מידה {size} בצבע הזה. פריטים דומים שיש בהם את המידה שלכם:",
    en: "No size {size} in this colour. Similar items that have your size:",
  },
  /* NO EXACT SIZE (app.js renderStockNotice) - the body falls between the chart's rows and
     similar items carry the nearest size. Shown INSTEAD of resultLabelApprox + the size. */
  resultLabelNoSize: { he: "אין מידה עבורכם בפריט הזה.", en: "No size for you in this item." },
  noSizeSimilar: {
    he: "פריטים דומים שאפשר למדוד במידה הקרובה אליכם ({size}):",
    en: "Similar items you can try in your nearest size ({size}):",
  },
  colorAltTry:     { he: "למדוד", en: "Try on" },
  colorAltTryAria: { he: "למדוד בצבע הזה", en: "Try on in this colour" },
  stockSoldOutBadge: { he: "אזל מהמלאי", en: "Out of stock" },
  errNameRequired:          { he: "יש להזין שם מלא", en: "Please enter your full name" },
  errEmailInvalid:          { he: "יש להזין כתובת אימייל תקינה", en: "Please enter a valid email address" },
  errGenericRetry:          { he: "בדקו את הפרטים ונסו שוב", en: "Check your details and try again" },

  /* ── LOCALIZATION PASS ────────────────────────────────────────────────
     Everything below used to be a hardcoded Hebrew literal at its call
     site, so an English visitor still got Hebrew error/status text. These
     are the user-facing strings on the identity → OTP → camera path (the
     flow every visitor actually walks); each call site now goes through
     t() so it follows the active language like the rest of the UI. ── */

  /* OTP / verification */
  otpSecondsRemaining:      { he: "שניות נותרו", en: "seconds remaining" },
  otpExpired:               { he: "הקוד פג תוקף", en: "Code expired" },
  otpSentTo:                { he: "שלחנו קוד אל", en: "We sent a code to" },
  otpAlreadyRegistered:     { he: "האימייל הזה כבר רשום. שלחנו אליו קוד לאימות.", en: "This email is already registered. We've sent it a code." },
  otpEnter6Digits:          { he: "יש להזין קוד בן 6 ספרות", en: "Please enter the 6-digit code" },
  otpSomethingWrong:        { he: "משהו השתבש. שלחו קוד חדש ונסו שוב.", en: "Something went wrong. Send a new code and try again." },
  otpExpiredResend:         { he: "הקוד פג תוקף. שלחו קוד חדש.", en: "That code has expired. Send a new one." },
  otpWrongCode:            { he: "הקוד שגוי. נסו שוב.", en: "Wrong code. Please try again." },
  otpResent:                { he: "קוד חדש נשלח", en: "A new code has been sent" },
  otpResendFailed:          { he: "לא הצלחנו לשלוח את הקוד. נסו שוב.", en: "We couldn't send the code. Please try again." },
  otpSendFailed:            { he: "לא הצלחנו לשלוח קוד אימות. נסו שוב.", en: "We couldn't send the code. Please try again." },

  /* identity / device linking */
  errDeviceLinkFailed:      { he: "לא הצלחנו לזהות את המכשיר. נסו שוב.", en: "We couldn't recognise this device. Please try again." },
  errNetworkRetry:          { he: "אין חיבור לרשת. נסו שוב.", en: "No network connection. Please try again." },

  /* Fallbacks in index.html that app.js overwrites at runtime - keyed so the very first
     paint is already in the page's language, and so a toggle never leaves Hebrew in the
     English room (the runtime writers repaint over them on "pear:languagechanged"). */
  otpCountdownStart:        { he: "60 שניות נותרו", en: "60 seconds remaining" },
  agPrepVerifying:          { he: "טוענים את תמונות הפריט", en: "Loading the item photos" },
  sizeMismatchUpdateBtn:    { he: "עדכון מידות", en: "Update measurements" },
  gdDetecting:              { he: "מחפשים בגדים בתמונה", en: "Looking for garments in the photo" },
  gdNone:                   { he: "לא מצאנו בגדים", en: "No garments found" },
  gdOutfit:                 { he: "מצאנו חלק עליון וחלק תחתון. בחרו מה למדוד.", en: "We found a top and a bottom. Choose which to try on." },
  gdImageAlt:               { he: "התמונה שהעליתם", en: "Your uploaded photo" },
  fullscreenTitle:          { he: "מסך מלא", en: "Full screen" },
  cartAria:                 { he: "סל הקניות", en: "Shopping cart" },
  flipCamTitle:             { he: "החלפת מצלמה", en: "Switch camera" },
  galleryClearTitle:        { he: "ניקוי המדידות הקודמות", en: "Clear previous fittings" },

  /* Live / photo mode (setupFitMode() in app.js). Shipped text: never name the model
     behind the photo path (CLAUDE.md §2.24). */
  fitModeAria:              { he: "מצב מדידה", en: "Fitting mode" },
  fitModeLive:              { he: "וידאו חי", en: "Live video" },
  fitModePhoto:             { he: "תמונה", en: "Photo" },
  fitModePhotoHint:         { he: "עמדו ישר מול המצלמה, כשכל הגוף בפריים.", en: "Stand straight, facing the camera, with your whole body in frame." },
  photoFitShoot:            { he: "צילום תמונה", en: "Take photo" },
  photoBodyOk:              { he: "כל הגוף בפריים", en: "Whole body in frame" },
  photoBodyFeet:            { he: "התרחקו, לא רואים את הרגליים", en: "Step back, your legs aren't in frame" },
  photoBodyHead:            { he: "התרחקו, לא רואים את הראש", en: "Step back, your head isn't in frame" },
  photoBodyNone:            { he: "עמדו מול המצלמה, כל הגוף בפריים", en: "Stand facing the camera, whole body in frame" },
  photoFitBusy:             { he: "מלבישים את הפריט על התמונה", en: "Putting the item on your photo" },
  photoFitFailed:           { he: "לא הצלחנו להלביש את הפריט על התמונה. נסו תמונה אחרת, או מדידה בווידאו חי.", en: "We couldn't put the item on this photo. Try another photo, or the live fitting." },
  photoFitNotFullBody:      { he: "לא רואים את כל הגוף בתמונה. התרחקו כך שתיראו מהראש ועד כפות הרגליים, ונסו שוב.", en: "Your whole body isn't in the photo. Step back so you're visible from head to feet, and try again." },
  photoFitCheckFailed:      { he: "לא הצלחנו לבדוק את התמונה. נסו שוב בעוד רגע.", en: "We couldn't check the photo. Try again in a moment." },
  photoFitNoGarment:        { he: "בחרו פריט כדי למדוד אותו על תמונה", en: "Choose an item to try it on a photo" },
  photoFitDownload:         { he: "הורדה", en: "Download" },
  photoFitAgain:            { he: "צילום חדש", en: "New photo" },
  photoFitResultAlt:        { he: "הפריט על התמונה שלכם", en: "The item on your photo" },
  photoGalleryAria:         { he: "בחירת תמונה מהגלריה", en: "Choose a photo from your gallery" },

  /* camera + fitting-room entry */
  camStarting:              { he: "מפעילים את המצלמה", en: "Starting the camera" },
  camDenied:                { he: "אין גישה למצלמה.", en: "We can't access the camera." },
  camDeniedHint:            { he: " אשרו את הגישה בהגדרות הדפדפן ונסו שוב.", en: " Allow camera access in your browser settings and try again." },
  errRoomLoad:              { he: "לא הצלחנו לפתוח את חדר המדידה. רעננו את הדף ונסו שוב.", en: "We couldn't open the fitting room. Refresh the page and try again." },
  errRoomLoadRetry:         { he: "נסה לרענן את הדף", en: "try refreshing the page" },

  /* demo gate */
  demoAlreadyUsed:          { he: "ההדגמה כוללת מדידה אחת, והיא כבר בוצעה. תודה.", en: "The demo includes one fitting, and you've already used it. Thank you." },
};

/* A THEMED ROOM CARRIES NO ARROWS (the owner, 2026-11-25: "remove all the arrows"). Only when the
   store's embed named a theme (store-theme.js set the class before this module ran); the default
   room keeps its strings exactly. */
try {
  if (document.documentElement.classList.contains("pear-store-theme")) {
    for (const k of Object.keys(I18N)) {
      for (const l of Object.keys(I18N[k])) {
        if (typeof I18N[k][l] === "string") I18N[k][l] = I18N[k][l].replace(/\s*[\u2190\u2192]\s*$/, "");
      }
    }
  }
} catch {}

export function getActiveLang() {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    if (stored === "he" || stored === "en") return stored;
  } catch {}
  // Pre-geo-IP guess only (server SSR hint, or English) - never navigator.language.
  return window.__PEAR_DEFAULT_LANG__ === "he" ? "he" : "en";
}

/* Looks up a single dictionary entry for the active language - for strings
   app.js sets itself at runtime (form validation, result labels) rather than
   static markup, which the data-i18n/-placeholder/-aria walk above already
   covers. Falls back to Hebrew if the key or language is ever missing. */
export function t(key) {
  const entry = I18N[key];
  if (!entry) return "";
  return entry[getActiveLang()] || entry.he;
}

/* One string per language, written inline at the call site: the Hebrew room keeps the
   exact text it always showed (often "עברית · English"), the English room gets English
   only. For runtime copy app.js builds around live values (toasts, status lines, error
   messages) - static markup belongs in the I18N table and its data-i18n walk. */
export function byLang(he, en) {
  return getActiveLang() === "en" ? en : he;
}

/* t() with {placeholders}. The stock copy is the first string in this file whose text
   depends on runtime VALUES (which size sold out, which two are left), and the two
   languages do not agree on where those values sit in the sentence - Hebrew opens
   "המידה המומלצת שלך היא L" while English closes "...is L" - so concatenating fragments
   around them in app.js would have to encode Hebrew word order in JavaScript. Named
   placeholders keep each language's full sentence intact inside its own dictionary
   entry, where a translator can reorder it freely.

   A MISSING VALUE LEAVES THE PLACEHOLDER'S KEY UNSUBSTITUTED RATHER THAN PRINTING
   "undefined" - callers pick a key whose placeholders they can all fill (see
   renderStockNotice's four-key split in app.js), so an unsubstituted token showing up
   on screen is a visible bug report rather than a silently plausible sentence. */
export function tf(key, vars) {
  const raw = t(key);
  if (!raw || !vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name) =>
    (vars[name] === undefined || vars[name] === null) ? match : String(vars[name]));
}

/* Walks every tagged node and swaps in the active language's copy. Re-run on
   load and on every toggle - cheap (a few dozen small elements) and keeps
   text/placeholder/aria-label in sync without any per-element bookkeeping. */
function applyI18nText(lang) {
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const entry = I18N[el.dataset.i18n];
    if (entry) el.innerHTML = entry[lang] || entry.he;
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const entry = I18N[el.dataset.i18nPlaceholder];
    if (entry) el.placeholder = entry[lang] || entry.he;
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    const entry = I18N[el.dataset.i18nAria];
    if (entry) el.setAttribute("aria-label", entry[lang] || entry.he);
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const entry = I18N[el.dataset.i18nTitle];
    if (entry) el.setAttribute("title", entry[lang] || entry.he);
  });
  document.querySelectorAll("[data-i18n-alt]").forEach((el) => {
    const entry = I18N[el.dataset.i18nAlt];
    if (entry) el.setAttribute("alt", entry[lang] || entry.he);
  });
}

/* Core DOM applicator - the only place that actually writes the language to
   the page. <html lang/dir> is safe to set immediately (the <html> element
   exists as soon as the parser sees the opening tag); the text/placeholder/
   aria walk needs real body content to query against, so if the document is
   still mid-parse this defers that part to DOMContentLoaded instead of
   silently querying an empty/partial DOM and losing the update. */
export function applyLanguage(lang) {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "he" ? "rtl" : "ltr";

  const applyText = () => {
    applyI18nText(lang);
    console.log("Applying language:", lang);
    /* ── REPAINT THE STRINGS THIS WALK CANNOT SEE ──────────────────────────────
       applyI18nText() above only rewrites nodes carrying data-i18n, i.e. STATIC
       markup. Anything app.js wrote itself through t() - the result label, the
       size display's "אין התאמה", and now the out-of-stock sentence - has no
       data-i18n attribute to match (the stock one CANNOT have a static one: it
       interpolates live size tokens), so a toggle used to leave those in the
       previous language until something else happened to recompute them.

       Invisible on a two-word label; a whole Hebrew sentence stranded under an
       English form is not. Announced as an event rather than imported and called,
       because i18n.js is imported BY app.js - a call in the other direction would
       close an import cycle. app.js listens and re-runs its own painters; nothing
       here needs to know which they are. */
    try {
      document.dispatchEvent(new CustomEvent("pear:languagechanged", { detail: { lang } }));
    } catch {}
  };

  if (document.body) {
    applyText();
  } else if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyText, { once: true });
  } else {
    applyText();
  }
}

/* Persistence wrapper around applyLanguage(). explicit:true marks this as a
   deliberate visitor choice (toggle click) - it is the ONLY thing that can
   ever stop a later geo-IP check from overriding app_lang on the next boot.
   Never set explicit:true from anywhere except an actual click handler. */
export function setLanguage(lang, { explicit = false } = {}) {
  try {
    // Force-clear first, then write fresh - guarantees no stale value (from
    // this key or any earlier scheme) can linger under a partial write.
    localStorage.removeItem(LANG_KEY);
    localStorage.setItem(LANG_KEY, lang);
    if (explicit) localStorage.setItem(LANG_EXPLICIT_KEY, "true");
  } catch {}
  applyLanguage(lang);
}

/* ── Geo-IP country lookup ────────────────────────────────────────────────
   Multiple independent providers race in parallel; whichever answers first
   wins. GEO_BUDGET_MS is a SHARED ceiling across every provider combined
   (not per-provider) so a slow VPN/mobile connection still gets the full
   ~4s window rather than each provider eating its own separate timeout.
   Resolves to a 2-letter ISO country code, or null if every provider fails
   or the whole lookup blows the budget - callers must treat null as "assume
   not Israel" per the fallback policy. */
const GEO_PROVIDERS = [
  { url: "https://ipapi.co/json/", parse: (d) => d && d.country_code },
  { url: "https://ipwho.is/", parse: (d) => d && d.country_code },
  { url: "https://get.geojs.io/v1/ip/country.json", parse: (d) => d && d.country },
];
const GEO_BUDGET_MS = 4000;

async function detectCountryCode() {
  const controller = new AbortController();

  const attempts = GEO_PROVIDERS.map(async (provider) => {
    const res = await fetch(provider.url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`geo-ip provider HTTP ${res.status}: ${provider.url}`);
    const data = await res.json();
    const code = provider.parse(data);
    if (!code || typeof code !== "string" || code.length !== 2) {
      throw new Error(`geo-ip provider returned no usable country: ${provider.url}`);
    }
    return code.toUpperCase();
  });

  const firstSuccess = (Promise.any ? Promise.any(attempts) : raceAllSettledForFirstSuccess(attempts))
    .catch(() => null);

  const budgetTimeout = new Promise((resolve) => {
    setTimeout(() => resolve(null), GEO_BUDGET_MS);
  });

  const result = await Promise.race([firstSuccess, budgetTimeout]);
  controller.abort(); // stop any providers still in flight, win or lose
  return result;
}

/* Promise.any fallback for older runtimes that lack it - resolves with the
   first attempt to fulfil, or null if every attempt rejects. */
function raceAllSettledForFirstSuccess(promises) {
  return new Promise((resolve) => {
    let pending = promises.length;
    if (!pending) { resolve(null); return; }
    promises.forEach((p) => {
      p.then(resolve).catch(() => { if (--pending === 0) resolve(null); });
    });
  });
}

/* ── The language button (index.html #langSwitch) ─────────────────────────────
   One button that names the OTHER language, and switches to it. */
function syncLangSwitchUI(lang) {
  const btn = document.getElementById("langSwitch");
  if (!btn) return;
  btn.textContent = lang === "he" ? "EN" : "עב";
  btn.setAttribute("aria-label", lang === "he" ? "English" : "עברית");
  btn.setAttribute("lang", lang === "he" ? "en" : "he");
}

export function setupLangToggle() {
  syncLangSwitchUI(getActiveLang());
  const btn = document.getElementById("langSwitch");
  if (!btn || btn.dataset.wired) return;
  btn.dataset.wired = "1";
  btn.addEventListener("click", () => {
    const lang = getActiveLang() === "he" ? "en" : "he";
    setLanguage(lang, { explicit: true });
    syncLangSwitchUI(lang);
  });
}

/* Boot entry point - runs once, at this module's top level (see the call at
   the very end of this file), independent of app.js's init()/
   DOMContentLoaded, so the geo-IP fetch fires as early in the page's life as
   possible. */
function initLanguage() {
  let explicit = false, stored = null;
  try {
    explicit = localStorage.getItem(LANG_EXPLICIT_KEY) === "true";
    stored = localStorage.getItem(LANG_KEY);
  } catch {}

  // Immediate paint: a genuine prior toggle click, else the pre-geo-IP guess -
  // never a flash of the raw markup default while we wait on the network.
  const initialLang = explicit && stored ? stored : getActiveLang();
  applyLanguage(initialLang);
  syncLangSwitchUI(initialLang);

  if (explicit && stored) {
    console.log("[PEAR i18n] explicit choice on file:", stored, "- skipping geo-IP");
    return; // a real click always wins - skip geo-IP entirely
  }

  detectCountryCode().then((country) => {
    // Re-check: the visitor may have clicked a toggle button while this was
    // still in flight, which must win over whatever geo-IP just decided.
    let explicitNow = false;
    try { explicitNow = localStorage.getItem(LANG_EXPLICIT_KEY) === "true"; } catch {}
    if (explicitNow) return;

    const lang = country === "IL" ? "he" : "en"; // any failure/timeout (country===null) -> "en"
    console.log("Detected Country:", country, "Applying language:", lang);
    setLanguage(lang, { explicit: false });
    syncLangSwitchUI(lang);
  });
}
initLanguage();
