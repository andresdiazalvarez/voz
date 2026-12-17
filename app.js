const ONLINE_MODE = window.EDIFICIOS_MODE === "online";
const DB_NAME = ONLINE_MODE ? "edificios-online-cache-v1" : "correctivos-db-v1";
const DB_VERSION = 1;
const STORE_NAME = "state";
const LAST_NUMBER_KEY = "correctivos-last-number-used";
const cellColorOptions = ["", "#fff3bf", "#d3f9d8", "#d0ebff", "#ffe3f2", "#e5dbff", "#ffd8a8"];

const defectOptions = [
  "Extintor caducado.",
  "Hay un obstáculo.",
  "Extintor descargado.",
  "Extintor sin presión.",
  "Extintor en el suelo.",
  "Cristal armario roto o sin cristal.",
  "Sin señal.",
  "Señal caducada.",
  "Extintor en mal estado.",
];

const fields = ["edificio", "ubicacion", "fechaFabricacion", "cantidad", "numeroSerie", "observaciones"];
const rowDetailFields = ["data1", "data2"];
const statusFields = ["det", "cex", "rxt", "gru", "red", "mon"];

function statusValue(value) {
  if (normalizeHeader(value) === "ok") return "ok";
  return value === true || ["si", "true", "1"].includes(normalizeHeader(value));
}

function statusLabel(value) {
  return value === "ok" ? "OK" : value ? "Sí" : "No";
}

function setStatusButton(button, value, label) {
  value = statusValue(value);
  button.className = `statusButton ${value === "ok" ? "statusOk" : value ? "statusYes" : "statusNo"}`;
  button.textContent = statusLabel(value);
  button.dataset.status = String(value);
  button.setAttribute("aria-pressed", value === "ok" ? "mixed" : String(value));
  button.setAttribute("aria-label", `${label}: ${statusLabel(value)}`);
}

function bindStatusButton(button, readValue, writeValue) {
  let clickTimer;
  const commit = (value) => {
    clearTimeout(clickTimer);
    clickTimer = null;
    return writeValue(value);
  };
  button.onclick = (event) => {
    if (event.detail === 0) return commit(readValue() !== true);
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => commit(readValue() !== true), 350);
  };
  button.ondblclick = (event) => {
    event.preventDefault();
    return commit("ok");
  };
}

let records = [];
let currentPhotos = ["", ""];
let currentExtraPhotos = [];
let currentLocation = null;
let locationRequestId = 0;
let locationPending = false;
let clients = [];
let activeClientId = null;
let importing = false;
let storageQueue = Promise.resolve();
const CLIENTS_KEY = "clients-v1";
const BACKUP_KEY = `${ONLINE_MODE ? "edificios-online-backup-v1" : "edificios-clients-backup-v1"}:${new URL(".", window.location.href).pathname}`;

const $ = (id) => document.getElementById(id);

function safeText(value) {
  return value === undefined || value === null ? "" : String(value);
}

function createId() {
  return crypto.randomUUID();
}

function normalizeDefects(defects) {
  return (Array.isArray(defects) ? defects : []).map((defect) => {
    if (defect === "Cristal del extintor ausente o roto.") return "Cristal armario roto o sin cristal.";
    return defect;
  });
}

function normalizeLocation(value) {
  if (!value || !safeText(value.latitude).trim() || !safeText(value.longitude).trim()) return null;
  const latitude = Number(safeText(value.latitude).replace(",", "."));
  const longitude = Number(safeText(value.longitude).replace(",", "."));
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const accuracy = typeof value.accuracy === "number" && Number.isFinite(value.accuracy) && value.accuracy >= 0 ? value.accuracy : null;
  return { latitude, longitude, accuracy };
}

function locationMapUrl(location) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location.latitude},${location.longitude}`)}`;
}

function renderLocation() {
  const link = $("locationMapLink");
  link.classList.toggle("hidden", !currentLocation);
  $("removeLocationBtn").disabled = !currentLocation || locationPending;
  $("captureLocationBtn").disabled = locationPending;
  $("captureLocationBtn").textContent = locationPending ? "Buscando ubicación…" : currentLocation ? "Actualizar ubicación" : "Añadir ubicación";
  if (currentLocation) {
    link.href = locationMapUrl(currentLocation);
    const accuracy = currentLocation.accuracy === null ? "" : ` · Precisión aproximada: ${Math.round(currentLocation.accuracy)} m`;
    $("locationStatus").textContent = `${currentLocation.latitude.toFixed(6)}, ${currentLocation.longitude.toFixed(6)}${accuracy}`;
  } else {
    link.removeAttribute("href");
    $("locationStatus").textContent = "Sin ubicación.";
  }
}

function captureLocation() {
  if (locationPending) return;
  if (!navigator.geolocation) { $("locationStatus").textContent = "Este navegador no permite obtener la ubicación."; return; }
  if (!window.isSecureContext) { $("locationStatus").textContent = "Abre la app mediante su enlace HTTPS para añadir una ubicación."; return; }
  const requestId = ++locationRequestId;
  locationPending = true;
  renderLocation();
  $("locationStatus").textContent = "Buscando ubicación…";
  const failed = (error) => {
    if (requestId !== locationRequestId) return;
    locationPending = false;
    renderLocation();
    const messages = { 1: "Permiso de ubicación denegado. Puedes habilitarlo en los permisos del navegador.", 2: "No se puede obtener la ubicación en este momento.", 3: "La búsqueda ha tardado demasiado. Vuelve a intentarlo." };
    $("locationStatus").textContent = messages[error.code] || "No se ha podido obtener la ubicación.";
  };
  try {
    navigator.geolocation.getCurrentPosition((position) => {
      if (requestId !== locationRequestId) return;
      locationPending = false;
      const location = normalizeLocation(position.coords);
      if (!location) { failed({ code: 2 }); return; }
      currentLocation = location;
      renderLocation();
    }, failed, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  } catch (error) { failed(error); }
}

function cleanRecord(record = {}) {
  return {
    ...record,
    id: record.id || createId(),
    ...Object.fromEntries(statusFields.map((key) => [key, statusValue(record[key])])),
    cliente: safeText(record.cliente),
    ...Object.fromEntries(rowDetailFields.filter((key) => Object.prototype.hasOwnProperty.call(record, key)).map((key) => [key, safeText(record[key])])),
    edificio: safeText(record.edificio ?? record.edificioCodigo),
    cantidad: safeText(record.cantidad),
    ubicacion: safeText(record.ubicacion),
    location: normalizeLocation(record.location),
    modelo: safeText(record.modelo),
    numeroSerie: safeText(record.numeroSerie),
    fechaFabricacion: safeText(record.fechaFabricacion),
    fechaProximoRetimbrado: safeText(record.fechaProximoRetimbrado),
    observaciones: safeText(record.observaciones),
    senal: safeText(record.senal),
    defectos: normalizeDefects(record.defectos),
    photos: Array.isArray(record.photos) ? [safeText(record.photos[0]), safeText(record.photos[1])] : ["", ""],
    extraPhotos: Array.isArray(record.extraPhotos) ? record.extraPhotos.filter((photo) => typeof photo === "string" && photo) : [],
    reports: Array.isArray(record.reports) ? record.reports : [],
    visto: Boolean(record.visto),
    cellColors: {
      edificio: safeText(record.cellColors?.edificio),
      ubicacion: safeText(record.cellColors?.ubicacion),
      modelo: safeText(record.cellColors?.modelo),
    },
    origen: record.origen || "excel",
  };
}

function normalizeKeyPart(value) {
  return safeText(value).trim().toLowerCase().replace(/\s+/g, " ");
}

function recordKey(record) {
  return [
    normalizeKeyPart(record.cantidad),
    normalizeKeyPart(record.numeroSerie),
    normalizeKeyPart(record.ubicacion),
  ].join("|");
}

function excelCellToText(value) {
  if (value === undefined || value === null) return "";
  if (value instanceof Date) return value.toLocaleDateString("es-ES");
  if (typeof value === "object") {
    if (value.text) return String(value.text);
    if (value.result !== undefined) return excelCellToText(value.result);
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || "").join("");
  }
  return String(value);
}

