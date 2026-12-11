// ==UserScript==
// @name         PEAR - בדיקה פרטית על FOX
// @namespace    pear-ai.io
// @version      1.0
// @description  מוסיף את כפתור המדידה בעמודי מוצר של FOX, רק בדפדפן שבו הותקן
// @match        https://fox.co.il/*
// @match        https://www.fox.co.il/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==
(function () {
  if (location.pathname.indexOf('/products/') === -1) return;
  if (document.querySelector('script[src*="pear-widget"]')) return;
  // רק הכפתור של המוצר הראשי: הכפתורים ליד מוצרים מומלצים מוסתרים
  var css = document.createElement('style');
  css.textContent = '.pear-widget-btn:not(form.product__form .pear-widget-btn){display:none!important}';
  document.head.appendChild(css);
  var s = document.createElement('script');
  s.src = 'https://app.pear-ai.io/widget/pear-widget.js';
  s.setAttribute('data-pear-key', 'FOX-PREVIEW');   // לא TEST - מתנהג כמו אצל קונה
  document.head.appendChild(s);
})();
