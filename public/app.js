const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const form = $("#config-form");
let status = null;
let config = null;
let configLoaded = false;
let toastTimer;

function setBadge(element, text, kind = "") {
  element.textContent = text;
  element.className = `badge ${kind}`.trim();
}

function setPill(element, text, kind = "") {
  element.textContent = text;
  element.className = `pill ${kind}`.trim();
}

function toast(message, error = false) {
  const element = $("#toast");
  element.textContent = message;
  element.className = `toast${error ? " error" : ""}`;
  element.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.add("hidden"), 3500);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) throw new Error("Anmeldung erforderlich. Seite neu laden.");
    throw new Error(data.error ?? response.statusText);
  }
  return data;
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatUptime(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;

  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min ${rest} s`;
  return `${rest} s`;
}

function typeLabel(type) {
  return type === "light" ? "Licht" : "Steckdose";
}

function evidenceLabel(evidence) {
  if (evidence === "ack") return "Gateway bestätigt";
  if (evidence === "response") return "Antwortet";
  return "Offener UDP-Port";
}

function showBanner(message, error = false) {
  const banner = $("#banner");
  if (!message) {
    banner.classList.add("hidden");
    return;
  }
  banner.textContent = message;
  banner.className = `banner${error ? " error" : ""}`;
}

function renderStatus() {
  if (!status) return;

  setPill(
    $("#pill-bridge"),
    status.bridgeOnline ? "Bridge online" : status.bridgeConfigured ? "Bridge offline" : "Nicht konfiguriert",
    status.bridgeOnline ? "ok" : status.bridgeConfigured ? "warn" : "",
  );

  const last = status.lastCommand;
  setPill(
    $("#pill-gateway"),
    !status.gateway?.host
      ? "Gateway fehlt"
      : last?.ack
        ? "Gateway bestätigt"
        : last?.error
          ? "Gateway-Fehler"
          : "Gateway konfiguriert",
    last?.ack ? "ok" : last?.error ? "error" : status.gateway?.host ? "" : "warn",
  );

  setPill(
    $("#pill-matter"),
    status.matter?.commissioned ? "Matter gepairt" : status.bridgeOnline ? "Matter bereit" : "Matter offline",
    status.matter?.commissioned ? "ok" : status.bridgeOnline ? "warn" : "",
  );

  if (status.configError) {
    showBanner(`Konfigurationsfehler: ${status.configError}`, true);
  } else if (!status.configExists) {
    showBanner("Noch keine config.yaml vorhanden. Bitte die Konfiguration unten ausfüllen und speichern.");
  } else if (!status.gateway?.host) {
    showBanner("Kein Gateway konfiguriert. Netzwerksuche starten oder IP-Adresse eintragen.");
  } else if (status.devices.length === 0) {
    showBanner("Noch keine Geräte konfiguriert. Mindestens eine Steckdose oder ein Licht hinzufügen.");
  } else if (status.restartRequired) {
    showBanner("Konfiguration gespeichert. Bridge neu starten, damit Änderungen aktiv werden.");
  } else if (status.bridgeError) {
    showBanner(`Bridge-Fehler: ${status.bridgeError}`, true);
  } else {
    showBanner("");
  }

  setBadge($("#bridge-state"), status.bridgeOnline ? "online" : "offline", status.bridgeOnline ? "ok" : "warn");
  $("#uptime").textContent = formatUptime(status.uptimeMs);
  $("#config-path").textContent = status.configPath;
  $("#endpoint-count").textContent = status.matter?.endpoints ?? status.devices.length;

  const gatewayAddress = status.gateway?.host ? `${status.gateway.host}:${status.gateway.port}` : "nicht konfiguriert";
  setBadge($("#gateway-state"), status.gateway?.host ? "konfiguriert" : "fehlt", status.gateway?.host ? "" : "warn");
  $("#gateway-address").textContent = gatewayAddress;
  $("#last-command").textContent = last
    ? `${last.code} ${last.on ? "ON" : "OFF"} · ${formatTime(last.at)}${last.ack ? " · bestätigt" : ""}`
    : "–";
  $("#last-rtt").textContent = last?.rttMs !== undefined ? `${last.rttMs} ms` : "–";

  setBadge(
    $("#matter-state"),
    status.matter?.commissioned ? "gepairt" : status.bridgeOnline ? "bereit" : "offline",
    status.matter?.commissioned ? "ok" : status.bridgeOnline ? "warn" : "",
  );
  $("#matter-port").textContent = status.matter?.port ?? "–";
  $("#pairing-code").textContent = status.matter?.manualPairingCode ?? "–";
  $("#passcode").textContent = status.matter?.passcode ?? "–";

  const qrLink = $("#qr-link");
  if (status.matter?.qrUrl) {
    qrLink.href = status.matter.qrUrl;
    qrLink.classList.remove("hidden");
  } else {
    qrLink.classList.add("hidden");
  }

  renderDeviceRows();
  renderDiscoveryCard();
  renderEvents();
}

function renderDeviceRows() {
  const body = $("#device-rows");
  body.replaceChildren();

  if (!status?.devices?.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.className = "muted";
    cell.textContent = "Keine Geräte konfiguriert.";
    row.append(cell);
    body.append(row);
    return;
  }

  for (const device of status.devices) {
    const row = document.createElement("tr");
    const name = document.createElement("td");
    name.textContent = device.name;
    const type = document.createElement("td");
    type.textContent = typeLabel(device.type);
    const code = document.createElement("td");
    code.textContent = device.protocol === "selflearning" ? `SL ${device.code}` : device.code;
    const actions = document.createElement("td");
    const wrapper = document.createElement("div");
    wrapper.className = "inline-actions";
    for (const on of [true, false]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary small";
      button.textContent = on ? "ON" : "OFF";
      button.addEventListener("click", () => testDevice(device.id, device.name, on));
      wrapper.append(button);
    }
    if (device.protocol === "selflearning") {
      const learn = document.createElement("button");
      learn.type = "button";
      learn.className = "secondary small";
      learn.textContent = "Anlernen";
      learn.title = "Steckdose zuerst in den Anlernmodus bringen, dann 30 s senden";
      learn.addEventListener("click", () => learnDevice(device.id, device.name));
      wrapper.append(learn);
    }
    actions.append(wrapper);
    row.append(name, type, code, actions);
    body.append(row);
  }
}

function renderDiscoveryCard() {
  const card = $("#discovery-card");
  const results = $("#discovery-results");
  const discovery = status?.discovery;

  if (!discovery || (discovery.status === "idle" && discovery.candidates.length === 0)) {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");
  setBadge(
    $("#discovery-state"),
    discovery.status === "running" ? "Suche läuft" : discovery.status === "error" ? "Fehler" : `${discovery.candidates.length} gefunden`,
    discovery.status === "error" ? "error" : discovery.status === "running" ? "warn" : "ok",
  );

  results.replaceChildren();
  if (discovery.status === "running") {
    const text = document.createElement("p");
    text.className = "muted";
    text.textContent = "Netzwerk wird durchsucht …";
    results.append(text);
    return;
  }
  if (discovery.error) {
    const text = document.createElement("p");
    text.className = "muted";
    text.textContent = discovery.error;
    results.append(text);
    return;
  }
  if (discovery.candidates.length === 0) {
    const text = document.createElement("p");
    text.className = "muted";
    text.textContent = "Keine Kandidaten gefunden. Gateway-IP ggf. manuell eintragen.";
    results.append(text);
    return;
  }

  for (const candidate of discovery.candidates) {
    results.append(createCandidate(candidate));
  }
}

function createCandidate(candidate) {
  const wrapper = document.createElement("div");
  wrapper.className = "candidate";

  const info = document.createElement("div");
  const address = document.createElement("strong");
  address.textContent = candidate.host;
  const details = document.createElement("small");
  details.textContent = [
    evidenceLabel(candidate.evidence),
    candidate.details,
    candidate.hostname,
    `${candidate.rttMs} ms`,
  ]
    .filter(Boolean)
    .join(" · ");
  info.append(address, details);

  const use = document.createElement("button");
  use.type = "button";
  use.className = "secondary small";
  use.textContent = "Übernehmen";
  use.addEventListener("click", () => useCandidate(candidate.host));

  wrapper.append(info, use);
  return wrapper;
}

function renderEvents() {
  const list = $("#events");
  list.replaceChildren();

  const events = [...(status?.events ?? [])].reverse().slice(0, 40);
  if (events.length === 0) {
    const item = document.createElement("li");
    item.className = "muted";
    item.textContent = "Noch keine Ereignisse.";
    list.append(item);
    return;
  }

  for (const event of events) {
    const item = document.createElement("li");
    const time = document.createElement("time");
    time.textContent = formatTime(event.at);
    const message = document.createElement("span");
    message.textContent = event.message;
    if (event.level === "error" || event.level === "warn") message.className = event.level;
    item.append(time, message);
    list.append(item);
  }
}

function setFormValue(name, value) {
  const element = form.elements.namedItem(name);
  if (element) element.value = value ?? "";
}

function setFormChecked(name, checked) {
  const element = form.elements.namedItem(name);
  if (element) element.checked = Boolean(checked);
}

function renderConfig() {
  if (!config) return;

  setFormValue("gateway.host", config.gateway.host);
  setFormValue("gateway.port", config.gateway.port);
  setFormValue("gateway.ackTimeoutMs", config.gateway.ackTimeoutMs);
  setFormValue("gateway.repeat", config.gateway.repeat);
  setFormValue("gateway.gapMs", config.gateway.gapMs);
  setFormValue("gateway.systemCode", config.gateway.systemCode);
  setFormChecked("gateway.wakeBeforeSend", config.gateway.wakeBeforeSend);
  setFormValue("matter.id", config.matter.id);
  setFormValue("matter.port", config.matter.port);
  setFormValue("matter.passcode", config.matter.passcode);
  setFormValue("matter.discriminator", config.matter.discriminator);
  setFormValue("matter.vendorId", config.matter.vendorId);
  setFormValue("matter.productId", config.matter.productId);
  setFormValue("matter.vendorName", config.matter.vendorName);
  setFormValue("matter.productName", config.matter.productName);
  setFormValue("matter.storagePath", config.matter.storagePath);
  setFormValue("web.bind", config.web.bind);
  setFormValue("web.port", config.web.port);
  setFormValue("web.username", config.web.username ?? "");
  setFormValue("web.password", config.web.password ?? "");
  setFormValue("discovery.cidr", config.discovery.cidr ?? "");
  setFormValue("discovery.timeoutMs", config.discovery.timeoutMs);

  renderConfigDevices();
  $("#save-state").textContent = "Keine ungespeicherten Änderungen.";
}

function renderConfigDevices() {
  const body = $("#config-device-rows");
  body.replaceChildren();

  for (const device of config.devices) {
    body.append(createConfigDeviceRow(device));
  }
  if (config.devices.length === 0) {
    const row = document.createElement("tr");
    row.className = "empty-row";
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.className = "muted";
    cell.textContent = "Noch keine Geräte. Über „Gerät hinzufügen“ anlegen.";
    row.append(cell);
    body.append(row);
  }
}

function createConfigDeviceRow(device = {}) {
  const row = document.createElement("tr");
  if (device.initialState !== undefined) row.dataset.initialState = String(device.initialState);

  const nameCell = document.createElement("td");
  const name = document.createElement("input");
  name.dataset.field = "name";
  name.value = device.name ?? "Neues Gerät";
  name.placeholder = "Wohnzimmer";
  nameCell.append(name);

  const typeCell = document.createElement("td");
  const type = document.createElement("select");
  type.dataset.field = "type";
  for (const [value, label] of [
    ["socket", "Steckdose"],
    ["light", "Licht"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    type.append(option);
  }
  type.value = device.type ?? "socket";
  typeCell.append(type);

  const protocolCell = document.createElement("td");
  const protocol = document.createElement("select");
  protocol.dataset.field = "protocol";
  for (const [value, label] of [
    ["classic", "Klassisch (A1-P16)"],
    ["selflearning", "Self-Learning (1-16)"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    protocol.append(option);
  }
  protocol.value = device.protocol ?? "classic";
  protocolCell.append(protocol);

  const codeCell = document.createElement("td");
  const code = document.createElement("input");
  code.dataset.field = "code";
  code.value = device.code ?? (device.protocol === "selflearning" ? "1" : "A1");
  code.placeholder = "A1";
  code.maxLength = 3;
  const updateCodePlaceholder = () => {
    const selfLearning = protocol.value === "selflearning";
    code.placeholder = selfLearning ? "1" : "A1";
    if (selfLearning && /^[A-P]/i.test(code.value)) code.value = "1";
    if (!selfLearning && /^\d/.test(code.value)) code.value = "A1";
  };
  protocol.addEventListener("change", updateCodePlaceholder);
  updateCodePlaceholder();
  codeCell.append(code);

  const idCell = document.createElement("td");
  const id = document.createElement("input");
  id.dataset.field = "id";
  id.value = device.id ?? `geraet-${Date.now().toString(36)}`;
  id.placeholder = "wohnzimmer";
  idCell.append(id);

  const actionCell = document.createElement("td");
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "danger small";
  remove.textContent = "Entfernen";
  remove.addEventListener("click", () => {
    row.remove();
    markDirty();
  });
  actionCell.append(remove);

  row.append(nameCell, typeCell, protocolCell, codeCell, idCell, actionCell);
  row.addEventListener("input", markDirty);
  row.addEventListener("change", markDirty);
  return row;
}

function markDirty() {
  $("#save-state").textContent = "Ungespeicherte Änderungen.";
  $("#save-restart-btn").classList.add("hidden");
}

function readFormConfig() {
  const value = name => {
    const element = form.elements.namedItem(name);
    return element ? String(element.value).trim() : "";
  };
  const number = name => Number(value(name));
  const checked = name => Boolean(form.elements.namedItem(name)?.checked);

  const devices = [];
  for (const row of $$("#config-device-rows tr")) {
    if (row.classList.contains("empty-row")) continue;
    const field = name => row.querySelector(`[data-field="${name}"]`)?.value.trim() ?? "";
    const device = {
      id: field("id"),
      name: field("name"),
      type: field("type"),
      protocol: field("protocol"),
      code: field("protocol") === "selflearning" ? field("code") : field("code").toUpperCase(),
    };
    if (row.dataset.initialState !== undefined) device.initialState = row.dataset.initialState === "true";
    devices.push(device);
  }

  return {
    gateway: {
      host: value("gateway.host"),
      port: number("gateway.port"),
      ackTimeoutMs: number("gateway.ackTimeoutMs"),
      repeat: number("gateway.repeat"),
      gapMs: number("gateway.gapMs"),
      systemCode: value("gateway.systemCode"),
      wakeBeforeSend: checked("gateway.wakeBeforeSend"),
    },
    matter: {
      id: value("matter.id"),
      port: number("matter.port"),
      passcode: number("matter.passcode"),
      discriminator: number("matter.discriminator"),
      vendorId: number("matter.vendorId"),
      productId: number("matter.productId"),
      vendorName: value("matter.vendorName"),
      productName: value("matter.productName"),
      storagePath: value("matter.storagePath"),
    },
    web: {
      bind: value("web.bind"),
      port: number("web.port"),
      username: value("web.username"),
      password: value("web.password"),
    },
    discovery: {
      cidr: value("discovery.cidr"),
      timeoutMs: number("discovery.timeoutMs"),
    },
    devices,
  };
}

async function loadConfig() {
  const data = await api("/api/config");
  config = data.config;
  configLoaded = true;
  renderConfig();
}

async function saveConfig(event) {
  event?.preventDefault();
  const payload = readFormConfig();
  $("#save-state").textContent = "Speichern …";

  try {
    const result = await api("/api/config", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    config = payload;
    status = result.status;
    renderStatus();
    $("#save-state").textContent = "Gespeichert. Bridge neu starten, damit die Änderungen aktiv werden.";
    $("#save-restart-btn").classList.remove("hidden");
    toast("Konfiguration gespeichert");
    if (result.webChanged) {
      toast("Web-Port/Bind geändert: Container oder Prozess neu starten", true);
    }
    return true;
  } catch (error) {
    $("#save-state").textContent = `Fehler: ${error.message}`;
    toast(error.message, true);
    return false;
  }
}

async function restartBridge() {
  try {
    const result = await api("/api/restart", { method: "POST" });
    status = result.status;
    renderStatus();
    $("#save-restart-btn").classList.add("hidden");
    toast("Bridge neu gestartet");
  } catch (error) {
    toast(error.message, true);
  }
}

async function discover(cidr) {
  const button = $("#discover-btn");
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Suche läuft …";

  try {
    const result = await api("/api/discover", {
      method: "POST",
      body: JSON.stringify({ cidr }),
    });
    status = result.status;
    renderStatus();
    renderConfigCandidates(result.candidates);

    if (result.candidates.length === 0) {
      toast("Keine Kandidaten gefunden", true);
    } else if (result.candidates.length === 1 && configLoaded && !form.elements.namedItem("gateway.host").value) {
      form.elements.namedItem("gateway.host").value = result.candidates[0].host;
      markDirty();
      toast(`Gateway gefunden: ${result.candidates[0].host}`);
    } else {
      toast(`${result.candidates.length} Kandidat(en) gefunden`);
    }
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function renderConfigCandidates(candidates) {
  const container = $("#config-discovery");
  container.replaceChildren();

  for (const candidate of candidates) {
    container.append(createCandidate(candidate));
  }
}

function useCandidate(host) {
  if (!configLoaded) {
    loadConfig()
      .then(() => useCandidate(host))
      .catch(error => toast(error.message, true));
    return;
  }

  form.elements.namedItem("gateway.host").value = host;
  markDirty();
  switchTab("config");
  toast(`Gateway ${host} übernommen. Noch speichern.`);
}

async function testDevice(deviceId, name, on) {
  try {
    const result = await api("/api/test", {
      method: "POST",
      body: JSON.stringify({ deviceId, on }),
    });
    toast(`${name} ${on ? "ON" : "OFF"} gesendet${result.result.ack ? " · Gateway-Antwort" : ""}`);
    await refreshStatus();
  } catch (error) {
    toast(error.message, true);
  }
}

async function learnDevice(deviceId, name) {
  try {
    toast(`${name}: Anlernmodus 30 s - Steckdose muss jetzt im Lernmodus sein`);
    const result = await api("/api/learn", {
      method: "POST",
      body: JSON.stringify({ deviceId, seconds: 30 }),
    });
    toast(`${name}: ${result.sent} Anlern-Sendungen gesendet`);
    await refreshStatus();
  } catch (error) {
    toast(error.message, true);
  }
}

async function refreshStatus() {
  try {
    status = await api("/api/status");
    renderStatus();
  } catch (error) {
    setPill($("#pill-bridge"), "Verbindung fehlt", "error");
  }
}

function switchTab(name) {
  for (const tab of $$(".tab")) tab.classList.toggle("active", tab.dataset.tab === name);
  for (const panel of $$(".tab-panel")) panel.classList.toggle("active", panel.id === `tab-${name}`);

  if (name === "config" && !configLoaded) {
    loadConfig().catch(error => toast(error.message, true));
  }
}

function bindUi() {
  for (const tab of $$(".tab")) {
    tab.addEventListener("click", () => switchTab(tab.dataset.tab));
  }

  form.addEventListener("submit", saveConfig);
  $("#save-restart-btn").addEventListener("click", async event => {
    const saved = await saveConfig(event);
    if (saved) await restartBridge();
  });
  $("#restart-btn").addEventListener("click", () => {
    if (confirm("Matter-Bridge wirklich neu starten?")) restartBridge();
  });

  $("#discover-btn").addEventListener("click", () => {
    const cidr = form.elements.namedItem("discovery.cidr").value.trim();
    discover(cidr);
  });

  $("#status-discover-btn").addEventListener("click", () => discover(""));

  $("#add-device").addEventListener("click", () => {
    const body = $("#config-device-rows");
    body.querySelector(".empty-row")?.remove();
    body.append(createConfigDeviceRow());
    markDirty();
  });

  form.addEventListener("input", event => {
    if (event.target.matches("input, select")) markDirty();
  });
}

bindUi();
refreshStatus();
setInterval(refreshStatus, 2000);