function normalizeHeader(value) {
  return safeText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[º°]/g, "o")
    .replace(/[^a-z0-9]/g, "");
}

function buildHeaderMap(rowValues) {
  const map = {};
  for (let col = 1; col < rowValues.length; col += 1) {
    const key = normalizeHeader(excelCellToText(rowValues[col]));
    if (key) map[key] = col;
  }
  return map;
}

function importedValue(rowValues, headerMap, keys, fallbackCol) {
  const col = keys.map((key) => headerMap[key]).find(Boolean);
  if (!col) return "";
  return excelCellToText(rowValues[col]);
}

function rowToImportedRecord(rowValues, index, headerMap = {}) {
  return cleanRecord({
    location: { latitude: importedValue(rowValues, headerMap, ["latitud", "latitude"]), longitude: importedValue(rowValues, headerMap, ["longitud", "longitude"]) },
    ...Object.fromEntries(rowDetailFields.filter((key, index) => headerMap[`datos${index + 1}`]).map((key) => [key, importedValue(rowValues, headerMap, [key === "data1" ? "datos1" : "datos2"])])),
    id: importedValue(rowValues, headerMap, ["idficha", "recordid"]) || createId(),
    cliente: importedValue(rowValues, headerMap, ["cliente"], 1),
    edificio: importedValue(rowValues, headerMap, ["edificio"], 2),
    cantidad: importedValue(rowValues, headerMap, ["defectos", "numerosyco", "numero", "num"], 3),
    ubicacion: importedValue(rowValues, headerMap, ["ubicacion"], 4),
    modelo: importedValue(rowValues, headerMap, ["modelo"], 5),
    numeroSerie: importedValue(rowValues, headerMap, ["recordar", "noserie", "numeroserie", "serie"], 6),
    fechaFabricacion: importedValue(rowValues, headerMap, ["informacion", "fechaanofabricacion", "fechafabricacion", "fabricacion"], 7),
    fechaProximoRetimbrado: importedValue(rowValues, headerMap, ["fecharetimbrado", "retimbrado"], 8),
    observaciones: importedValue(rowValues, headerMap, ["observaciones", "observacion"], 9),
    senal: importedValue(rowValues, headerMap, ["senal"], 10),
    visto: ["si", "true", "1"].includes(normalizeSpeechText(importedValue(rowValues, headerMap, ["visto"], 0))),
    ...Object.fromEntries(statusFields.map((key) => [key, statusValue(importedValue(rowValues, headerMap, [key], 0))])),
    origen: "importado",
  });
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

async function readState(key = "records") {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).get(key);
    tx.oncomplete = () => { db.close(); resolve(request.result ?? null); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("No se pueden leer los datos guardados.")); };
  });
}

function showStorageStatus(message) {
  const element = $("storageStatus");
  if (element) element.textContent = message;
}

function readLocalBackup() {
  try {
    const backup = JSON.parse(localStorage.getItem(BACKUP_KEY));
    if (backup?.version === 1 && Array.isArray(backup.clients)) return backup;
  } catch {}
  return null;
}

async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {}
}

async function writeDatabase(value, key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(STORE_NAME, "readwrite", { durability: "strict" }); }
    catch { tx = db.transaction(STORE_NAME, "readwrite"); }
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error("No se han guardado los datos.")); };
  });
}

function writeState(value, key = CLIENTS_KEY) {
  if (ONLINE_MODE) {
    showStorageStatus("Guardando proyecto Online…");
    return EdificiosCloud.saveAll(value).then(() => showStorageStatus("Proyecto guardado en Edificios Online.")).catch((error) => { showStorageStatus(error.message); throw error; });
  }
  // Snapshot and serialize writes so older asynchronous saves cannot win a race.
  const serialized = JSON.stringify(value);
  const snapshot = JSON.parse(serialized);
  const task = storageQueue.then(async () => {
    showStorageStatus("Guardando datos…");
    let databaseError;
    try {
      await writeDatabase(snapshot, key);
      const saved = await readState(key);
      if (JSON.stringify(saved) !== serialized) throw new Error("No se ha podido comprobar el guardado.");
    } catch (error) { databaseError = error; }
    let backupSaved = false;
    if (key === CLIENTS_KEY) {
      try {
        const backup = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), databaseConfirmed: !databaseError, clients: snapshot });
        localStorage.setItem(BACKUP_KEY, backup);
        backupSaved = localStorage.getItem(BACKUP_KEY) === backup;
      } catch {
        // A previous fallback must not override a newer successful database save.
        if (!databaseError) try { localStorage.removeItem(BACKUP_KEY); } catch {}
      }
    }
    if (databaseError && !backupSaved) {
      showStorageStatus("No se han guardado los cambios. Descarga el Excel antes de salir.");
      throw databaseError;
    }
    showStorageStatus(databaseError ? "Datos guardados en la copia local de este dispositivo." : "Datos guardados en este dispositivo.");
  });
  storageQueue = task.catch(() => {});
  return task;
}

