/* Shopper passkeys (CLAUDE.md §7.43): after the e-mailed code has proved an address once, the shopper may add a
   passkey, and signs in with face or fingerprint from then on. The code always stays as the other way in.

   The four steps, all POST, all answered to our own page only:
     /api/passkey/register-options  { ticket }                    -> { options, state }
     /api/passkey/register          { ticket, state, credential } -> { ok }
     /api/passkey/login-options     {}                            -> { options, state }
     /api/passkey/login             { state, credential, deviceId } -> { ok, user }

   ticket  the proof of the code. Only /api/verify-otp makes one, ten minutes, signed. Without it nobody can put a
           passkey on an account - the page saying "verified" is not proof.
   state   the signed challenge. Serverless instances share no memory, so it travels with the page; it is used up
           by last_challenge_ms: a passkey accepts only a challenge newer than its last one.

   A passkey belongs to one host (the rp id), so a preview's passkeys and production's are separate.
   No table, no secret or no database -> 503, and the room shows no passkey button at all. */
import crypto from "node:crypto";
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from "@simplewebauthn/server";

export const TICKET_TTL_MS = 10 * 60_000;
export const STATE_TTL_MS  = 10 * 60_000;
const MAX_PER_USER = 10;
const MISSING_RETRY_MS = 60_000;

const TABLE = "user_passkeys";
const isMissing = (e) => /^(42P01|PGRST205)$/.test((e && e.code) || "");
const reply = (status, body) => ({ status, body });
const refuse = (status, error) => reply(status, { ok: false, error });

