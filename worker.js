// Followlandia Poster: server side of the studio's own TikTok integration.
// Secret TT_CLIENT_SECRET is stored as a Worker secret and never leaves this Worker.
const ORIGIN = "https://stilmonster-source.github.io";
const SITE = ORIGIN + "/sf-legal/";
const CLIENT_KEY = "sbawbkmqzzpoid7lva";
const API = "https://open.tiktokapis.com";

function cors(extra) {
  return Object.assign({
    "Access-Control-Allow-Origin": ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  }, extra || {});
}
function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: cors({ "Content-Type": "application/json" }) });
}
async function tt(path, token, body, method) {
  const r = await fetch(API + path, {
    method: method || "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json; charset=UTF-8" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

// Fetch the studio's own test clip from the studio website and upload it to TikTok in one chunk.
async function sendVideo(token, mode, title) {
  const clip = await fetch(SITE + "sample.mp4");
  if (!clip.ok) return { ok: false, step: "clip", status: clip.status };
  const bytes = await clip.arrayBuffer();
  const size = bytes.byteLength;
  const source_info = { source: "FILE_UPLOAD", video_size: size, chunk_size: size, total_chunk_count: 1 };
  let init;
  if (mode === "draft") {
    init = await tt("/v2/post/publish/inbox/video/init/", token, { source_info });
  } else {
    const info = await tt("/v2/post/publish/creator_info/query/", token, null);
    const opts = (info.data && info.data.data && info.data.data.privacy_level_options) || [];
    const privacy = opts.indexOf("SELF_ONLY") >= 0 ? "SELF_ONLY" : opts[0];
    init = await tt("/v2/post/publish/video/init/", token, {
      post_info: { title: title || "Followlandia test clip", privacy_level: privacy,
        disable_duet: true, disable_comment: true, disable_stitch: true },
      source_info,
    });
  }
  const d = init.data && init.data.data;
  if (!d || !d.upload_url) return { ok: false, step: "init", status: init.status, error: init.data && init.data.error };
  const up = await fetch(d.upload_url, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(size), "Content-Range": "bytes 0-" + (size - 1) + "/" + size },
    body: bytes,
  });
  return { ok: up.status === 201 || up.status === 200, step: "upload", status: up.status, publish_id: d.publish_id };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors() });
    if (request.headers.get("Origin") !== ORIGIN) return json({ error: "origin not allowed" }, 403);
    if (request.method !== "POST") return json({ error: "POST only" }, 405);
    const url = new URL(request.url);
    let body = {};
    try { body = await request.json(); } catch (e) {}

    if (url.pathname === "/exchange") {
      if (!body.code) return json({ error: "code missing" }, 400);
      const form = new URLSearchParams({
        client_key: CLIENT_KEY, client_secret: env.TT_CLIENT_SECRET, code: body.code,
        grant_type: "authorization_code", redirect_uri: SITE,
      });
      const r = await fetch(API + "/v2/oauth/token/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
      const d = await r.json().catch(() => ({}));
      if (!d.access_token) return json({ error: d.error || "exchange failed", error_description: d.error_description }, 400);
      // refresh_token: shown once on the owner's own page so he can paste it straight into the GitHub secret
      // SF_TT_REFRESH_TOKEN_SF1 (the studio's posting job renews the access token from it). Never stored here.
      return json({ access_token: d.access_token, expires_in: d.expires_in, scope: d.scope,
        refresh_token: d.refresh_token, refresh_expires_in: d.refresh_expires_in, client_key: CLIENT_KEY });
    }

    const token = body.access_token;
    if (!token) return json({ error: "access_token missing" }, 400);

    if (url.pathname === "/me") {
      const fields = "open_id,display_name,avatar_url,bio_description,is_verified,profile_deep_link,follower_count,following_count,likes_count,video_count";
      const r = await tt("/v2/user/info/?fields=" + fields, token, null, "GET");
      return json(r.data, r.status);
    }
    if (url.pathname === "/videos") {
      const r = await tt("/v2/video/list/?fields=id,title,create_time,share_url,view_count", token, { max_count: 5 });
      return json(r.data, r.status);
    }
    if (url.pathname === "/draft" || url.pathname === "/post") {
      const res = await sendVideo(token, url.pathname === "/draft" ? "draft" : "direct", body.title);
      return json(res, res.ok ? 200 : 502);
    }
    return json({ error: "not found" }, 404);
  },
};