async function loadRecords() {
  if (ONLINE_MODE) { clients = await EdificiosCloudUI.initialLoad(); clients = clients.map((client) => ({ ...client, records: client.records.map(cleanRecord) })); return; }
  let savedClients;
  try { savedClients = await readState(CLIENTS_KEY); }
  catch (error) { if (!readLocalBackup()) throw error; }
  const backup = readLocalBackup();
  if (backup && (!Array.isArray(savedClients) || backup.databaseConfirmed === false)) {
    savedClients = backup.clients;
    await writeState(savedClients);
    showStorageStatus("Datos recuperados de la copia local.");
  }
  if (Array.isArray(savedClients)) {
    clients = savedClients.map((client) => ({ ...client, records: (client.records || []).map(cleanRecord) }));
    if (!$("storageStatus")?.textContent) showStorageStatus("Datos recuperados de este dispositivo.");
    return;
  }
  // Keep the legacy record key intact while creating the client-based storage.
  const saved = await readState();
  const previous = (Array.isArray(saved) ? saved : window.INITIAL_EXTINTORES_LISTADOS || []).map(cleanRecord);
  const groups = new Map();
  for (const record of previous) {
    const name = record.cliente.trim() || "Registros anteriores";
    if (!groups.has(name)) groups.set(name, { id: createId(), name, data1: "", data2: "", records: [] });
    groups.get(name).records.push(record);
  }
  clients = [...groups.values()];
  await writeState(clients);
}

async function saveRecords() {
  const client = clients.find((item) => item.id === activeClientId);
  if (!client) throw new Error("Selecciona un cliente.");
  records = records.map(cleanRecord);
  client.records = records;
  await writeState(clients);
  updateStats();
}

async function saveClientData() {
  if (importing) return;
  if (locationPending) { $("saveClientStatus").textContent = "Esperando a que termine la búsqueda de ubicación."; return; }
  const client = clients.find((item) => item.id === activeClientId);
  if (!client) return;
  const buttons = [$("saveClientBtn"), $("saveHomeDataBtn")];
  const statuses = [$("saveClientStatus"), $("saveHomeDataStatus")];
  for (const button of buttons) { button.disabled = true; button.textContent = "Guardando…"; }
  for (const status of statuses) status.textContent = "Guardando datos…";
  try {
    if (!$("formView").classList.contains("hidden")) await saveForm({ preventDefault() {} }, true);
    else await saveRecords();
    const message = `Datos guardados: ${client.name}, ${client.records.length} registros.`;
    for (const status of statuses) status.textContent = message;
  } catch (error) {
    for (const status of statuses) status.textContent = `No se han guardado los datos. ${error.message || "Vuelve a intentarlo o descarga el Excel antes de salir."}`;
  } finally {
    for (const button of buttons) { button.disabled = false; button.textContent = button.id === "saveHomeDataBtn" ? "Guardar datos del cliente" : "Guardar datos"; }
  }
}

function openClient(id) {
  if (importing) return;
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  activeClientId = id;
  records = client.records;
  $("clientHeading").textContent = client.name;
  $("activeClientLabel").textContent = client.name;
  for (const field of ["filterEdificio", "filterNumero", "filterSerie"]) $(field).value = "";
  $("sortOrder").value = "none";
  $("seenFilter").value = "all";
  $("importStatus").textContent = "";
  $("saveClientStatus").textContent = "";
  $("saveHomeDataStatus").textContent = "";
  updateStats();
  showView("home");
}

function renderClients() {
  const list = $("clientsList");
  list.replaceChildren();
  for (const client of clients) {
    const form = document.createElement("form");
    form.className = "clientCard";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "clientOpen";
    open.textContent = client.name;
    open.onclick = () => openClient(client.id);
    form.append(open);
    const count = document.createElement("p");
    count.textContent = `${client.records.length} registros`;
    form.append(count);
    const inputs = {};
    for (const [key, title] of [["name", ONLINE_MODE ? "Nombre del proyecto" : "Nombre del cliente"], ["data1", "Datos 1"], ["data2", "Datos 2"]]) {
      const label = document.createElement("label");
      label.textContent = title;
      const input = document.createElement(key === "name" ? "input" : "textarea");
      input.value = client[key] || "";
      if (key === "name") { input.required = true; input.maxLength = 150; } else input.rows = 2;
      inputs[key] = input;
      label.append(input);
      form.append(label);
    }
    const save = document.createElement("button");
    save.type = "submit";
    save.className = "secondary";
    save.textContent = ONLINE_MODE ? "Guardar proyecto" : "Guardar datos del cliente";
    form.append(save);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = ONLINE_MODE ? "Eliminar proyecto" : "Eliminar cliente";
    remove.setAttribute("aria-label", `Eliminar ${ONLINE_MODE ? "proyecto" : "cliente"} ${client.name}`);
    remove.onclick = async () => {
      if (importing) return;
      if (!confirm(`¿Eliminar el cliente "${client.name}" y sus ${client.records.length} registros? Esta acción no se puede deshacer.`)) return;
      remove.disabled = true;
      save.disabled = true;
      open.disabled = true;
      const remaining = clients.filter((item) => item.id !== client.id);
      try {
        await writeState(remaining);
        clients = remaining;
        renderClients();
        $("clientsImportStatus").textContent = `Cliente eliminado: ${client.name}.`;
      } catch {
        alert("No se ha podido eliminar el cliente. Sus datos se conservan.");
        remove.disabled = false;
        save.disabled = false;
        open.disabled = false;
      }
    };
    form.append(remove);
    form.onsubmit = async (event) => {
      event.preventDefault();
      const name = inputs.name.value.trim();
      if (!name) return inputs.name.focus();
      const previous = { name: client.name, data1: client.data1, data2: client.data2 };
      save.disabled = true;
      Object.assign(client, { name, data1: inputs.data1.value.trim(), data2: inputs.data2.value.trim() });
      try { await writeState(clients); open.textContent = name; remove.setAttribute("aria-label", `Eliminar ${ONLINE_MODE ? "proyecto" : "cliente"} ${name}`); save.textContent = "Datos guardados"; }
      catch (error) { Object.assign(client, previous); alert(error.message || "No se han podido guardar los datos del cliente."); }
      finally { save.disabled = false; }
    };
    list.append(form);
  }
}

async function createClient(event) {
  event.preventDefault();
  const name = $("newClientName").value.trim();
  if (!name) return $("newClientName").focus();
  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;
  const client = { id: createId(), name, data1: $("newClientData1").value.trim(), data2: $("newClientData2").value.trim(), records: [] };
  clients.push(client);
  try {
    await writeState(clients);
    event.target.reset();
    renderClients();
    openClient(client.id);
  } catch {
    clients = clients.filter((item) => item.id !== client.id);
    alert("No se ha podido crear el cliente.");
  } finally { button.disabled = false; }
}

