// The key alone themes the ROOM (2026-12-23): brand colour from the server, else the cart button's. The button keeps its own.
import fs from "node:fs";
import { JSDOM } from "jsdom";
const src = fs.readFileSync(new URL("../widget/pear-widget.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error("  x " + m); } };
const HTML = `<!doctype html><html lang="he" dir="rtl"><head><meta property="og:image" content="https://cdn.shop.test/p/shirt-front.jpg"></head><body>
<h1>חולצת טי</h1><img src="https://cdn.shop.test/p/shirt-front.jpg" width="600" height="800">
<form action="/cart/add"><button name="add" type="submit" style="background-color: rgb(0, 0, 0); font-family: Rubik-Regular">הוסף לעגלה</button></form>
<form action="/cart"><button name="checkout" type="submit">לתשלום</button></form></body></html>`;

async function run(answer, attrs = "", { saved, delay = 0 } = {}) {
  const dom = new JSDOM(HTML, { url: "https://shop.test/products/a", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = (u) => new Promise((res) => setTimeout(() => res({ ok: true, json: () => Promise.resolve(String(u).includes("brand-session") ? answer : {}) }), String(u).includes("brand-session") ? delay : 0));
  if (saved) w.sessionStorage.setItem("pear_brand_token:pk_" + "a".repeat(32), JSON.stringify(saved));
  w.console.log = w.console.warn = () => {};
  const tag = w.document.createElement("script");
  tag.setAttribute("src", "https://app.pear-ai.io/widget/pear-widget.js");
  tag.setAttribute("data-pear-key", "pk_" + "a".repeat(32));
  for (const [k, v] of attrs) tag.setAttribute(k, v);
  Object.defineProperty(w.document, "currentScript", { configurable: true, get: () => tag });
  w.eval(src);
  await new Promise((r) => setTimeout(r, delay ? 20 : 300));   // delay: press before the pass lands
  const buttons = w.document.querySelectorAll(".pear-widget-btn");
  buttons[0]?.click();
  await new Promise((r) => setTimeout(r, 100 + delay));
  const frame = w.document.querySelector("iframe");
  const out = { buttons: buttons.length, style: buttons[0]?.style, url: frame ? new URL(frame.src).searchParams : null };
  w.close();
  return out;
}

const session = (color) => ({ ok: true, token: "bt1.x.y", expires_in: 1800, color });
const red = await run(session("#e21836"));
ok(red.buttons === 1, "one button, beside add-to-cart and not beside checkout: " + red.buttons);
ok(!red.style.color && !red.style.background && !red.style.border, "the store-page button is not recoloured (stays black)");
ok(red.url.get("theme_primary") === "#e21836" && red.url.get("theme_accent") === "#e21836", "room themed in the brand colour");
ok(red.url.get("theme_font") === "Rubik", "room takes the cart button's typeface: " + red.url.get("theme_font"));
const own = await run(session(undefined));
ok(own.url.get("theme_primary") === "#000000", "no admin colour: the cart button's own colour");
const tagged = await run(session("#e21836"), [["data-pear-theme", "fox"]]);
ok(tagged.url.get("theme") === "fox" && !tagged.url.get("theme_primary"), "an attribute on the tag wins");
const none = await run({ ok: false, reason: "missing_key", enforced: false });
ok(!none.url.get("theme_primary") && none.style.border === "", "no token: no theme");
const stale = await run(session("#e21836"), "", { saved: { t: "bt1.old.pass", e: Date.now() + 1500000 } });
ok(stale.url.get("theme_primary") === "#e21836", "a saved pass with no colour is asked again, never themed black: " + stale.url.get("theme_primary"));
const early = await run(session("#e21836"), "", { delay: 300 });
ok(early.url?.get("theme_primary") === "#e21836", "a press before the pass lands still opens themed: " + early.url?.get("theme_primary"));
console.log(`store-look: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
