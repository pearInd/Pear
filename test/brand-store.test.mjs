/* A session is filed under the store of the brand whose pass it carries (lib/brands.js storeOf). */
import assert from "node:assert/strict";
import { createBrandService, signBrandToken } from "../lib/brands.js";

const SECRET = "x".repeat(40);
process.env.BRAND_TOKEN_SECRET = SECRET;
const fox = { id: "b1", name: "FOX", allowed_domains: ["fox.co.il"], store_name: null };
let rows = [fox], fail = false;
const client = { from: () => ({ select: () => ({ eq: async (_c, id) =>
  fail ? { data: null, error: { message: "down" } } : { data: rows.filter((r) => r.id === id), error: null } }) }) };
let t = Date.parse("2026-12-23T12:00:00Z");
const make = () => createBrandService({ getClient: () => client, now: () => t, env: process.env, log: { log() {}, warn() {}, error() {} } });

const token = signBrandToken(fox, SECRET, t);
assert.equal(await make().storeOf(token), "FOX", "no store_name: the brand's name");
rows = [{ ...fox, store_name: "FOX IL" }];
assert.equal(await make().storeOf(token), "FOX IL", "store_name wins");
assert.equal(await make().storeOf(undefined), null, "no pass: untagged");
assert.equal(await make().storeOf(token + "x"), null, "forged pass: untagged");
fail = true;
assert.equal(await make().storeOf(token), null, "a failed read never throws");
console.log("brand-store: 5 passed");