function updateStats() {
  const total = records.length;
  const seen = records.filter((record) => record.visto).length;
  $("totalCount").textContent = total;
  $("seenCount").textContent = seen;
  $("pendingCount").textContent = total - seen;
}

function showView(name) {
  if (importing && name === "clients") return;
  if (name !== "clients") $("cloudAccount").classList.add("hidden");
  else if (ONLINE_MODE) $("cloudAccount").classList.remove("hidden");
  if (name !== "form") { locationRequestId += 1; locationPending = false; }
  $("clientSaveBar").classList.toggle("hidden", name === "clients" || !activeClientId);
  $("clientsView").classList.toggle("hidden", name !== "clients");
  $("homeView").classList.toggle("hidden", name !== "home");
  $("listView").classList.toggle("hidden", name !== "list");
  $("formView").classList.toggle("hidden", name !== "form");
  if (name === "list") renderTable();
  if (name === "clients") {
    renderClients();
    activeClientId = null;
    records = [];
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function compareText(a, b) {
  return safeText(a).localeCompare(safeText(b), "es", { numeric: true, sensitivity: "base" });
}

function filteredRecords() {
  const number = $("filterNumero").value.trim().toLowerCase();
  const serial = $("filterSerie").value.trim().toLowerCase();
  const building = $("filterEdificio").value.trim().toLowerCase();
  const state = $("seenFilter").value;
  const rows = records.filter((record) => safeText(record.cantidad).toLowerCase().includes(number) && safeText(record.numeroSerie).toLowerCase().includes(serial)
    && [record.edificio, record.ubicacion].join(" ").toLowerCase().includes(building)
    && (state === "all" || (state === "seen" ? record.visto : !record.visto)));
  if ($("sortOrder").value === "edificio") rows.sort((a, b) => compareText(a.edificio, b.edificio));
  if ($("sortOrder").value === "numero") rows.sort((a, b) => compareText(a.cantidad, b.cantidad));
  return rows;
}

function renderTable() {
  const body = $("recordsBody");
  body.replaceChildren();
  for (const record of filteredRecords()) {
    const row = document.createElement("tr");
    row.dataset.recordId = record.id;
    for (const field of fields) {
      const cell = document.createElement("td");
      cell.textContent = safeText(record[field]) || "-";
      if (field === "ubicacion" && record.location) {
        const link = document.createElement("a");
        link.className = "tableLocationLink";
        link.textContent = "Ver ubicación";
        link.href = locationMapUrl(record.location);
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.onclick = (event) => event.stopPropagation();
        link.ondblclick = (event) => event.stopPropagation();
        cell.append(link);
      }
      if (["edificio", "ubicacion"].includes(field)) {
        cell.dataset.fieldEdit = field;
        cell.style.backgroundColor = record.cellColors?.[field] || "";
        bindEditableTableCell(cell);
      } else {
        cell.onclick = () => { openForm(record.id); $(field).focus(); };
      }
      row.append(cell);
      if (field === "edificio") {
        const seen = document.createElement("td");
        seen.className = `seenCell ${record.visto ? "seenYes" : "seenNo"}`;
        seen.textContent = record.visto ? "Sí" : "No";
        seen.tabIndex = 0;
        seen.setAttribute("role", "button");
        seen.setAttribute("aria-label", record.visto ? "Marcar como no visto" : "Marcar como visto");
        seen.onclick = () => toggleSeenFromTable(record.id);
        seen.onkeydown = (event) => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); seen.click(); } };
        row.append(seen);
      }
    }
    for (const key of statusFields) {
      const cell = document.createElement("td");
      const toggle = document.createElement("button");
      toggle.type = "button";
      setStatusButton(toggle, record[key], key.toUpperCase());
      bindStatusButton(toggle, () => record[key], async (value) => {
        toggle.disabled = true;
        const previous = record[key];
        record[key] = value;
        try {
          await saveRecords();
          renderTable();
        } catch {
          record[key] = previous;
          toggle.disabled = false;
          alert("No se ha podido guardar el cambio.");
        }
      });
      cell.append(toggle);
      row.append(cell);
    }
    const client = clients.find((item) => item.id === activeClientId);
    for (const key of ["name", "data1", "data2"]) {
      const cell = document.createElement("td");
      cell.textContent = safeText(key === "name" ? client?.name : record[key] ?? client?.[key]) || "-";
      if (key !== "name") cell.onclick = () => { openForm(record.id); $(key).focus(); };
      row.append(cell);
    }
    for (let index = 0; index < 2; index += 1) {
      const cell = document.createElement("td");
      const photo = record.photos?.[index];
      if (photo) {
        const image = document.createElement("img");
        image.className = "tablePhoto";
        image.src = photo;
        image.alt = `Foto ${index + 1}`;
        cell.append(image);
      } else {
        cell.className = "noPhoto";
        cell.textContent = "-";
      }
      row.append(cell);
    }
    if (record.extraPhotos?.length) {
      const photoCell = row.children[row.children.length - 1];
      const extra = document.createElement("span"); extra.className = "photoCount"; extra.textContent = `+${record.extraPhotos.length} fotos`; photoCell.append(extra);
    }
    const action = document.createElement("td");
    const button = document.createElement("button");
    button.className = "editBtn";
    button.textContent = "Ver / corregir";
    button.onclick = () => openForm(record.id);
    action.append(button);
    row.append(action);
    body.append(row);
  }
  if (!body.children.length) body.innerHTML = '<tr><td colspan="19">No hay registros con ese filtro.</td></tr>';
}

async function toggleSeenFromTable(recordId) {
  const record = records.find((item) => item.id === recordId);
  if (!record) return;
  record.visto = !record.visto;
  await saveRecords();
  renderTable();
}

function cellColorStyle(record, field) {
  const color = safeText(record.cellColors?.[field]);
  return color ? `background-color:${color}` : "";
}

function bindEditableTableCell(cell) {
  let clickTimer = null;
  cell.addEventListener("click", () => {
    if (clickTimer) return;
    clickTimer = setTimeout(() => {
      const row = cell.closest("tr");
      openForm(row?.dataset.recordId);
      setTimeout(() => $(cell.dataset.fieldEdit)?.focus(), 120);
      clickTimer = null;
    }, 260);
  });
  cell.addEventListener("dblclick", (event) => {
    event.preventDefault();
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = null;
    }
    openColorPicker(cell.closest("tr")?.dataset.recordId, cell.dataset.fieldEdit, event);
  });
}

function closeColorPicker() {
  document.querySelector(".colorPicker")?.remove();
}

