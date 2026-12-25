/* Attendly · RFID attendance dashboard
   Data layer: Supabase (if configured in config.js) or this browser's localStorage. */
(() => {
  "use strict";
  const CFG = window.ATTENDLY_CONFIG || {};
  const ALLOWED = (CFG.ALLOWED_EMAIL || "").toLowerCase();
  const SAP_URL = CFG.SAP_URL;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- date helpers (India time) ----------
  const tz = "Asia/Kolkata";
  const dayKey = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d); // YYYY-MM-DD
  const timeStr = (iso) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const minutesNow = (d = new Date()) => { const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).split(":").map(Number); return h * 60 + m; };
  const normUid = (s) => {
    const hex = String(s).toUpperCase().match(/[0-9A-F]{2}/g);
    return hex && hex.length >= 4 ? hex.join(" ") : null;
  };

  // ---------- data layer ----------
  const LocalDB = {
    mode: "local",
    _get(k, d) { try { return JSON.parse(localStorage.getItem("attendly." + k)) ?? d; } catch { return d; } },
    _set(k, v) { localStorage.setItem("attendly." + k, JSON.stringify(v)); },
    async learners() { return this._get("learners", []); },
    async addLearner(l) {
      const all = this._get("learners", []);
      if (all.some((x) => x.usn.toUpperCase() === l.usn.toUpperCase())) throw new Error("A learner with this USN already exists.");
      if (all.some((x) => x.card_uid === l.card_uid)) throw new Error("This card UID is already assigned.");
      all.push({ ...l, id: crypto.randomUUID(), created_at: new Date().toISOString() });
      this._set("learners", all);
    },
    async deleteLearner(id) {
      this._set("learners", this._get("learners", []).filter((x) => x.id !== id));
      this._set("attendance", this._get("attendance", []).map((a) => (a.learner_id === id ? { ...a, learner_id: null } : a)));
    },
    async attendance(from, to) { return this._get("attendance", []).filter((a) => a.scan_date >= from && a.scan_date <= to).sort((a, b) => b.scanned_at.localeCompare(a.scanned_at)); },
    async addAttendance(rec) {
      const all = this._get("attendance", []);
      if (rec.learner_id && all.some((a) => a.learner_id === rec.learner_id && a.scan_date === rec.scan_date)) return { duplicate: true };
      all.push({ ...rec, id: Date.now() + Math.random() }); this._set("attendance", all); return { ok: true };
    },
    async deleteAttendance(id) { this._set("attendance", this._get("attendance", []).filter((a) => String(a.id) !== String(id))); },
    async settings() { return { class_start: "09:00", grace_minutes: "10", ...this._get("settings", {}) }; },
    async saveSettings(s) { this._set("settings", s); },
  };

  const makeSupabaseDB = (sb) => ({
    mode: "supabase",
    async learners() { const { data, error } = await sb.from("learners").select("*").order("usn"); if (error) throw error; return data; },
    async addLearner(l) {
      const { error } = await sb.from("learners").insert(l);
      if (error) throw new Error(error.code === "23505" ? "USN or card UID already exists." : error.message);
    },
    async deleteLearner(id) { const { error } = await sb.from("learners").delete().eq("id", id); if (error) throw error; },
    async attendance(from, to) {
      const { data, error } = await sb.from("attendance").select("*").gte("scan_date", from).lte("scan_date", to).order("scanned_at", { ascending: false });
      if (error) throw error; return data;
    },
    async addAttendance(rec) {
      const { error } = await sb.from("attendance").insert(rec);
      if (error) { if (error.code === "23505") return { duplicate: true }; throw error; }
      return { ok: true };
    },
    async deleteAttendance(id) { const { error } = await sb.from("attendance").delete().eq("id", id); if (error) throw error; },
    async settings() {
      const { data, error } = await sb.from("settings").select("*"); if (error) throw error;
      const s = { class_start: "09:00", grace_minutes: "10" }; data.forEach((r) => (s[r.key] = r.value)); return s;
    },
    async saveSettings(s) {
      const rows = Object.entries(s).map(([key, value]) => ({ key, value: String(value) }));
      const { error } = await sb.from("settings").upsert(rows); if (error) throw error;
    },
  });

  const useCloud = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase);
  const sb = useCloud ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;
  const DB = useCloud ? makeSupabaseDB(sb) : LocalDB;

  // ---------- state ----------
  const state = { learners: [], today: [], settings: { class_start: "09:00", grace_minutes: "10" }, lastUid: null, user: null };

  // ---------- toast ----------
  let toastT;
  const toast = (msg) => { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600); };

  // ---------- auth ----------
  const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  let creating = false;

  const Auth = {
    async session() {
      if (useCloud) { const { data } = await sb.auth.getSession(); const e = data.session?.user?.email?.toLowerCase(); return e === ALLOWED ? e : null; }
      return sessionStorage.getItem("attendly.session") === ALLOWED || localStorage.getItem("attendly.remember") === ALLOWED ? ALLOWED : null;
    },
    async signIn(email, pw) {
      if (useCloud) {
        const { error } = await sb.auth.signInWithPassword({ email, password: pw });
        if (error) throw new Error(error.message === "Invalid login credentials" ? "Wrong password, or the admin account has not been created yet." : error.message);
        return;
      }
      const stored = localStorage.getItem("attendly.pw");
      if (!stored) throw new Error("No admin password yet. Use “First time here?” below.");
      if ((await sha(email + ":" + pw)) !== stored) throw new Error("Wrong password.");
      sessionStorage.setItem("attendly.session", email); localStorage.setItem("attendly.remember", email);
    },
    async create(email, pw) {
      if (useCloud) {
        const { error } = await sb.auth.signUp({ email, password: pw });
        if (error) throw new Error(error.message);
        const r = await sb.auth.signInWithPassword({ email, password: pw });
        if (r.error) throw new Error("Account created. Confirm the email Supabase sent you, then sign in.");
        return;
      }
      if (localStorage.getItem("attendly.pw")) throw new Error("An admin password already exists on this browser. Sign in instead.");
      localStorage.setItem("attendly.pw", await sha(email + ":" + pw));
      sessionStorage.setItem("attendly.session", email); localStorage.setItem("attendly.remember", email);
    },
    async signOut() {
      if (useCloud) await sb.auth.signOut();
      sessionStorage.removeItem("attendly.session"); localStorage.removeItem("attendly.remember");
    },
  };

  $("#modeNote").textContent = useCloud ? "Connected to the Attendly cloud database." : "Local mode: data is saved in this browser only.";
  $("#firstTimeBtn").addEventListener("click", () => {
    creating = !creating;
    $("#loginBtn").firstChild.textContent = creating ? "Create admin password " : "Sign in to dashboard ";
    $("#firstTimeBtn").textContent = creating ? "Already have a password? Sign in" : "First time here? Create the admin password";
    $("#loginSub").textContent = creating ? "Choose a password for " + ALLOWED + " (at least 6 characters)." : "Sign in with the administrator Gmail account.";
    $("#loginError").textContent = "";
  });
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#emailInput").value.trim().toLowerCase(), pw = $("#passwordInput").value;
    const err = $("#loginError"); err.textContent = "";
    if (email !== ALLOWED) { err.textContent = "Access is restricted to the Attendly administrator account."; return; }
    try { creating ? await Auth.create(email, pw) : await Auth.signIn(email, pw); enterApp(email); }
    catch (ex) { err.textContent = ex.message; }
  });
  $("#logoutBtn").addEventListener("click", async () => { await Auth.signOut(); location.hash = ""; location.reload(); });

  // ---------- 3D tilt ----------
  const bindTilt = (el, max = 8) => {
    el.addEventListener("mousemove", (e) => {
      const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `perspective(900px) rotateY(${x * max}deg) rotateX(${-y * max}deg) translateZ(6px)`;
    });
    el.addEventListener("mouseleave", () => (el.style.transform = ""));
  };
  $$(".tilt").forEach((el) => bindTilt(el, el.id === "loginCard" ? 6 : 10));

  // ---------- routing ----------
  const showView = () => {
    const v = (location.hash || "#dashboard").slice(1);
    const name = ["dashboard", "attendance", "people", "reports", "settings"].includes(v) ? v : "dashboard";
    $$(".view").forEach((s) => (s.hidden = s.dataset.view !== name));
    $$(".nav-link").forEach((a) => a.classList.toggle("active", a.dataset.view === name));
    if (name === "attendance") renderAttendanceTable();
    if (name === "reports") renderInsights();
  };
  window.addEventListener("hashchange", showView);

  // ---------- header ----------
  const setHeader = () => {
    const now = new Date();
    $("#todayLabel").textContent = now.toLocaleDateString("en-IN", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }) + " · " + (CFG.CLASS_NAME || "");
    const h = Math.floor(minutesNow(now) / 60);
    const g = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    const name = CFG.ADMIN_NAME || (state.user ? state.user.split("@")[0].replace(/[0-9._]+/g, " ").trim() : "");
    $("#greeting").innerHTML = `${g}${name ? ", " + esc(name.charAt(0).toUpperCase() + name.slice(1)) : ""} <span>✦</span>`;
  };
  [$("#sapButton"), $("#sapTile")].forEach((a) => (a.href = SAP_URL));

  // ---------- load + render ----------
  const learnerById = (id) => state.learners.find((l) => l.id === id);
  const initials = (n) => (n || "?").split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  const refresh = async () => {
    try {
      const t = dayKey();
      [state.learners, state.today, state.settings] = await Promise.all([DB.learners(), DB.attendance(t, t), DB.settings()]);
    } catch (ex) { toast("Database error: " + (ex.message || ex)); }
    renderOverview(); renderLearners();
    if (!$('[data-view="attendance"]').hidden) renderAttendanceTable();
    if (!$('section[data-view="reports"]').hidden) renderInsights();
  };

  const renderOverview = () => {
    const t = state.today;
    const present = t.filter((a) => a.status === "present").length, late = t.filter((a) => a.status === "late").length, unk = t.filter((a) => a.status === "unknown").length;
    $("#registeredCount").textContent = state.learners.length;
    $("#presentCount").textContent = present + late;
    $("#presentSub").textContent = state.learners.length ? `${Math.round(((present + late) / state.learners.length) * 100)}% of registered learners` : "Add learners to begin";
    $("#lateCount").textContent = late;
    $("#lateSub").textContent = `After ${state.settings.class_start} + ${state.settings.grace_minutes} min`;
    $("#unknownCount").textContent = unk;

    const list = $("#activityList");
    list.innerHTML = t.length ? t.slice(0, 8).map(activityHtml).join("") : `<p class="empty">No cards have been scanned today.</p>`;
    renderWeek(); renderPrograms();
  };
  const statusLabel = { present: "Present", late: "Late", unknown: "Unknown card" };
  const activityHtml = (a) => {
    const l = learnerById(a.learner_id);
    return `<div class="activity"><span class="avatar small">${l ? esc(initials(l.name)) : "?"}</span><div><b>${l ? esc(l.name) : "Unregistered card"}</b><small>${l ? esc(l.usn) + " · " : ""}${esc(a.card_uid)} · ${timeStr(a.scanned_at)}</small></div><span class="tag ${a.status}">${statusLabel[a.status]}</span></div>`;
  };

  const renderWeek = async () => {
    const days = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) { const d = new Date(now.getTime() - i * 864e5); days.push({ key: dayKey(d), label: d.toLocaleDateString("en-IN", { timeZone: tz, weekday: "short" }) }); }
    let rows = [];
    try { rows = await DB.attendance(days[0].key, days[6].key); } catch {}
    const total = Math.max(state.learners.length, 1);
    $("#weekChart").innerHTML = days.map((d, i) => {
      const n = new Set(rows.filter((r) => r.scan_date === d.key && r.learner_id).map((r) => r.learner_id)).size;
      const pct = Math.min(100, Math.round((n / total) * 100));
      return `<div class="bar ${i === 6 ? "today" : ""}"><em>${pct}%</em><div class="col" style="height:${Math.max(pct, 2) * 0.82}%"></div><b>${d.label}</b></div>`;
    }).join("");
  };

  const renderPrograms = () => {
    const by = {};
    state.learners.forEach((l) => (by[l.program] ??= { total: 0, here: 0 }).total++);
    const hereIds = new Set(state.today.filter((a) => a.learner_id).map((a) => a.learner_id));
    state.learners.forEach((l) => hereIds.has(l.id) && by[l.program].here++);
    const keys = Object.keys(by);
    $("#programList").innerHTML = keys.length ? keys.map((k) => {
      const p = Math.round((by[k].here / by[k].total) * 100);
      return `<div class="class-row"><span class="class-badge">${esc(k.slice(0, 3))}</span><p><b>${esc(k)}</b><small>${by[k].here} of ${by[k].total} checked in</small></p><strong>${p}%<span class="meter"><i style="width:${p}%"></i></span></strong></div>`;
    }).join("") : `<p class="empty">Programs appear once learners are added.</p>`;
  };

  // ---------- scanning ----------
  const flash = (cls) => { const w = $("#scannerWindow"); w.classList.remove("ok", "bad", "warn", "tap"); void w.offsetWidth; w.classList.add("tap", cls); setTimeout(() => w.classList.remove(cls, "tap"), 1400); };
  const handleUid = async (raw) => {
    const uid = normUid(raw);
    if (!uid) return;
    state.lastUid = uid;
    const l = state.learners.find((x) => x.card_uid === uid);
    let status = "unknown";
    if (l) {
      const [h, m] = state.settings.class_start.split(":").map(Number);
      status = minutesNow() > h * 60 + m + Number(state.settings.grace_minutes || 0) ? "late" : "present";
    }
    const rec = { learner_id: l ? l.id : null, card_uid: uid, status, scanned_at: new Date().toISOString(), scan_date: dayKey() };
    let res;
    try { res = await DB.addAttendance(rec); } catch (ex) { toast("Could not save scan: " + (ex.message || ex)); return; }
    $("#lastAvatar").textContent = l ? initials(l.name) : "?";
    $("#lastName").textContent = l ? `${l.name} · ${l.usn}` : "Unregistered card";
    $("#lastDetail").textContent = `UID ${uid} · ${timeStr(rec.scanned_at)}`;
    const tag = $("#lastResult");
    if (res.duplicate) { tag.className = "tag dup"; tag.textContent = "Already marked"; flash("warn"); $("#scanStatus").textContent = "Already checked in today"; }
    else { tag.className = "tag " + status; tag.textContent = statusLabel[status]; flash(status === "unknown" ? "bad" : status === "late" ? "warn" : "ok"); $("#scanStatus").textContent = l ? `Welcome, ${l.name.split(" ")[0]}` : "Card not registered"; }
    $("#scanHelper").textContent = l ? "Attendance saved to the database" : "Open Learners and use “Use last scan” to register it";
    await refresh();
  };
  $("#simForm").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#simInput").value; if (!normUid(v)) return toast("Enter a UID like A3 4F 12 9C"); handleUid(v); $("#simInput").value = ""; });

  // ---------- Web Serial (Arduino) ----------
  let port, reader, keepReading = false;
  const setConnected = (on, label) => {
    $("#deviceHeading").innerHTML = `<span class="status-dot ${on ? "on" : ""}"></span> ${on ? "Device connected" : "Device disconnected"}`;
    $("#devicePort").textContent = on ? `Arduino Uno · ${label || "serial port"} · 9600 baud` : "Arduino Uno · No serial port selected";
    const c = $("#connectionState"); c.classList.toggle("on", on); c.innerHTML = `<i></i> ${on ? "Connected" : "Disconnected"}`;
    $("#scannerDevice").textContent = on ? "Arduino Uno · RFID reader online" : "Arduino Uno · RFID reader offline";
    $("#scannerWindow").classList.toggle("online", on);
    $("#scanStatus").textContent = on ? "Ready, tap a card" : "Reader not connected";
    $("#scanHelper").textContent = on ? "Hold the RFID card near the reader" : "Connect your Arduino Uno to start scanning cards";
    $("#serialBtn").hidden = on; $("#disconnectBtn").hidden = !on;
    $("#serialNote").textContent = on ? "Arduino connected. Scans are saved automatically." : "No Arduino is currently connected.";
  };
  const connectSerial = async () => {
    if (!("serial" in navigator)) { $("#serialNote").textContent = "Web Serial is not supported here. Open this page in Chrome or Edge on a laptop."; return; }
    try {
      port = await navigator.serial.requestPort();
      await port.open({ baudRate: 9600 });
      const info = port.getInfo(); setConnected(true, info.usbProductId ? `USB ${info.usbVendorId?.toString(16)}:${info.usbProductId.toString(16)}` : "serial port");
      $("#connectionDialog").close(); toast("Arduino connected");
      keepReading = true; readLoop();
    } catch (ex) { $("#serialNote").textContent = "Connection cancelled or failed: " + ex.message; }
  };
  const readLoop = async () => {
    const decoder = new TextDecoderStream(); const closed = port.readable.pipeTo(decoder.writable).catch(() => {});
    reader = decoder.readable.getReader(); let buf = "";
    try {
      while (keepReading) {
        const { value, done } = await reader.read(); if (done) break;
        buf += value; let i;
        while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) handleUid(line); }
      }
    } catch {}
    try { reader.releaseLock(); } catch {}
    await closed;
  };
  const disconnectSerial = async () => {
    keepReading = false;
    try { await reader?.cancel(); } catch {}
    try { await port?.close(); } catch {}
    setConnected(false); toast("Arduino disconnected");
  };
  $("#connectBtn").addEventListener("click", () => $("#connectionDialog").showModal());
  $(".close-dialog").addEventListener("click", () => $("#connectionDialog").close());
  $("#serialBtn").addEventListener("click", connectSerial);
  $("#disconnectBtn").addEventListener("click", disconnectSerial);
  if ("serial" in navigator) navigator.serial.addEventListener("disconnect", () => setConnected(false));

  // ---------- learners ----------
  const renderLearners = () => {
    $("#learnerBody").innerHTML = state.learners.length ? state.learners.map((l) => `<tr><td class="mono">${esc(l.usn)}</td><td>${esc(l.name)}</td><td>${esc(l.program)}</td><td class="mono">${esc(l.card_uid)}</td><td><button class="row-del" data-del-learner="${esc(l.id)}">Remove</button></td></tr>`).join("")
      : `<tr><td colspan="5" class="empty">No learners yet. Add one on the left.</td></tr>`;
  };
  $("#useLastUid").addEventListener("click", () => { if (state.lastUid) $("#lUid").value = state.lastUid; else toast("Scan a card first"); });
  $("#learnerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#learnerMsg"); msg.className = "form-msg"; msg.textContent = "";
    const uid = normUid($("#lUid").value);
    if (!uid) { msg.className = "form-msg err"; msg.textContent = "Card UID must be hex bytes, e.g. A3 4F 12 9C"; return; }
    try {
      await DB.addLearner({ usn: $("#lUsn").value.trim().toUpperCase(), name: $("#lName").value.trim(), program: $("#lProgram").value.trim() || "CSE", card_uid: uid });
      e.target.reset(); $("#lProgram").value = "CSE"; msg.textContent = "Learner saved."; await refresh();
    } catch (ex) { msg.className = "form-msg err"; msg.textContent = ex.message; }
  });
  document.addEventListener("click", async (e) => {
    const del = e.target.closest("[data-del-learner]");
    if (del && confirm("Remove this learner? Their past scans are kept as unregistered.")) { await DB.deleteLearner(del.dataset.delLearner); await refresh(); }
    const delA = e.target.closest("[data-del-att]");
    if (delA && confirm("Delete this attendance entry?")) { await DB.deleteAttendance(delA.dataset.delAtt); await refresh(); renderAttendanceTable(); }
    const reg = e.target.closest("[data-register]");
    if (reg) { location.hash = "#people"; $("#lUid").value = reg.dataset.register; $("#lUsn").focus(); }
  });

  // ---------- live attendance table ----------
  const dateFilter = $("#dateFilter");
  dateFilter.value = dayKey();
  dateFilter.addEventListener("change", () => renderAttendanceTable());
  const renderAttendanceTable = async () => {
    const d = dateFilter.value || dayKey();
    let rows = []; try { rows = await DB.attendance(d, d); } catch (ex) { toast(ex.message); }
    $("#attendanceBody").innerHTML = rows.length ? rows.map((a) => {
      const l = learnerById(a.learner_id);
      return `<tr><td class="mono">${timeStr(a.scanned_at)}</td><td class="mono">${l ? esc(l.usn) : "—"}</td><td>${l ? esc(l.name) : "Unregistered card"}</td><td>${l ? esc(l.program) : "—"}</td><td class="mono">${esc(a.card_uid)}</td><td><span class="tag ${a.status}">${statusLabel[a.status]}</span></td><td>${l ? "" : `<button class="row-add" data-register="${esc(a.card_uid)}">Register</button> `}<button class="row-del" data-del-att="${esc(a.id)}">×</button></td></tr>`;
    }).join("") : `<tr><td colspan="7" class="empty">No scans recorded on this date.</td></tr>`;
  };

  // ---------- insights ----------
  $("#toDate").value = dayKey(); $("#fromDate").value = dayKey(new Date(Date.now() - 29 * 864e5));
  ["#fromDate", "#toDate"].forEach((s) => $(s).addEventListener("change", () => renderInsights()));
  const summarize = (rows) => {
    const classDays = [...new Set(rows.filter((r) => r.learner_id).map((r) => r.scan_date))];
    return state.learners.map((l) => {
      const mine = rows.filter((r) => r.learner_id === l.id);
      const present = mine.filter((r) => r.status === "present").length, late = mine.filter((r) => r.status === "late").length;
      const absent = Math.max(classDays.length - present - late, 0);
      const pct = classDays.length ? Math.round(((present + late) / classDays.length) * 100) : 0;
      return { USN: l.usn, Name: l.name, Program: l.program, Present: present, Late: late, Absent: absent, "Class days": classDays.length, "Attendance %": pct };
    });
  };
  const renderInsights = async () => {
    let rows = []; try { rows = await DB.attendance($("#fromDate").value, $("#toDate").value); } catch (ex) { toast(ex.message); }
    const s = summarize(rows);
    $("#insightBody").innerHTML = s.length ? s.map((r) => `<tr><td class="mono">${esc(r.USN)}</td><td>${esc(r.Name)}</td><td>${r.Present}</td><td>${r.Late}</td><td>${r.Absent}</td><td><b>${r["Attendance %"]}%</b><span class="meter"><i style="width:${r["Attendance %"]}%"></i></span></td></tr>`).join("")
      : `<tr><td colspan="6" class="empty">No learners yet.</td></tr>`;
  };

  // ---------- Excel export ----------
  const exportExcel = async (from, to) => {
    if (!window.XLSX) { toast("Excel library failed to load. Check your internet connection."); return false; }
    let rows = [];
    try { rows = await DB.attendance(from, to); } catch (ex) { toast(ex.message); return false; }
    rows = [...rows].sort((a, b) => a.scanned_at.localeCompare(b.scanned_at));
    const detail = rows.map((a) => {
      const l = learnerById(a.learner_id);
      return { Date: a.scan_date, Time: timeStr(a.scanned_at), USN: l ? l.usn : "", Name: l ? l.name : "Unregistered card", Program: l ? l.program : "", "Card UID": a.card_uid, Status: statusLabel[a.status] };
    });
    // absentees for each class day
    const days = [...new Set(rows.filter((r) => r.learner_id).map((r) => r.scan_date))];
    days.forEach((d) => {
      const here = new Set(rows.filter((r) => r.scan_date === d && r.learner_id).map((r) => r.learner_id));
      state.learners.filter((l) => !here.has(l.id)).forEach((l) => detail.push({ Date: d, Time: "", USN: l.usn, Name: l.name, Program: l.program, "Card UID": l.card_uid, Status: "Absent" }));
    });
    detail.sort((a, b) => (a.Date + a.USN).localeCompare(b.Date + b.USN));
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(detail.length ? detail : [{ Date: "", Time: "", USN: "", Name: "No scans in this period", Program: "", "Card UID": "", Status: "" }]);
    ws1["!cols"] = [12, 11, 14, 24, 10, 16, 14].map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws1, "Attendance");
    const ws2 = XLSX.utils.json_to_sheet(summarize(rows));
    ws2["!cols"] = [14, 24, 10, 9, 7, 8, 11, 13].map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws2, "Summary");
    XLSX.writeFile(wb, from === to ? `Attendance_${from}.xlsx` : `Attendance_${from}_to_${to}.xlsx`);
    toast("Excel file downloaded");
    return true;
  };
  $("#exportBtn").addEventListener("click", () => exportExcel(dayKey(), dayKey()));
  $("#exportDayBtn").addEventListener("click", () => exportExcel(dateFilter.value, dateFilter.value));
  $("#exportRangeBtn").addEventListener("click", () => exportExcel($("#fromDate").value, $("#toDate").value));
  $("#exportSapBtn").addEventListener("click", async () => {
    const w = window.open("about:blank", "_blank"); // open first so popup blockers allow it
    const ok = await exportExcel(dayKey(), dayKey());
    if (w) { if (ok) w.location.href = SAP_URL; else w.close(); }
    if (ok) toast("Excel downloaded. Upload it in SAP Fiori.");
  });

  // ---------- settings ----------
  $("#allowedEmail").textContent = ALLOWED;
  $("#dbInfo").textContent = useCloud ? `Cloud database (Supabase): ${CFG.SUPABASE_URL}` : "Local database in this browser. Add your Supabase URL and key in config.js to sync across devices.";
  $("#settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const s = { class_start: $("#sStart").value, grace_minutes: String($("#sGrace").value) };
    try { await DB.saveSettings(s); state.settings = s; $("#settingsMsg").textContent = "Saved."; renderOverview(); } catch (ex) { $("#settingsMsg").textContent = ex.message; }
  });
  $("#backupBtn").addEventListener("click", async () => {
    const data = { learners: await DB.learners(), attendance: await DB.attendance("2000-01-01", "2999-12-31"), settings: await DB.settings() };
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })); a.download = `attendly-backup-${dayKey()}.json`; a.click();
  });

  // ---------- start ----------
  const enterApp = async (email) => {
    state.user = email;
    $("#loginScreen").classList.add("is-hidden"); $("#shell").hidden = false;
    $("#userEmail").textContent = email; $("#userInitials").textContent = email.slice(0, 2).toUpperCase();
    $("#dbMode").textContent = useCloud ? "Cloud database" : "Local database";
    setHeader(); setConnected(false); showView();
    await refresh();
    $("#sStart").value = state.settings.class_start; $("#sGrace").value = state.settings.grace_minutes;
    if (useCloud) {
      sb.channel("attendance-live").on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, () => refresh()).subscribe();
    }
    setInterval(setHeader, 60000);
  };
  Auth.session().then((e) => { if (e) enterApp(e); });
})();
