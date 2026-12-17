(function (root) {
  "use strict";
  const scope = new URL(".", location.href).pathname;
  const configKey = `edificios-supabase-config:${scope}`;
  const sessionKey = `edificios-supabase-session:${scope}`;
  const BUCKET = "edificios-photos";
  let config = root.EDIFICIOS_SUPABASE || {};
  let session = null;
  let refreshTask = null;
  try { config = JSON.parse(localStorage.getItem(configKey)) || config; session = JSON.parse(localStorage.getItem(sessionKey)); } catch {}
  const known = new Map();
  let saveQueue = Promise.resolve();
  function configure(url, key) {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" || !key.trim().startsWith("sb_publishable_")) throw new Error("Introduce la URL HTTPS y la clave pública sb_publishable_ de tu proyecto.");
    if (parsed.origin !== config.url || key.trim() !== config.key) logoutLocal();
    config = { url: parsed.origin, key: key.trim() };
    localStorage.setItem(configKey, JSON.stringify(config));
  }
  function logoutLocal() { session = null; known.clear(); photoCache.clear(); localStorage.removeItem(sessionKey); }
  function remember(value) { session = { ...value, expires_at: value.expires_at || Math.floor(Date.now() / 1000) + value.expires_in }; localStorage.setItem(sessionKey, JSON.stringify(session)); }
  async function raw(path, options = {}, token) {
    if (!config.url || !config.key) throw new Error("Configura Supabase antes de conectar.");
    const headers = { apikey: config.key, ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(config.url + path, { ...options, headers });
    if (!response.ok) {
      let detail = "";
      try { const body = await response.json(); detail = body.message || body.msg || body.error_description || body.error || ""; } catch {}
      if (detail.includes("EDIFICIOS_CONCURRENT")) throw new Error("El proyecto ha cambiado en otro dispositivo. Vuelve a abrirlo o repite la transferencia para revisar los cambios.");
      throw new Error(detail || `Error de conexión (${response.status}).`);
    }
    if (response.status === 204) return null;
    return response;
  }
  async function token() {
    if (!session) throw new Error("Inicia sesión con tu usuario de Supabase.");
    if (session.expires_at < Date.now() / 1000 + 60) {
      if (!refreshTask) refreshTask = (async () => {
        const response = await raw("/auth/v1/token?grant_type=refresh_token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: session.refresh_token }) });
        remember(await response.json());
      })().finally(() => { refreshTask = null; });
      await refreshTask;
    }
    return session.access_token;
  }
  async function api(path, options) { return raw(path, options, await token()); }
  async function login(email, password) {
    const response = await raw("/auth/v1/token?grant_type=password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
    remember(await response.json());
    return session.user;
  }
  async function logout() {
    try { if (session) await api("/auth/v1/logout", { method: "POST" }); } finally { logoutLocal(); }
  }
  async function list() {
    const response = await api("/rest/v1/edificios_projects?select=id,name,data1,data2,revision,updated_at&order=updated_at.desc");
    return response.json();
  }
  async function create(name, id = crypto.randomUUID(), data1 = "", data2 = "") {
    const response = await api("/rest/v1/edificios_projects", { method: "POST", headers: { "Content-Type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ id, user_id: session.user.id, name, data1, data2 }) });
    return (await response.json())[0];
  }
  const objectPath = (path) => path.split("/").map(encodeURIComponent).join("/");
  const photoCache = new Map();
  async function decodePhoto(photo) {
    if (!photo || typeof photo === "string") return photo || "";
    if (!photo.path) throw new Error("Referencia de foto no válida.");
    if (photoCache.has(photo.path)) return photoCache.get(photo.path);
    const response = await api(`/storage/v1/object/authenticated/${BUCKET}/${objectPath(photo.path)}`);
    const blob = await response.blob();
    const value = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
    photoCache.set(photo.path, value);
    return value;
  }
  async function encodePhoto(photo, projectId) {
    if (!photo) return "";
    if (typeof photo !== "string") return photo;
    if (!photo.startsWith("data:image/")) throw new Error("La foto no es una imagen guardada en la ficha.");
    const blob = await (await fetch(photo)).blob();
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map((x) => x.toString(16).padStart(2, "0")).join("");
    const extension = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
    const path = `${session.user.id}/${projectId}/${hash}.${extension}`;
    await api(`/storage/v1/object/${BUCKET}/${objectPath(path)}`, { method: "POST", headers: { "Content-Type": blob.type, "x-upsert": "true" }, body: blob });
    photoCache.set(path, photo);
    return { path };
  }
  async function get(id) {
    const response = await api(`/rest/v1/edificios_projects?id=eq.${encodeURIComponent(id)}&select=*`);
    const project = (await response.json())[0];
    if (!project) throw new Error("El proyecto no existe o no tienes permiso.");
    const all = [];
    for (let offset = 0; ; offset += 500) {
      const page = await api(`/rest/v1/edificios_records?project_id=eq.${encodeURIComponent(id)}&select=record_id,payload&order=record_id&offset=${offset}&limit=500`);
      const rows = await page.json();
      for (const row of rows) {
        const record = { ...row.payload, id: row.record_id };
        record.photos = await Promise.all((record.photos || ["", ""]).map(decodePhoto));
        record.extraPhotos = await Promise.all((record.extraPhotos || []).map(decodePhoto));
        all.push(record);
      }
      if (rows.length < 500) break;
    }
    // Detect a project changed during paginated photo loading.
    const check = await api(`/rest/v1/edificios_projects?id=eq.${encodeURIComponent(id)}&select=revision`);
    const current = (await check.json())[0];
    if (!current || current.revision !== project.revision) throw new Error("El proyecto ha cambiado mientras se abría. Vuelve a intentarlo.");
    return { ...project, records: all };
  }
  async function commit(project, expectedRevision) {
    const remoteRecords = [];
    for (const original of project.records) {
      const record = JSON.parse(JSON.stringify(original));
      record.photos = await Promise.all((record.photos || ["", ""]).map((photo) => encodePhoto(photo, project.id)));
      record.extraPhotos = await Promise.all((record.extraPhotos || []).map((photo) => encodePhoto(photo, project.id)));
      remoteRecords.push(record);
    }
    const response = await api("/rest/v1/rpc/edificios_commit_project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ p_id: project.id, p_revision: expectedRevision, p_name: project.name, p_data1: project.data1 || "", p_data2: project.data2 || "", p_records: remoteRecords }) });
    const revision = await response.json();
    return { ...project, revision };
  }
  async function remove(id, revision) {
    const paths = [];
    try {
      for (let offset = 0; ; offset += 100) {
        const response = await api(`/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix: `${session.user.id}/${id}`, limit: 100, offset }) });
        const objects = await response.json();
        paths.push(...objects.map((item) => `${session.user.id}/${id}/${item.name}`));
        if (objects.length < 100) break;
      }
    } catch { /* Project deletion remains possible when storage listing is unavailable. */ }
    await api("/rest/v1/rpc/edificios_delete_project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ p_id: id, p_revision: revision }) });
    // Objects stay private and cannot be read after project deletion. Purge only this folder.
    try {
      for (let offset = 0; offset < paths.length; offset += 100) {
        await api(`/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths.slice(offset, offset + 100) }) });
      }
    } catch { /* A storage cleanup failure must not resurrect a deleted project. */ }
  }
  async function loadAll() {
    const result = [];
    for (const item of await list()) {
      const project = await get(item.id);
      known.set(project.id, JSON.parse(JSON.stringify(project)));
      result.push(project);
    }
    return result;
  }
  function saveAll(projects) {
    const snapshot = JSON.parse(JSON.stringify(projects));
    const task = saveQueue.then(async () => {
      for (const project of snapshot) {
        const prior = known.get(project.id);
        const content = (value) => JSON.stringify({ name: value.name, data1: value.data1 || "", data2: value.data2 || "", records: value.records });
        if (prior && content(prior) === content(project)) continue;
        let revision = prior?.revision;
        if (revision === undefined) {
          const created = await create(project.name, project.id, project.data1, project.data2);
          revision = created.revision;
          known.set(project.id, { ...created, records: [] });
        }
        const saved = await commit(project, revision);
        known.set(project.id, JSON.parse(JSON.stringify(saved)));
      }
      for (const [id, prior] of [...known]) {
        if (!snapshot.some((project) => project.id === id)) { await remove(id, prior.revision); known.delete(id); }
      }
    });
    saveQueue = task.catch(() => {});
    return task;
  }
  root.EdificiosCloud = { configure, login, logout, list, create, get, commit, remove, loadAll, saveAll, get config() { return config; }, get user() { return session?.user; }, get accountKey() { return `${config.url}|${session?.user?.id}`; } };
})(window);