function openColorPicker(recordId, field, event) {
  if (!recordId || !field) return;
  closeColorPicker();
  const picker = document.createElement("div");
  picker.className = "colorPicker";
  picker.style.left = `${Math.min(event.clientX, window.innerWidth - 260)}px`;
  picker.style.top = `${Math.min(event.clientY + 8, window.innerHeight - 90)}px`;
  picker.innerHTML = cellColorOptions
    .map((color) => {
      const label = color ? `Color ${color}` : "Sin color";
      const style = color ? `background:${color}` : "";
      return `<button type="button" class="colorSwatch ${color ? "" : "noColor"}" style="${style}" data-color="${color}" aria-label="${label}">${color ? "" : "×"}</button>`;
    })
    .join("");
  document.body.appendChild(picker);
  picker.querySelectorAll("[data-color]").forEach((button) => {
    button.addEventListener("click", async () => {
      const record = records.find((item) => item.id === recordId);
      if (!record) return;
      record.cellColors = { ...(record.cellColors || {}), [field]: button.dataset.color };
      await saveRecords();
      closeColorPicker();
      renderTable();
    });
  });
  setTimeout(() => document.addEventListener("click", closeColorPicker, { once: true }), 0);
}

function renderDefects(selected = []) {
  const box = $("defectsList");
  box.innerHTML = "";
  for (const option of defectOptions) {
    const label = document.createElement("label");
    label.className = "checkItem";
    label.innerHTML = `<input type="checkbox" value="${option}"><span>${option}</span>`;
    label.querySelector("input").checked = selected.includes(option);
    box.appendChild(label);
  }
}

function setPhotoPreview(index, dataUrl) {
  const photo = safeText(dataUrl);
  const img = $(`photoPreview${index + 1}`);
  const text = $(`photoBox${index + 1}`).querySelector("span");
  currentPhotos[index] = photo;
  img.src = photo;
  img.classList.toggle("hidden", !photo);
  text.classList.toggle("hidden", Boolean(photo));
  $(`deletePhoto${index + 1}`).disabled = !photo;
}

function renderExtraPhotos() {
  const gallery = $("extraPhotosGallery");
  gallery.replaceChildren();
  currentExtraPhotos.forEach((photo, index) => {
    const item = document.createElement("div");
    const image = document.createElement("img"); image.src = photo; image.alt = `Foto conservada ${index + 3}`;
    const button = document.createElement("button"); button.type = "button"; button.className = "photoDelete"; button.textContent = "Eliminar foto";
    button.onclick = () => { if (confirm("¿Eliminar esta foto de la ficha local?")) { currentExtraPhotos.splice(index, 1); renderExtraPhotos(); } };
    item.append(image, button); gallery.append(item);
  });
}

function printReport() {
  const client = clients.find((item) => item.id === activeClientId);
  if (!client) return;
  const report = window.open("", "_blank");
  if (!report) return alert("Permite abrir la ventana del informe en el navegador.");
  const doc = report.document;
  doc.title = `Informe - ${client.name}`;
  const style = doc.createElement("style");
  style.textContent = "body{font:14px Arial,sans-serif;color:#222;margin:28px}h1{font-size:24px}article{break-inside:avoid;border-top:1px solid #999;padding-top:16px;margin-top:24px}dl{display:grid;grid-template-columns:130px 1fr;gap:8px}dt{font-weight:bold}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.photos{display:flex;flex-wrap:wrap;gap:12px}.photos img{width:200px;height:160px;object-fit:contain}@media print{button{display:none}}";
  doc.head.append(style);
  const title = doc.createElement("h1"); title.textContent = `Edificios · ${client.name}`; doc.body.append(title);
  const details = doc.createElement("p"); details.textContent = [client.data1, client.data2, new Date().toLocaleDateString("es-ES")].filter(Boolean).join(" · "); doc.body.append(details);
  const print = doc.createElement("button"); print.textContent = "Imprimir / Guardar PDF"; print.onclick = () => report.print(); doc.body.append(print);
  const names = { edificio: "Edificio", ubicacion: "Ubicación", cantidad: "Defectos", numeroSerie: "Recordar", fechaFabricacion: "Información", observaciones: "Observaciones", data1: "Datos 1", data2: "Datos 2" };
  for (const record of records) {
    const article = doc.createElement("article");
    const heading = doc.createElement("h2"); heading.textContent = record.edificio || "Ficha"; article.append(heading);
    const list = doc.createElement("dl");
    const values = { ...Object.fromEntries([...fields, ...rowDetailFields].map((key) => [names[key], record[key] ?? client[key] ?? ""])), Visto: record.visto ? "Sí" : "No", ...Object.fromEntries(statusFields.map((key) => [key.toUpperCase(), statusLabel(record[key])])), "ID ficha": record.id };
    if (record.location) values["Ubicación GPS"] = `${record.location.latitude}, ${record.location.longitude}`;
    if (record.defectos?.length) values["Defectos seleccionados"] = record.defectos.join(" / ");
    if (record.reports?.length) values.Informes = record.reports.map((item) => typeof item === "string" ? item : JSON.stringify(item)).join("\n");
    for (const [label, value] of Object.entries(values)) { const dt = doc.createElement("dt"); dt.textContent = label; const dd = doc.createElement("dd"); dd.textContent = safeText(value); list.append(dt, dd); }
    article.append(list);
    const photos = doc.createElement("div"); photos.className = "photos";
    EdificiosSync.photos(record).forEach((photo) => { const image = doc.createElement("img"); image.src = photo; image.alt = "Foto de la ficha"; photos.append(image); });
    article.append(photos); doc.body.append(article);
  }
}

