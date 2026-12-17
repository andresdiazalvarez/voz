(function (root) {
  "use strict";
  const cloud = root.EdificiosCloud;
  const sync = root.EdificiosSync;
  const online = root.EDIFICIOS_MODE === "online";
  let pendingDirection = null;
  let transferBusy = false;
  const labels = { edificio: "Edificio", ubicacion: "Ubicación", cantidad: "Defectos", numeroSerie: "Recordar", fechaFabricacion: "Información", observaciones: "Observaciones", visto: "Visto", data1: "Datos 1", data2: "Datos 2", cliente: "Cliente", location: "Ubicación GPS", reports: "Informes" };
  const text = (value) => value === true ? "Sí" : value === false ? "No" : value === "ok" ? "OK" : value === "" || value == null ? "(vacío)" : typeof value === "string" ? value : JSON.stringify(value);
  function notice(message) { document.getElementById("cloudStatus").textContent = message; }
  function accountState() {
    $("cloudUser").textContent = cloud.user ? `Conectado: ${cloud.user.email}` : "Sin sesión";
    $("cloudLoginForm").classList.toggle("hidden", Boolean(cloud.user));
    $("cloudLogoutBtn").classList.toggle("hidden", !cloud.user);
    if (online) {
      $("createClientBtn").disabled = !cloud.user;
      $("importClientsBtn").disabled = !cloud.user;
    }
  }
  async function reloadOnline() {
    clients = await cloud.loadAll();
    clients = clients.map((project) => ({ ...project, records: project.records.map(cleanRecord) }));
    showView("clients");
    accountState();
  }
  function openAccount(direction) {
    pendingDirection = direction;
    $("cloudAccount").classList.remove("hidden");
    $("cloudAccount").scrollIntoView({ behavior: "smooth" });
    if (!cloud.config.url) $("cloudSettings").open = true;
  }
  async function transfer(direction) {
    if (transferBusy) return;
    if (!navigator.onLine) { openAccount(direction); notice("Sin conexión. Las fichas y fotos siguen guardadas en el móvil. Pulsa de nuevo cuando tengas internet."); return; }
    if (!cloud.user || !cloud.config.url) { openAccount(direction); return; }
    transferBusy = true;
    try { await chooseTransfer(direction); } catch (error) { notice(error.message); $("cloudAccount").classList.remove("hidden"); }
    finally { transferBusy = false; }
  }
  async function chooseTransfer(direction) {
    const projects = await cloud.list();
    const dialog = $("transferDialog");
    $("transferTitle").textContent = direction === "push" ? "Enviar a Edificios Online" : "Traer de Edificios Online";
    $("transferProject").replaceChildren();
    if (direction === "push") $("transferProject").add(new Option("Proyecto nuevo", "__new__"));
    for (const project of projects) $("transferProject").add(new Option(project.name, project.id));
    if (direction === "pull" && !projects.length) throw new Error("Todavía no hay proyectos Online. Envía primero un listado del móvil.");
    $("transferLocal").replaceChildren();
    if (direction === "pull") $("transferLocal").add(new Option("Crear un listado nuevo en el móvil", "__new__"));
    for (const client of clients) $("transferLocal").add(new Option(client.name, client.id));
    if (direction === "push" && !clients.length) throw new Error("Crea o importa primero un cliente en el móvil.");
    if (activeClientId) $("transferLocal").value = activeClientId;
    $("transferNewName").value = clients.find((client) => client.id === $("transferLocal").value)?.name || "";
    $("transferModeLine").classList.toggle("hidden", direction !== "pull");
    $("transferNewLine").classList.toggle("hidden", $("transferProject").value !== "__new__");
    $("transferPreview").replaceChildren();
    $("transferRun").disabled = false;
    $("transferRun").textContent = "Revisar transferencia";
    $("transferCancel").disabled = false;
    let plan = null;
    const reset = () => {
      plan = null;
      $("transferPreview").replaceChildren();
      $("transferRun").textContent = "Revisar transferencia";
      $("transferNewLine").classList.toggle("hidden", $("transferProject").value !== "__new__");
    };
    $("transferProject").onchange = () => {
      if (direction === "pull") {
        const key = `${cloud.accountKey}|${$("transferProject").value}`;
        const linked = clients.find((client) => client.syncLinks?.[key]);
        $("transferLocal").value = linked?.id || "__new__";
      }
      reset();
    };
    if (direction === "pull") $("transferProject").onchange();
    $("transferLocal").onchange = reset;
    $("transferNewName").oninput = reset;
    document.querySelectorAll('input[name="transferMode"]').forEach((input) => { input.onchange = reset; });
    const operation = new Promise((resolve) => {
      const close = () => { if (!$("transferRun").disabled) { dialog.close(); resolve(); } };
      $("transferCancel").onclick = close;
      dialog.oncancel = (event) => { event.preventDefault(); close(); };
      $("transferRun").onclick = async () => {
        $("transferRun").disabled = true;
        $("transferCancel").disabled = true;
        try {
          if (!plan) {
            const local = clients.find((client) => client.id === $("transferLocal").value);
            const selectedId = $("transferProject").value;
            const name = $("transferNewName").value.trim();
            if (selectedId === "__new__" && !name) throw new Error("Escribe el nombre del proyecto nuevo.");
            const remote = selectedId === "__new__" ? { id: crypto.randomUUID(), name, data1: local?.data1 || "", data2: local?.data2 || "", records: [], revision: 0 } : await cloud.get(selectedId);
            const key = `${cloud.accountKey}|${remote.id}`;
            const link = local?.syncLinks?.[key];
            const mode = direction === "pull" ? document.querySelector('input[name="transferMode"]:checked').value : "corrections";
            const source = direction === "push" ? local.records : remote.records;
            const target = direction === "push" ? remote.records : local?.records || [];
            const merge = sync.merge(source, target, link?.base || {}, mode);
            plan = { direction, localId: local?.id, remote, key, mode, source: sync.clone(source), target: sync.clone(target), base: link?.base || {}, isNew: selectedId === "__new__", expected: JSON.stringify(local || null), conflicts: merge.conflicts };
            const preview = $("transferPreview");
            preview.replaceChildren();
            const heading = document.createElement("p");
            heading.textContent = `Proyecto: ${remote.name}. ${merge.counts.added} fichas nuevas; ${merge.counts.updated} con cambios; ${merge.counts.unchanged} iguales. Se conservan las fichas y fotos de ambos lados.`;
            preview.append(heading);
            for (const conflict of merge.conflicts) {
              const row = document.createElement("div");
              row.className = "conflictRow";
              const title = document.createElement("strong");
              title.textContent = `${conflict.label} · ${labels[conflict.field] || conflict.field.toUpperCase()}`;
              row.append(title);
              const fromLabel = direction === "push" ? "Móvil" : "Online";
              const toLabel = direction === "push" ? "Online" : "Móvil";
              for (const [label, value] of [[fromLabel, conflict.source], [toLabel, conflict.target]]) {
                const line = document.createElement("p"); line.textContent = `${label}: ${text(value)}`; row.append(line);
              }
              const select = document.createElement("select");
              select.dataset.choice = conflict.choiceKey;
              select.setAttribute("aria-label", `Resolver ${title.textContent}`);
              select.add(new Option("Elige el dato que se conservará", ""));
              select.add(new Option(`Conservar ${fromLabel}`, "source"));
              select.add(new Option(`Conservar ${toLabel}`, "target"));
              row.append(select); preview.append(row);
            }
            $("transferRun").textContent = "Confirmar transferencia";
          } else {
            const choices = {};
            for (const select of $("transferPreview").querySelectorAll("select[data-choice]")) {
              if (!select.value) throw new Error("Resuelve todos los conflictos antes de continuar.");
              choices[select.dataset.choice] = select.value;
            }
            const merged = sync.merge(plan.source, plan.target, plan.base, plan.mode, choices);
            if (merged.conflicts.length) throw new Error("Quedan conflictos por resolver.");
            const local = clients.find((client) => client.id === plan.localId);
            if (JSON.stringify(local || null) !== plan.expected) throw new Error("El listado del móvil ha cambiado. Cierra y vuelve a revisar la transferencia.");
            if (!confirm(`¿Confirmas ${direction === "push" ? "enviar a" : "traer de"} el proyecto "${plan.remote.name}"?`)) return;
            let remote = plan.remote;
            if (direction === "push" && !plan.cloudCommitted) {
              if (plan.isNew) {
                remote = { ...(await cloud.create(remote.name, remote.id, remote.data1, remote.data2)), records: [] };
                plan.isNew = false;
                plan.remote = remote;
              }
              remote = await cloud.commit({ ...remote, records: merged.records }, remote.revision);
              plan.remote = remote;
              plan.cloudCommitted = true;
            }
            const copy = sync.clone(clients);
            let destination = copy.find((client) => client.id === plan.localId);
            if (!destination) { destination = { id: crypto.randomUUID(), name: remote.name, data1: remote.data1 || "", data2: remote.data2 || "", records: [] }; copy.push(destination); }
            destination.records = merged.records.map(cleanRecord);
            destination.syncLinks ||= {};
            destination.syncLinks[plan.key] = { projectId: remote.id, base: sync.commonBase(destination.records, remote.records, plan.base) };
            await writeState(copy);
            clients = copy;
            dialog.close();
            openClient(destination.id);
            const message = `Proyecto ${remote.name}: ${merged.counts.added} añadidas, ${merged.counts.updated} actualizadas, ${merged.counts.unchanged} sin cambios.`;
            $("importStatus").textContent = message;
            notice(message);
            resolve();
          }
        } catch (error) {
          const line = document.createElement("p"); line.className = "operationError"; line.textContent = error.message; $("transferPreview").append(line);
          // A concurrent remote write requires a fresh review, never a blind retry.
          if (error.message.includes("otro dispositivo")) { plan = null; $("transferRun").textContent = "Revisar de nuevo"; }
        } finally { $("transferRun").disabled = false; $("transferCancel").disabled = false; }
      };
    });
    dialog.showModal();
    await operation;
  }
  function init() {
    $("cloudUrl").value = cloud.config.url || "";
    $("cloudKey").value = cloud.config.key || "";
    if (online && !cloud.config.url) $("cloudSettings").open = true;
    $("cloudAccount").classList.toggle("hidden", !online);
    $("mobileTransferActions").classList.toggle("hidden", online);
    $("cloudSettingsForm").onsubmit = (event) => {
      event.preventDefault();
      try { cloud.configure($("cloudUrl").value, $("cloudKey").value); if (online && !cloud.user) { clients = []; showView("clients"); } notice("Conexión configurada."); $("cloudSettings").open = false; accountState(); }
      catch (error) { notice(error.message); }
    };
    $("cloudLoginForm").onsubmit = async (event) => {
      event.preventDefault();
      const button = $("cloudLoginBtn"); button.disabled = true;
      try {
        if (!navigator.onLine) throw new Error("Conecta a internet para iniciar sesión. Tus datos del móvil no se modifican.");
        await cloud.login($("cloudEmail").value.trim(), $("cloudPassword").value);
        $("cloudPassword").value = "";
        accountState();
        if (online) await reloadOnline();
        else if (pendingDirection) { const direction = pendingDirection; pendingDirection = null; transfer(direction); }
        notice("Sesión iniciada.");
      } catch (error) { notice(error.message); }
      finally { button.disabled = false; }
    };
    $("cloudLogoutBtn").onclick = async () => {
      try { await cloud.logout(); } catch {}
      if (online) { clients = []; showView("clients"); }
      accountState(); notice("Sesión cerrada.");
    };
    $("cloudReloadBtn").classList.toggle("hidden", !online);
    $("cloudReloadBtn").onclick = async () => { try { await reloadOnline(); notice("Proyectos actualizados."); } catch (error) { notice(error.message); } };
    $("sendOnlineBtn").onclick = () => transfer("push");
    $("bringOnlineBtn").onclick = () => transfer("pull");
    accountState();
  }
  root.EdificiosCloudUI = { init, transfer, async initialLoad() { if (!cloud.user) return []; try { return await cloud.loadAll(); } catch (error) { notice(error.message); return []; } } };
})(window);
