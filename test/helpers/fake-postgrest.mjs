/* A few tables in memory behind the REST dialect @supabase/supabase-js speaks - only what the user and passkey
   routes ask (select, eq, lt, order, limit, insert, update). fetch() for a client in a test; the same function can
   sit behind an http server for a browser run. */
export function fakePostgrest(tables, unique = {}) {
  const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  return async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url), name = url.pathname.split("/").pop();
    const headers = new Headers(init.headers), rows = tables[name];
    if (!rows) return json(404, { code: "PGRST205", message: `no table ${name}` });
    if (init.method === "POST") {
      const add = [].concat(JSON.parse(init.body));
      for (const r of add) if (rows.some((x) => x[unique[name]] === r[unique[name]])) return json(409, { code: "23505", message: "duplicate key" });
      for (const r of add) rows.push({ ...(name === "users" ? { id: crypto.randomUUID(), created_at: new Date().toISOString() } : { last_challenge_ms: 0 }), ...r });
      return json(201, /object/.test(headers.get("Accept") || "") ? rows.at(-1) : rows.slice(-add.length));
    }
    const tests = [...url.searchParams].filter(([k]) => !/^(select|order|limit|columns)$/.test(k)).map(([k, v]) => {
      const [, op, want] = /^(eq|lt)\.(.*)$/s.exec(v);
      return (r) => (op === "eq" ? String(r[k]) === want : Number(r[k]) < Number(want));
    });
    let hit = rows.filter((r) => tests.every((f) => f(r)));
    if (init.method === "PATCH") for (const r of hit) Object.assign(r, JSON.parse(init.body));
    if (url.searchParams.get("limit")) hit = hit.slice(0, Number(url.searchParams.get("limit")));
    if (init.method === "PATCH" && !/representation/.test(headers.get("Prefer") || "")) return json(204);
    if (/object/.test(headers.get("Accept") || "")) return hit.length === 1 ? json(200, hit[0]) : json(406, { code: "PGRST116", details: `Results contain ${hit.length} rows`, message: "not one row" });
    return json(200, hit);
  };
}