function excelImageData(media) {
  if (media.base64) return media.base64.startsWith("data:") ? media.base64 : `data:image/${media.extension || "jpeg"};base64,${media.base64}`;
  const bytes = new Uint8Array(media.buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return `data:image/${media.extension === "jpg" ? "jpeg" : media.extension || "jpeg"};base64,${btoa(binary)}`;
}

function updateLastNumberUsed(currentId = "") {
  const savedNumber = localStorage.getItem(LAST_NUMBER_KEY);
  const lastRecord = records.find((record) => record.id !== currentId && safeText(record.cantidad).trim());
  const value = safeText(savedNumber).trim() || safeText(lastRecord?.cantidad).trim() || "-";
  $("lastNumberUsed").textContent = value;
}

function normalizeSpeechText(text) {
  return safeText(text)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.,;:!?¿¡]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function spokenDigit(token) {
  const digits = {
    cero: "0",
    uno: "1",
    un: "1",
    una: "1",
    dos: "2",
    tres: "3",
    cuatro: "4",
    cinco: "5",
    seis: "6",
    siete: "7",
    ocho: "8",
    nueve: "9",
  };
  return digits[token] || (/^\d+$/.test(token) ? token : "");
}

function speechToNumberValue(text) {
  const normalized = normalizeSpeechText(text);
  const numericParts = normalized.match(/\d+/g);
  if (numericParts?.length) return numericParts.join("");

  const tokens = normalized.split(" ").filter((token) => token && token !== "y");
  const compactDigits = tokens.map(spokenDigit).join("");
  if (compactDigits && tokens.every((token) => spokenDigit(token))) return compactDigits;

  const values = {
    cero: 0,
    uno: 1,
    un: 1,
    una: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
    diez: 10,
    once: 11,
    doce: 12,
    trece: 13,
    catorce: 14,
    quince: 15,
    dieciseis: 16,
    diecisiete: 17,
    dieciocho: 18,
    diecinueve: 19,
    veinte: 20,
    veintiuno: 21,
    veintidos: 22,
    veintitres: 23,
    veinticuatro: 24,
    veinticinco: 25,
    veintiseis: 26,
    veintisiete: 27,
    veintiocho: 28,
    veintinueve: 29,
    treinta: 30,
    cuarenta: 40,
    cincuenta: 50,
    sesenta: 60,
    setenta: 70,
    ochenta: 80,
    noventa: 90,
    cien: 100,
    ciento: 100,
    doscientos: 200,
    trescientos: 300,
    cuatrocientos: 400,
    quinientos: 500,
    seiscientos: 600,
    setecientos: 700,
    ochocientos: 800,
    novecientos: 900,
  };

  let total = 0;
  let current = 0;
  let found = false;
  for (const token of tokens) {
    if (token === "mil") {
      total += (current || 1) * 1000;
      current = 0;
      found = true;
      continue;
    }
    if (values[token] === undefined) continue;
    current += values[token];
    found = true;
  }

  return found ? String(total + current) : speechToPlainValue(text).replace(/\s+/g, "");
}

function speechToSerial(text) {
  const tokens = normalizeSpeechText(text).split(" ").filter(Boolean);
  const parts = tokens.map((token) => spokenDigit(token) || token.toUpperCase());
  return parts.join("").replace(/[^A-Z0-9-]/g, "");
}

function speechToPlainValue(text) {
  const digitWords = {
    cero: "0",
    uno: "1",
    un: "1",
    una: "1",
    dos: "2",
    tres: "3",
    cuatro: "4",
    cinco: "5",
    seis: "6",
    siete: "7",
    ocho: "8",
    nueve: "9",
  };
  return normalizeSpeechText(text)
    .split(" ")
    .filter(Boolean)
    .map((token) => digitWords[token] || token.toUpperCase())
    .join(" ")
    .replace(/\bKG\b/g, "KG")
    .trim();
}

function speechToModel(text) {
  const normalized = normalizeSpeechText(text);
  const compactDigits = normalized
    .split(" ")
    .map(spokenDigit)
    .join("");
  const numeric = normalized.match(/\b\d+\b/)?.[0] || compactDigits || speechToNumberValue(text);
  const models = {
    1: "ABC 1 KG",
    2: "CO2 2 KG",
    3: "ABC 3 KG",
    5: "CO2 5 KG",
    6: "ABC 6 KG",
    9: "ABC 9 KG",
    10: "CO2 10 KG",
    25: "ABC 25 KG",
    50: "ABC 50 KG",
  };
  return models[numeric] || speechToPlainValue(text);
}

function speechToYear(text) {
  const normalized = normalizeSpeechText(text);
  const numeric = normalized.match(/\b(19|20)\d{2}\b/);
  if (numeric) return numeric[0];

  const parsedNumber = Number(speechToNumberValue(text));
  if (Number.isFinite(parsedNumber)) {
    if (parsedNumber >= 1900 && parsedNumber <= 2099) return String(parsedNumber);
    if (parsedNumber >= 0 && parsedNumber <= 99) return String(2000 + parsedNumber);
  }

  const compactDigits = normalized
    .split(" ")
    .map(spokenDigit)
    .join("");
  if (/^(19|20)\d{2}$/.test(compactDigits)) return compactDigits;

  const yearWords = {
    diez: 2010,
    once: 2011,
    doce: 2012,
    trece: 2013,
    catorce: 2014,
    quince: 2015,
    dieciseis: 2016,
    diecisiete: 2017,
    dieciocho: 2018,
    diecinueve: 2019,
    veinte: 2020,
    veintiuno: 2021,
    veintidos: 2022,
    veintitres: 2023,
    veinticuatro: 2024,
    veinticinco: 2025,
    veintiseis: 2026,
  };
  for (const [word, year] of Object.entries(yearWords)) {
    if (normalized.includes(word)) return String(year);
  }
  return speechToPlainValue(text);
}

function setSelectValue(id, value) {
  const select = $(id);
  const cleanValue = safeText(value).trim();
  const option = Array.from(select.options).find((item) => item.value === cleanValue);
  if (option) {
    select.value = cleanValue;
    return;
  }
  if (/^\d{4}$/.test(cleanValue)) {
    select.add(new Option(cleanValue, cleanValue));
    select.value = cleanValue;
    return;
  }
  select.value = "";
}

function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 1200;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function openForm(id = null) {
  locationRequestId += 1;
  locationPending = false;
  const record = id ? records.find((item) => item.id === id) : null;
  currentLocation = normalizeLocation(record?.location);
  renderLocation();
  $("recordId").value = record?.id || "";

  $("formTitle").textContent = record ? "Ver y corregir registro" : "Meter dato nuevo";
  $("formKicker").textContent = record ? "REGISTRO EXISTENTE" : "NUEVO REGISTRO";
  $("deleteBtn").classList.toggle("hidden", !record);
  for (const key of fields) $(key).value = safeText(record?.[key]);
  const client = clients.find((item) => item.id === activeClientId);
  for (const key of rowDetailFields) $(key).value = safeText(record?.[key] ?? client?.[key]);
  $("visto").checked = Boolean(record?.visto);
  for (const key of statusFields) setStatusButton($(key), record?.[key], key.toUpperCase());
  setPhotoPreview(0, record?.photos?.[0] || "");
  setPhotoPreview(1, record?.photos?.[1] || "");
  currentExtraPhotos = [...(record?.extraPhotos || [])];
  renderExtraPhotos();
  showView("form");
}

function collectForm() {
  const record = { ...records.find((item) => item.id === $("recordId").value), id: $("recordId").value || createId(), origen: $("recordId").value ? "editado" : "manual" };
  const existingRecord = records.find((item) => item.id === record.id);
  for (const key of fields) record[key] = $(key).value.trim();
  for (const key of rowDetailFields) record[key] = $(key).value;
  record.visto = $("visto").checked;
  for (const key of statusFields) record[key] = statusValue($(key).dataset.status);
  record.photos = [...currentPhotos];
  record.extraPhotos = [...currentExtraPhotos];
  record.location = normalizeLocation(currentLocation);
  record.cellColors = existingRecord?.cellColors || {};
  return cleanRecord(record);
}

async function saveForm(event, stay = false) {
  event.preventDefault();
  if (locationPending) { alert("Espera a que termine la búsqueda de ubicación antes de guardar."); return; }
  const record = collectForm();
  const isNewRecord = !$("recordId").value;
  const index = records.findIndex((item) => item.id === record.id);
  if (index >= 0) records[index] = record;
  else records.unshift(record);
  if (record.cantidad) localStorage.setItem(LAST_NUMBER_KEY, record.cantidad);
  await saveRecords();
  if (stay) {
    $("recordId").value = record.id;
    $("formTitle").textContent = "Ver y corregir registro";
    $("deleteBtn").classList.remove("hidden");
  }
  else if (isNewRecord) openForm();
  else showView("list");
}

async function deleteCurrent() {
  const id = $("recordId").value;
  if (!id) return;
  if (!confirm("¿Seguro que quieres eliminar este registro?")) return;
  records = records.filter((record) => record.id !== id);
  await saveRecords();
  showView("list");
}

async function clearAllRecords() {
  if (!records.length) {
    alert("No hay registros para eliminar.");
    return;
  }
  if (!confirm("¿Seguro que quieres eliminar todos los registros de este cliente?")) return;
  records = [];
  localStorage.removeItem(LAST_NUMBER_KEY);
  await saveRecords();
  renderTable();
  showView("home");
  alert("Registros eliminados.");
}

async function importExcelFile(file) {
  if (!window.ExcelJS) throw new Error("No se ha cargado el lector de Excel.");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("El Excel no contiene hojas.");
  const headerMap = buildHeaderMap(sheet.getRow(1).values);
  const imagesByRow = new Map();
  for (const image of sheet.getImages()) {
    const row = image.range.tl.nativeRow + 1;
    const column = image.range.tl.nativeCol + 1;
    const photoNumber = Object.entries(headerMap).find(([key, col]) => /^foto\d+$/.test(key) && col === column)?.[0];
    if (!photoNumber) continue;
    const photos = imagesByRow.get(row) || [];
    photos[Number(photoNumber.slice(4)) - 1] = excelImageData(workbook.getImage(image.imageId));
    imagesByRow.set(row, photos);
  }
  if (!["cliente", "edificio", "ubicacion", "defectos", "numerosyco", "informacion", "recordar"].some((key) => headerMap[key])) {
    throw new Error("No se encuentran las cabeceras del listado.");
  }
  const selected = clients.find((item) => item.id === activeClientId);
  const legacyDetails = {};
  const detailsSheet = workbook.getWorksheet("Cliente");
  if (detailsSheet) detailsSheet.eachRow((row, number) => {
    if (number === 1) return;
    const key = normalizeHeader(excelCellToText(row.getCell(1).value));
    legacyDetails[key] = excelCellToText(row.getCell(2).value).trim();
  });
  const groups = new Map();
  let lastName = legacyDetails.cliente || selected?.name || "";
  let importedCount = 0;
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const record = rowToImportedRecord(row.values, rowNumber, headerMap);
    const importedPhotos = imagesByRow.get(rowNumber) || [];
    record.photos = [importedPhotos[0] || "", importedPhotos[1] || ""];
    record.extraPhotos = importedPhotos.slice(2).filter(Boolean);
    const reportText = importedValue(row.values, headerMap, ["informesjson"]);
    if (reportText) { try { const reports = JSON.parse(reportText); if (Array.isArray(reports)) record.reports = reports; } catch {} }
    const name = record.cliente.trim();
    if (name) lastName = name;
    const hasRecord = [...fields, ...rowDetailFields].some((key) => safeText(record[key]).trim()) || statusFields.some((key) => record[key]) || Boolean(record.location) || importedPhotos.some(Boolean);
    if (!hasRecord && !name) return;
    const clientName = name || lastName || safeText(file.name).replace(/\.[^.]+$/, "") || "Cliente importado";
    const groupKey = normalizeKeyPart(clientName);
    if (!groups.has(groupKey)) groups.set(groupKey, { name: clientName, records: [], detailValues: { data1: new Set(), data2: new Set() } });
    const group = groups.get(groupKey);
    for (const [key, header] of [["data1", "datos1"], ["data2", "datos2"]]) {
      const value = headerMap[header] ? excelCellToText(row.getCell(headerMap[header]).value) : legacyDetails[header];
      if (value !== undefined) {
        record[key] = value;
        group.detailValues[key].add(value);
      }
    }
    if (hasRecord) {
      record.cliente = clientName;
      group.records.push(record);
      importedCount += 1;
    }
  });
  if (!groups.size) throw new Error("No se encuentran clientes ni registros para importar.");
  const nextClients = clients.map((client) => ({ ...client, records: [...client.records] }));
  const importedIds = [];
  for (const [key, group] of groups) {
    let client = nextClients.find((item) => normalizeKeyPart(item.name) === key);
    if (!client) {
      client = { id: createId(), name: group.name, data1: "", data2: "", records: [] };
      nextClients.push(client);
    }
    for (const key of rowDetailFields) {
      const values = group.detailValues[key];
      if (values.size === 1) client[key] = [...values][0];
    }
    client.records = [...group.records, ...client.records];
    importedIds.push(client.id);
  }
  // Commit all clients together; a failed import leaves the current data intact.
  await writeState(nextClients);
  clients = nextClients;
  return { ids: importedIds, count: importedCount };
}

