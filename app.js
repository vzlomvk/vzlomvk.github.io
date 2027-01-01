"use strict";

// Local theatrical UI. No VK API calls, account access, credentials, or telemetry.
function normalizeProfile(value) {
  let raw = String(value).trim();
  if (!raw) throw new Error("Укажи ссылку или id профиля.");
  if (raw.length > 200 || /\s/.test(raw)) throw new Error("Убери пробелы и проверь ссылку.");
  let handle;
  if (/^(?:https?:\/\/|(?:www\.|m\.)?vk\.(?:com|ru)(?:[\/:?#.]|$))/i.test(raw)) {
    let url;
    try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); }
    catch { throw new Error("Не удалось разобрать ссылку на профиль."); }
    const hosts = new Set(["vk.com", "www.vk.com", "m.vk.com", "vk.ru", "www.vk.ru", "m.vk.ru"]);
    if (!hosts.has(url.hostname.toLowerCase()) || url.username || url.password || url.port || !["http:", "https:"].includes(url.protocol)) {
      throw new Error("Нужна ссылка на профиль vk.com или vk.ru.");
    }
    const path = url.pathname.replace(/^\/+|\/+$/g, "");
    if (path.includes("/")) throw new Error("Нужна ссылка на профиль, без дополнительных разделов.");
    try { handle = decodeURIComponent(path); }
    catch { throw new Error("В ссылке есть некорректные символы."); }
  } else {
    handle = raw.replace(/^@/, "");
  }
  if (/^\d+$/.test(handle)) handle = `id${handle}`;
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.]{1,63}$/.test(handle) || handle.includes("..")) {
    throw new Error("Проверь формат: vk.com/username или id123456.");
  }
  if (/^(club|public|event|app)\d+$/i.test(handle) || ["feed", "im", "login", "join", "settings", "groups", "friends", "video", "music", "away.php"].includes(handle.toLowerCase())) {
    throw new Error("Нужен личный профиль, а не раздел или сообщество.");
  }
  return { handle, canonical: `vk.com/${handle}` };
}

