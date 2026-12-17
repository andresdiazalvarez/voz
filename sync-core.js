(function (root) {
  "use strict";
  const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const equal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const empty = (value) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  const ignored = new Set(["id", "photos", "extraPhotos", "_sync", "origen"]);
  const photos = (record) => [...(record.photos || []), ...(record.extraPhotos || [])].filter(Boolean);
  function snapshot(records) {
    return Object.fromEntries(records.map((record) => [record.id, Object.fromEntries(Object.entries(record).filter(([key]) => !ignored.has(key)))]));
  }
  function merge(source, target, base = {}, mode = "corrections", choices = {}) {
    if (new Set(target.map((record) => record.id)).size !== target.length || target.some((record) => !record.id)) throw new Error("El destino tiene identificadores de ficha repetidos o vacíos. Revisa el listado antes de transferir.");
    const result = target.map(clone);
    const byId = new Map(result.map((record, index) => [record.id, index]));
    const conflicts = [];
    const counts = { added: 0, updated: 0, unchanged: target.length };
    const seen = new Set();
    for (const incoming of source) {
      if (!incoming.id || seen.has(incoming.id)) throw new Error("Hay identificadores de ficha repetidos o vacíos. Revisa el listado antes de transferir.");
      seen.add(incoming.id);
      if (!byId.has(incoming.id)) {
        result.push(clone(incoming));
        byId.set(incoming.id, result.length - 1);
        counts.added++;
        continue;
      }
      const current = result[byId.get(incoming.id)];
      const before = clone(current);
      for (const key of new Set([...Object.keys(incoming), ...Object.keys(current)])) {
        if (ignored.has(key)) continue;
        const from = incoming[key];
        const to = current[key];
        if (equal(from, to)) continue;
        const previous = base[incoming.id];
        const hasBase = previous && Object.prototype.hasOwnProperty.call(previous, key);
        if (!hasBase && empty(from) && !empty(to)) continue;
        const bothChanged = hasBase && !equal(from, previous[key]) && !equal(to, previous[key]);
        const firstConflict = !hasBase && !empty(from) && !empty(to);
        const conflict = bothChanged || (mode === "corrections" && firstConflict);
        const choiceKey = JSON.stringify([incoming.id, key]);
        if (conflict) {
          if (choices[choiceKey] === "source") current[key] = clone(from);
          else if (choices[choiceKey] !== "target") conflicts.push({ choiceKey, id: incoming.id, label: incoming.edificio || incoming.id, field: key, source: clone(from), target: clone(to), base: clone(previous?.[key]) });
          continue;
        }
        if (mode === "fill") {
          if (empty(to) && !empty(from)) current[key] = clone(from);
        } else if (!hasBase || !equal(from, previous[key])) {
          current[key] = clone(from);
        }
      }
      // Photos are additive across devices, including replaced slots.
      const union = [...new Set([...photos(current), ...photos(incoming)])];
      current.photos = [union[0] || "", union[1] || ""];
      current.extraPhotos = union.slice(2);
      if (!equal(before, current)) { counts.updated++; counts.unchanged--; }
    }
    return { records: result, conflicts, counts };
  }
  function commonBase(a, b, previous = {}) {
    const base = clone(previous);
    const other = new Map(b.map((record) => [record.id, record]));
    for (const record of a) {
      const peer = other.get(record.id);
      if (!peer) continue;
      base[record.id] ||= {};
      for (const key of new Set([...Object.keys(record), ...Object.keys(peer)])) {
        if (!ignored.has(key) && equal(record[key], peer[key])) base[record.id][key] = clone(record[key]);
      }
    }
    return base;
  }
  const api = { merge, snapshot, commonBase, photos, equal, clone };
  root.EdificiosSync = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