export function createPasskeyService({ getClient, findUserByEmail, publicUser, mayEmbed = () => true,
  env = process.env, now = Date.now, log = console }) {

  /* Derived from the brand passes' secret, under its own label: a brand pass can never pass for a ticket. */
  const key = () => {
    const s = String(env.BRAND_TOKEN_SECRET || "").trim();
    return s.length >= 32 ? crypto.createHmac("sha256", s).update("pear-passkey-v1").digest() : null;
  };
  const mac = (body, k) => crypto.createHmac("sha256", k).update(body).digest("base64url");
  function seal(kind, data, ttlMs) {
    const k = key();
    if (!k) return null;
    const body = Buffer.from(JSON.stringify({ ...data, k: kind, e: now() + ttlMs })).toString("base64url");
    return `${body}.${mac(body, k)}`;
  }
  function open(kind, token) {
    const k = key();
    const [body, sig, extra] = typeof token === "string" && token.length < 4096 ? token.split(".") : [];
    if (!k || !body || !sig || extra !== undefined) return null;
    const want = Buffer.from(mac(body, k)), got = Buffer.from(sig);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    try {
      const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      return p.k === kind && p.e > now() ? p : null;
    } catch { return null; }
  }

  /** The proof that this address answered its code. null when passkeys are not set up. */
  const ticketFor = (email) => (email ? seal("ticket", { m: email }, TICKET_TTL_MS) : null);

  let tableSeen = false, missingAt = -Infinity;
  async function available() {
    if (!key() || !getClient()) return false;
    if (tableSeen) return true;
    if (now() - missingAt < MISSING_RETRY_MS) return false;
    const { error } = await getClient().from(TABLE).select("credential_id").limit(1);
    if (!error) return (tableSeen = true);
    missingAt = now();
    log.warn(`[passkey] off: ${isMissing(error) ? "the table is missing - run archive/supabase_setup_v24.sql" : error.message}`);
    return false;
  }

  const rpIdOf = (origin) => new URL(origin).hostname;
  /* Inside a store's page Chrome and Firefox also sign the store's address. It must be a store of the pass. */
  function topOriginOf(credential, brandToken) {
    try {
      const top = JSON.parse(Buffer.from(credential.response.clientDataJSON, "base64url").toString("utf8")).topOrigin;
      return typeof top === "string" && mayEmbed(brandToken, top) ? top : undefined;
    } catch { return undefined; }
  }

  async function registerOptions({ body, origin }) {
    const t = open("ticket", body.ticket);
    if (!t) return refuse(401, "expired");
    const user = await findUserByEmail(t.m);
    if (!user) return refuse(404, "not_found");
    const { data, error } = await getClient().from(TABLE).select("credential_id, transports")
      .eq("user_id", user.id).eq("rp_id", rpIdOf(origin));
    if (error) throw new Error(error.message);
    if (data.length >= MAX_PER_USER) return refuse(409, "too_many");
    const options = await generateRegistrationOptions({
      rpName: "PEAR", rpID: rpIdOf(origin),
      userID: new Uint8Array(Buffer.from(String(user.id))), userName: user.email, userDisplayName: user.name || user.email,
      attestationType: "none",
      excludeCredentials: data.map((c) => ({ id: c.credential_id, transports: c.transports || undefined })),
      /* The device's own face, fingerprint or screen lock - and findable without typing an address. */
      authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required", userVerification: "required" },
    });
    return reply(200, { ok: true, options, state: seal("register", { c: options.challenge, u: user.id, o: origin }, STATE_TTL_MS) });
  }

  async function register({ body, origin, brandToken }) {
    const t = open("ticket", body.ticket), s = open("register", body.state);
    if (!t || !s || s.o !== origin) return refuse(401, "expired");
    const user = await findUserByEmail(t.m);
    if (!user || user.id !== s.u) return refuse(404, "not_found");
    let info;
    try {
      const v = await verifyRegistrationResponse({
        response: body.credential, expectedChallenge: s.c, expectedOrigin: origin, expectedRPID: rpIdOf(origin),
        expectedTopOrigin: topOriginOf(body.credential, brandToken), requireUserVerification: true,
      });
      if (!v.verified) return refuse(400, "not_verified");
      info = v.registrationInfo.credential;
    } catch (e) {
      log.warn(`[passkey] register refused: ${e?.message || e}`);
      return refuse(400, "not_verified");
    }
    const { error } = await getClient().from(TABLE).insert([{
      credential_id: info.id, user_id: user.id, rp_id: rpIdOf(origin),
      public_key: Buffer.from(info.publicKey).toString("base64url"), counter: info.counter,
      transports: info.transports || [],
    }]);
    if (error && error.code === "23505") {           // the same answer sent twice is one passkey, never a second owner
      const { data } = await getClient().from(TABLE).select("user_id").eq("credential_id", info.id).maybeSingle();
      if (!data || data.user_id !== user.id) return refuse(409, "taken");
    } else if (error) throw new Error(error.message);
    log.log(`[passkey] added for user ${user.id}`);
    return reply(200, { ok: true });
  }

  async function loginOptions({ origin }) {
    const options = await generateAuthenticationOptions({ rpID: rpIdOf(origin), userVerification: "required" });
    return reply(200, { ok: true, options, state: seal("login", { c: options.challenge, o: origin, t: now() }, STATE_TTL_MS) });
  }

  async function login({ body, origin, brandToken }) {
    const s = open("login", body.state);
    if (!s || s.o !== origin) return refuse(401, "expired");
    const deviceId = String(body.deviceId || "").trim().slice(0, 64);
    const id = body.credential && body.credential.id;
    if (!deviceId || typeof id !== "string" || id.length > 2048) return refuse(400, "bad_request");
    const db = getClient();
    const { data: row, error } = await db.from(TABLE).select("*").eq("credential_id", id).eq("rp_id", rpIdOf(origin)).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return refuse(404, "unknown_passkey");
    let auth;
    try {
      const v = await verifyAuthenticationResponse({
        response: body.credential, expectedChallenge: s.c, expectedOrigin: origin, expectedRPID: rpIdOf(origin),
        expectedTopOrigin: topOriginOf(body.credential, brandToken), requireUserVerification: true,
        credential: { id: row.credential_id, publicKey: new Uint8Array(Buffer.from(row.public_key, "base64url")),
          counter: Number(row.counter) || 0, transports: row.transports || undefined },
      });
      if (!v.verified) return refuse(400, "not_verified");
      auth = v.authenticationInfo;
    } catch (e) {
      log.warn(`[passkey] sign-in refused: ${e?.message || e}`);
      return refuse(400, "not_verified");
    }
    /* One statement, so of two copies of the same answer only one can match. */
    const { data: used, error: e2 } = await db.from(TABLE)
      .update({ counter: auth.newCounter, last_challenge_ms: s.t, last_used_at: new Date(now()).toISOString() })
      .eq("credential_id", id).lt("last_challenge_ms", s.t).select("user_id");
    if (e2) throw new Error(e2.message);
    if (!used || !used.length) return refuse(401, "expired");
    const { data: user, error: e3 } = await db.from("users").update({ device_id: deviceId }).eq("id", row.user_id).select("*").maybeSingle();
    if (e3) throw new Error(e3.message);
    if (!user) return refuse(404, "unknown_passkey");
    log.log(`[passkey] sign-in: user ${user.id}`);
    return reply(200, { ok: true, user: await publicUser(user) });
  }

  const STEPS = { "register-options": registerOptions, register, "login-options": loginOptions, login };

  /** Express handler for POST /api/passkey/:step. `originOf` answers our own page's origin or null. */
  const handler = (originOf) => async (req, res) => {
    res.set("Cache-Control", "no-store");
    const step = Object.hasOwn(STEPS, req.params.step) ? STEPS[req.params.step] : null;
    if (!step) return res.status(404).json({ ok: false, error: "not_found" });
    const origin = originOf(req);
    if (!origin) return res.status(403).json({ ok: false, error: "forbidden" });
    try {
      if (!(await available())) return res.status(503).json({ ok: false, error: "unavailable" });
      const r = await step({ body: req.body || {}, origin, brandToken: req.headers["x-pear-brand"] });
      return res.status(r.status).json(r.body);
    } catch (e) {
      log.error(`[passkey] ${req.params.step} failed: ${e?.message || e}`);
      return res.status(500).json({ ok: false, error: "failed" });
    }
  };

  return { ticketFor, handler };
}