if (typeof document !== "undefined") {
  const $ = (id) => document.getElementById(id);
  const ui = Object.fromEntries([
    "target-form", "profile-input", "input-error", "start-button", "clear-button", "target-status",
    "operation-id", "header-status", "session-label", "welcome-lines", "log-lines", "terminal-log",
    "stream-light", "stream-state", "line-count", "progress-value", "progress-fill", "progress-track",
    "phase-badge", "elapsed", "pause-button", "pause-label", "pause-icon", "cancel-button",
    "result-panel", "result-target", "result-session", "copy-log", "download-report", "new-run",
    "help-open", "help-dialog", "help-close", "help-done", "announcer", "toast", "footer-year"
  ].map(id => [id, $(id)]));
  const phases = ["Подготовка", "Формат адреса", "Визуальные этапы", "Сборка журнала", "Завершение"];
  const thresholds = [0, 18, 40, 64, 84];
  const phaseItems = [...document.querySelectorAll("[data-phase]")];
  const durationMs = 22000;
  let timer = null;
  let toastTimer = null;
  let state = freshState();

  function freshState() {
    return { status: "idle", progress: 0, elapsed: 0, startedAt: 0, phase: -1, nextEvent: 0, events: [], logs: [], target: null, session: "", startedOn: null };
  }
  function formatTime(ms) {
    const sec = Math.floor(ms / 1000);
    return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  }
  function announce(message) { ui.announcer.textContent = message; }
  function stopTimer() { if (timer !== null) clearInterval(timer); timer = null; }
  function makeSession() {
    const bytes = new Uint8Array(4);
    if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return [...bytes].map(n => n.toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  function addLog(tag, message, kind = "") {
    const time = formatTime(state.elapsed);
    state.logs.push({ time, tag, message });
    const row = document.createElement("div");
    row.className = `log-line ${kind}`.trim();
    const parts = [["log-time", time], [`log-tag ${kind}`, tag], ["log-message", message]];
    for (const [className, text] of parts) {
      const span = document.createElement("span");
      span.className = className.trim();
      span.textContent = text;
      row.append(span);
    }
    ui["log-lines"].append(row);
    ui["line-count"].textContent = `${state.logs.length} записей`;
    ui["terminal-log"].scrollTop = ui["terminal-log"].scrollHeight;
  }
  function setProgress(value) {
    state.progress = value;
    ui["progress-value"].firstChild.textContent = String(value);
    ui["progress-fill"].style.width = `${value}%`;
    ui["progress-track"].setAttribute("aria-valuenow", String(value));
    ui.elapsed.textContent = formatTime(state.elapsed);
    const phase = value >= 100 ? 5 : thresholds.reduce((found, threshold, index) => value >= threshold ? index : found, -1);
    if (phase !== state.phase) {
      state.phase = phase;
      if (state.status === "running" && phase < 5) announce(`${phases[phase]}. ${value} процентов.`);
    }
    phaseItems.forEach((item, index) => {
      const done = index < phase;
      const current = index === phase && state.status !== "idle" && state.status !== "cancelled";
      item.classList.toggle("done", done);
      item.classList.toggle("current", current);
      item.querySelector(".phase-state").textContent = done ? "OK" : current ? "···" : "—";
    });
  }
  function renderStatus() {
    const running = state.status === "running";
    const paused = state.status === "paused";
    const active = running || paused;
    const complete = state.status === "complete";
    ui["profile-input"].disabled = active;
    ui["start-button"].disabled = active;
    ui["pause-button"].disabled = !active;
    ui["pause-button"].setAttribute("aria-pressed", String(paused));
    ui["cancel-button"].disabled = !active;
    ui["pause-label"].textContent = paused ? "продолжить" : "пауза";
    ui["pause-icon"].textContent = paused ? "▶" : "Ⅱ";
    ui["stream-light"].classList.toggle("active", running);
    ui["terminal-log"].classList.toggle("running", running);
    ui["phase-badge"].className = `phase-badge${paused ? " pause" : complete ? " complete" : state.status === "cancelled" ? " stop" : ""}`;
    const labels = {
      idle: ["система готова", "готов к запуску", "STANDBY", "ОЖИДАНИЕ"],
      running: ["операция активна", "операция выполняется", "LIVE", "В ПРОЦЕССЕ"],
      paused: ["операция на паузе", "ожидание оператора", "PAUSED", "ПАУЗА"],
      cancelled: ["операция остановлена", "остановлено оператором", "STOPPED", "ОТМЕНЕНО"],
      complete: ["сеанс завершён", "сеанс завершён", "COMPLETE", "ГОТОВО"]
    }[state.status];
    [ui["header-status"], ui["target-status"], ui["stream-state"], ui["phase-badge"]].forEach((el, i) => { el.textContent = labels[i]; });
    ui["result-panel"].hidden = !complete;
  }
  function makeEvents(target, session) {
    return [
      [0, "INIT", "визуальный сеанс инициализирован в браузере"],
      [2, "INFO", `адрес в журнале: ${target.canonical}`],
      [5, "INFO", `идентификатор сеанса: ${session}`],
      [9, "OK", "входная строка нормализована", "ok"],
      [14, "OK", "контекст визуального сеанса создан", "ok"],
      [19, "FORM", "нормализация адреса завершена"],
      [24, "INFO", "переход к визуальным этапам"],
      [30, "OK", "последовательность отображения подготовлена", "ok"],
      [35, "STEP", "выполнение анимации этапов"],
      [41, "VIEW", "обновление индикатора прогресса"],
      [46, "INFO", "журнал пополняется событиями сеанса"],
      [51, "OK", "этап отображения завершён", "ok"],
      [56, "VIEW", "отрисовка следующего этапа"],
      [61, "OK", "визуальная последовательность продолжается", "ok"],
      [65, "LOG", "подготовка журнала сеанса"],
      [70, "INFO", `маркер сеанса: ${session.slice(0, 4)}-${session.slice(4)}`],
      [75, "OK", "события записаны в памяти вкладки", "ok"],
      [80, "LOG", "подготовка итогового протокола"],
      [85, "VIEW", "завершающий этап анимации"],
      [90, "OK", "события доступны для копирования", "ok"],
      [95, "LOG", "формирование итогового состояния"],
      [99, "OK", "визуальная последовательность завершена", "ok"]
    ];
  }
  function tick() {
    if (state.status !== "running") return;
    const activeElapsed = Math.min(durationMs, state.elapsed + performance.now() - state.startedAt);
    const progress = Math.min(100, Math.floor(activeElapsed / durationMs * 100));
    ui.elapsed.textContent = formatTime(activeElapsed);
    setProgress(progress);
    ui.elapsed.textContent = formatTime(activeElapsed);
    while (state.nextEvent < state.events.length && progress >= state.events[state.nextEvent][0]) {
      const [, tag, message, kind] = state.events[state.nextEvent++];
      const base = state.elapsed;
      state.elapsed = activeElapsed;
      addLog(tag, message, kind);
      state.elapsed = base;
    }
    if (progress === 100) {
      state.elapsed = durationMs;
      stopTimer();
      state.status = "complete";
      setProgress(100);
      addLog("DONE", "сеанс завершён. журнал готов к сохранению.", "complete");
      ui["result-target"].textContent = state.target.canonical;
      ui["result-session"].textContent = state.session;
      renderStatus();
      ui["result-panel"].scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      announce("Сеанс завершён. Протокол готов к сохранению. Доступна кнопка связи в telegram.");
    }
  }
  function start(value) {
    if (["running", "paused"].includes(state.status)) return;
    let target;
    try { target = normalizeProfile(value); }
    catch (error) {
      ui["input-error"].textContent = error.message;
      ui["input-error"].hidden = false;
      ui["profile-input"].setAttribute("aria-invalid", "true");
      ui["profile-input"].focus();
      return;
    }
    reset(false);
    state.target = target;
    state.session = makeSession();
    state.startedOn = new Date().toISOString();
    state.events = makeEvents(target, state.session);
    state.status = "running";
    state.startedAt = performance.now();
    ui["profile-input"].value = target.canonical;
    ui["operation-id"].textContent = `OP / ${state.session.slice(0, 4)}`;
    ui["session-label"].textContent = state.session;
    ui["welcome-lines"].hidden = true;
    renderStatus();
    tick();
    timer = setInterval(tick, 100);
    ui["pause-button"].focus({ preventScroll: true });
    announce("Операция запущена. Инициализация.");
  }
  function pauseOrResume() {
    if (state.status === "running") {
      state.elapsed = Math.min(durationMs, state.elapsed + performance.now() - state.startedAt);
      stopTimer();
      state.status = "paused";
      addLog("HOLD", "поток приостановлен оператором", "pause");
      announce("Операция на паузе.");
    } else if (state.status === "paused") {
      state.status = "running";
      state.startedAt = performance.now();
      addLog("CONT", "продолжение с контрольной точки", "ok");
      timer = setInterval(tick, 100);
      announce("Операция продолжена.");
    }
    renderStatus();
  }
  function cancel() {
    if (!["running", "paused"].includes(state.status)) return;
    if (state.status === "running") state.elapsed = Math.min(durationMs, state.elapsed + performance.now() - state.startedAt);
    stopTimer();
    state.status = "cancelled";
    setProgress(state.progress);
    addLog("STOP", "операция отменена. контекст освобождён.", "stop");
    ui.elapsed.textContent = formatTime(state.elapsed);
    renderStatus();
    announce("Операция отменена.");
    ui["profile-input"].focus({ preventScroll: true });
  }
  function reset(clearInput = true) {
    stopTimer();
    state = freshState();
    ui["log-lines"].replaceChildren();
    ui["welcome-lines"].hidden = false;
    ui["terminal-log"].scrollTop = 0;
    ui["line-count"].textContent = "0 записей";
    ui["session-label"].textContent = "—";
    ui["operation-id"].textContent = "OP / ————";
    ui["input-error"].hidden = true;
    ui["input-error"].textContent = "";
    ui["profile-input"].removeAttribute("aria-invalid");
    if (clearInput) ui["profile-input"].value = "";
    ui["result-target"].textContent = "";
    ui["result-session"].textContent = "";
    setProgress(0);
    state.phase = -1;
    phaseItems.forEach(item => { item.classList.remove("done", "current"); item.querySelector(".phase-state").textContent = "—"; });
    renderStatus();
  }
  function reportText() {
    const intro = ["VZLOMVK / OPERATION PROTOCOL", "", `Session: ${state.session || "—"}`, `Target: ${state.target?.canonical || "—"}`, `Started: ${state.startedOn || "—"}`, `State: ${state.status}`, `Progress: ${state.progress}%`, ""];
    return [...intro, ...state.logs.map(line => `[${line.time}] ${line.tag.padEnd(5)} ${line.message}`)].join("\n");
  }
  function toast(message) {
    if (toastTimer !== null) clearTimeout(toastTimer);
    ui.toast.textContent = message;
    ui.toast.hidden = false;
    toastTimer = setTimeout(() => { ui.toast.hidden = true; toastTimer = null; }, 2800);
  }
  async function copyLog() {
    if (state.logs.length === 0) { toast("журнал пока пуст"); return; }
    try { await navigator.clipboard.writeText(reportText()); toast("журнал скопирован"); }
    catch { toast("буфер обмена недоступен. протокол можно сохранить после завершения."); }
  }
  function downloadReport() {
    if (state.status !== "complete") return;
    const blob = new Blob(["\ufeff", reportText()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vzlomvk-session-${state.session}.txt`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("протокол сохранён");
  }
  ui["target-form"].addEventListener("submit", event => { event.preventDefault(); start(ui["profile-input"].value); });
  ui["profile-input"].addEventListener("input", () => { ui["input-error"].hidden = true; ui["profile-input"].removeAttribute("aria-invalid"); });
  ui["pause-button"].addEventListener("click", pauseOrResume);
  ui["cancel-button"].addEventListener("click", cancel);
  ui["clear-button"].addEventListener("click", () => { reset(); ui["profile-input"].focus({ preventScroll: true }); announce("Терминал сброшен."); });
  ui["copy-log"].addEventListener("click", copyLog);
  ui["download-report"].addEventListener("click", downloadReport);
  ui["new-run"].addEventListener("click", () => { reset(); ui["profile-input"].focus(); ui["target-form"].scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); });
  ui["help-open"].addEventListener("click", () => ui["help-dialog"].showModal());
  for (const id of ["help-close", "help-done"]) ui[id].addEventListener("click", () => ui["help-dialog"].close());
  ui["help-dialog"].addEventListener("click", event => { if (event.target === ui["help-dialog"]) { const r = event.target.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) ui["help-dialog"].close(); } });
  document.addEventListener("keydown", event => { if (event.key === "Escape" && !ui["help-dialog"].open) { event.preventDefault(); cancel(); } });
  window.addEventListener("pagehide", () => {
    if (state.status === "running") state.elapsed = Math.min(durationMs, state.elapsed + performance.now() - state.startedAt);
    stopTimer();
  });
  window.addEventListener("pageshow", event => { if (event.persisted && state.status === "running") { state.startedAt = performance.now(); stopTimer(); timer = setInterval(tick, 100); } });
  ui["footer-year"].textContent = String(new Date().getFullYear());
  renderStatus();
}