function defectFlag(selected, defect) {
  return selected.includes(defect) ? "Sí" : "";
}

async function downloadExcel() {
  if (!window.ExcelJS) return alert("No se ha cargado el generador de Excel.");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Edificios";
  const sheet = workbook.addWorksheet("Edificios");
  const client = clients.find((item) => item.id === activeClientId);
  const columns = [["cliente", "Cliente"], ["data1", "Datos 1"], ["data2", "Datos 2"], ["edificio", "Edificio"], ["visto", "Visto"], ["ubicacion", "Ubicación"], ["fechaFabricacion", "Información"], ["cantidad", "Defectos"], ["numeroSerie", "Recordar"], ["observaciones", "Observaciones"], ...statusFields.map((key) => [key, key.toUpperCase()]), ["latitude", "Latitud"], ["longitude", "Longitud"], ["map", "Mapa"], ["foto1", "Foto 1"], ["foto2", "Foto 2"]];
  const extraCount = Math.max(0, ...records.map((record) => record.extraPhotos?.length || 0));
  for (let index = 0; index < extraCount; index++) columns.push([`foto${index + 3}`, `Foto ${index + 3}`]);
  columns.push(["recordId", "ID ficha"], ["reportsJson", "Informes JSON"]);
  sheet.columns = columns.map(([key, header]) => ({ key, header, width: key === "visto" || statusFields.includes(key) ? 12 : 40 }));
  for (const record of records) {
    const row = sheet.addRow({ ...Object.fromEntries(fields.map((key) => [key, safeText(record[key])])), ...Object.fromEntries(statusFields.map((key) => [key, statusLabel(record[key])])), visto: record.visto ? "Sí" : "No", cliente: client?.name || "", data1: record.data1 ?? client?.data1 ?? "", data2: record.data2 ?? client?.data2 ?? "", latitude: record.location?.latitude ?? "", longitude: record.location?.longitude ?? "", map: record.location ? { text: "Ver ubicación", hyperlink: locationMapUrl(record.location) } : "" });
    row.getCell("recordId").value = record.id;
    row.getCell("reportsJson").value = JSON.stringify(record.reports || []);
    const gallery = [...(record.photos || ["", ""]), ...(record.extraPhotos || [])];
    for (let index = 0; index < gallery.length; index += 1) {
      const photo = gallery[index];
      if (!photo) continue;
      const extension = photo.startsWith("data:image/png") ? "png" : "jpeg";
      const imageId = workbook.addImage({ base64: photo, extension });
      sheet.addImage(imageId, { tl: { col: columns.findIndex(([key]) => key === `foto${index + 1}`), row: row.number - 1 }, ext: { width: 120, height: 85 }, editAs: "oneCell" });
      row.height = 92;
    }
  }
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFCC99" } };
  sheet.eachRow((row) => { row.alignment = { vertical: "top", wrapText: true }; });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  const blob = new Blob([await workbook.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  const clientName = clients.find((item) => item.id === activeClientId)?.name || "Edificios";
  link.download = clientName.replace(/[<>:"/\\|?*]/g, "_") + "_" + new Date().toISOString().slice(0, 10) + ".xlsx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function bindEvents() {
  $("printReportBtn").addEventListener("click", printReport);
  $("captureLocationBtn").addEventListener("click", captureLocation);
  $("removeLocationBtn").addEventListener("click", () => { locationRequestId += 1; locationPending = false; currentLocation = null; renderLocation(); });
  $("saveClientBtn").addEventListener("click", saveClientData);
  $("saveHomeDataBtn").addEventListener("click", saveClientData);
  $("newClientForm").addEventListener("submit", createClient);
  for (const key of statusFields) bindStatusButton($(key), () => statusValue($(key).dataset.status), (value) => setStatusButton($(key), value, key.toUpperCase()));
  $("openListBtn").addEventListener("click", () => showView("list"));
  $("newRecordBtn").addEventListener("click", () => openForm());
  $("newRecordFromListBtn").addEventListener("click", () => openForm());
  $("downloadExcelBtn").addEventListener("click", downloadExcel);
  $("downloadExcelFromTableBtn").addEventListener("click", downloadExcel);
  $("clearRecordsBtn").addEventListener("click", clearAllRecords);
  $("viewTableFromFormBtn").addEventListener("click", () => showView("list"));
  const chooseExcel = () => { requestPersistentStorage(); $("importExcelInput").click(); };
  $("importExcelBtn").addEventListener("click", chooseExcel);
  $("importClientsBtn").addEventListener("click", chooseExcel);
  $("importExcelInput").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    importing = true;
    let result;
    $("importExcelBtn").disabled = true;
    $("importClientsBtn").disabled = true;
    try {
      $("importStatus").textContent = "Importando Excel...";
      $("clientsImportStatus").textContent = "Importando Excel...";
      result = await importExcelFile(file);
    } catch (error) {
      console.error(error);
      $("importStatus").textContent = "No se ha podido importar el Excel.";
      $("clientsImportStatus").textContent = "No se ha podido importar el Excel.";
      alert(error.message || "No se ha podido importar el Excel.");
    } finally {
      importing = false;
      $("importExcelBtn").disabled = false;
      $("importClientsBtn").disabled = false;
      event.target.value = "";
    }
    if (result) {
      const message = `Importados ${result.count} registros en ${result.ids.length} clientes. Se conservan los repetidos.`;
      $("clientsImportStatus").textContent = message;
      if (result.ids.length === 1) { openClient(result.ids[0]); $("importStatus").textContent = message; }
      else showView("clients");
    }
  });
  ["filterEdificio", "filterNumero", "filterSerie", "sortOrder", "seenFilter"].forEach((id) => {
    $(id).addEventListener("input", renderTable);
    $(id).addEventListener("change", renderTable);
  });
  $("recordForm").addEventListener("submit", async (event) => {
    try { await saveForm(event); }
    catch (error) { alert(`No se han guardado los cambios. ${error.message || "Descarga el Excel antes de salir."}`); }
  });
  $("deleteBtn").addEventListener("click", deleteCurrent);
  [0, 1].forEach((index) => {
    $(`photoInput${index + 1}`).addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        setPhotoPreview(index, await resizePhoto(file));
      } catch {
        alert("No he podido cargar esa foto. Prueba con otra imagen.");
      } finally {
        event.target.value = "";
      }
    });
    $(`deletePhoto${index + 1}`).addEventListener("click", () => setPhotoPreview(index, ""));
  });
  document.querySelectorAll("[data-back]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.back)));
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
      .then((registration) => registration.update()).catch(() => {});
  });
}

async function init() {
  document.body.dataset.mode = ONLINE_MODE ? "online" : "mobile";
  await loadRecords();
  bindEvents();
  updateStats();
  showView("clients");
  $("importClientsBtn").disabled = ONLINE_MODE && !EdificiosCloud.user;
  $("createClientBtn").disabled = ONLINE_MODE && !EdificiosCloud.user;
  EdificiosCloudUI.init();
  document.body.dataset.ready = "true";
  window.addEventListener("beforeunload", (event) => {
    if (importing || $("storageStatus")?.textContent === "Guardando datos…") { event.preventDefault(); event.returnValue = ""; }
  });
}

init().catch(() => alert("No se han podido cargar los clientes guardados. Recarga la aplicación."));
