// Anova sidebar panel: multi-step oven recipes for the LOCAL ovens (anova-oven-rs).
// Part of anova_oven_local (https://github.com/phil2803/ha-anova-oven-local), MIT licence.
// Recipes live in .storage/anova_oven_local.recipes via anova_oven_local.save_recipe /
// list_recipes / delete_recipe. Run = script.<oven id>_run_stages(title, stages, rest_plan),
// from the package tools/make_package.py makes, -> <topic>/cmd/start_manual on the oven's server.
// The ovens come from the integration's YAML config (this.panel.config.ovens).
import {
  LitElement,
  html,
  css,
} from "./lit-core.min.js"; // Lit 3.3.3, bundled (BSD-3-Clause, see lit-core.LICENSE.txt)

// Set from the panel config: [{ id, name, topic, steam, view }].
let OVENS = [];

// Ovens with a "view" ("<dashboard url_path>/<view path>") also get a tab showing that
// dashboard view, read live over lovelace/config, so the dashboard stays the only source.
let VIEW_TABS = [{ id: "recipes", name: "Recipes" }];

function configure(cfg) {
  OVENS = ((cfg && cfg.ovens) || []).map((o) => ({
    id: o.id,
    name: o.name || o.id,
    topic: o.topic || o.id.replace("_", "/"),
    steam: o.steam !== false,
    view: o.view || "",
  }));
  VIEW_TABS = [{ id: "recipes", name: "Recipes" }].concat(
    OVENS.filter((o) => o.view.includes("/")).map((o) => ({
      id: o.id,
      name: o.name,
      dashboard: o.view.split("/")[0],
      view: o.view.split("/").slice(1).join("/"),
    }))
  );
}

const ELEMENTS = {
  rear: ["Rear", false, true, false],
  top: ["Top", true, false, false],
  bottom: ["Bottom", false, false, true],
  "top+rear": ["Top + rear", true, true, false],
  "top+bottom": ["Top + bottom", true, false, true],
  "rear+bottom": ["Rear + bottom", false, true, true],
};
// The server refuses a stage with no element or all three ("use one or two heating elements").

const TIME_RE = /^\s*(\d+\s*[dD]\s*)?\d{1,3}:[0-5]\d\s*$/;

function parseTime(text) {
  // "2:30" -> 150 min, "1d 4:00" -> 1680, "30:00" -> 1800. 0 if not valid.
  if (!TIME_RE.test(text || "")) return 0;
  const s = text.toLowerCase().replace(/\s/g, "");
  let days = 0;
  let hm = s;
  if (s.includes("d")) {
    days = parseInt(s.split("d")[0], 10) || 0;
    hm = s.split("d")[1];
  }
  const [h, m] = hm.split(":").map((x) => parseInt(x, 10) || 0);
  return days * 1440 + h * 60 + m;
}

function fmtTime(mins) {
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  return (d ? d + "d " : "") + h + ":" + String(m).padStart(2, "0");
}

function newStep() {
  return {
    title: "",
    preheat: false,
    wait_after_preheat: false,
    wait_before: false,
    prompt: "",
    mode: "dry",
    temp: 180,
    ends: "timer",
    duration: "0:30",
    probe: 60,
    cool: 60,
    steam: 0,
    elements: "rear",
    fan: 100,
    at_end: "hold",
  };
}

// Recipes saved by the old panel had {sous_vide, temperature, steam, heating_elements, fan}.
function upgradeStep(st) {
  if (st && st.mode) {
    const s = { ...newStep(), ...st };
    if (!ELEMENTS[s.elements]) s.elements = "top+rear";
    return s;
  }
  const s = newStep();
  if (!st) return s;
  s.mode = st.sous_vide ? "wet" : "dry";
  s.temp = Math.round(st.temperature || s.temp);
  s.steam = st.steam || 0;
  s.elements = ELEMENTS[st.heating_elements] ? st.heating_elements : "rear";
  s.ends = "none";
  return s;
}

function stepSummary(st) {
  if (st.mode === "rest") {
    if (st.ends === "timer") return "Rest (heating off), " + fmtTime(parseTime(st.duration));
    if (st.ends === "cool_oven") return "Rest until the oven cools to " + st.cool + " °C";
    if (st.ends === "cool_probe") return "Rest until the probe cools to " + st.cool + " °C";
    return "Rest (heating off) until I move on";
  }
  const what = st.mode === "wet" ? "Sous vide" : "Oven";
  let end = "until I move on";
  if (st.ends === "timer") end = fmtTime(parseTime(st.duration));
  if (st.ends === "probe") end = "probe " + st.probe + " °C";
  return (st.preheat ? "preheat, " : "") + what + " " + st.temp + " °C, " + end +
    (st.steam > 0 ? ", steam " + st.steam + " %" : "");
}

// Returns a list of problems (empty = OK). Mirrors the server's checks (local_store.rs normalize).
function validate(recipe) {
  const errs = [];
  if (!recipe.name || !recipe.name.trim()) errs.push("Give the recipe a name.");
  if (!recipe.stages.length) errs.push("Add at least one step.");
  recipe.stages.forEach((st, i) => {
    const n = "Step " + (i + 1) + ": ";
    if (st.mode === "rest") {
      if (st.ends === "timer" && parseTime(st.duration) <= 0) errs.push(n + "rest time must look like 0:40 or 1d 4:00.");
      if (st.ends === "cool_oven" && !(st.cool >= 1 && st.cool <= 250)) errs.push(n + "oven cool-down target must be 1–250 °C.");
      if (st.ends === "cool_probe" && !(st.cool >= 1 && st.cool <= 100)) errs.push(n + "probe cool-down target must be 1–100 °C.");
      return;
    }
    if (st.ends === "cool_oven" || st.ends === "cool_probe") errs.push(n + "cooling down is only for Rest steps.");
    const wet = st.mode === "wet";
    const [lo, hi] = wet ? [25, 100] : [25, 250];
    if (!(st.temp >= lo && st.temp <= hi))
      errs.push(n + (wet ? "sous vide" : "oven") + " temperature must be " + lo + "–" + hi + " °C.");
    if (!(st.steam >= 0 && st.steam <= 100)) errs.push(n + "steam must be 0–100 %.");
    if (!(st.fan >= 0 && st.fan <= 100)) errs.push(n + "fan must be 0–100 %.");
    if (st.ends === "timer" && parseTime(st.duration) <= 0)
      errs.push(n + 'cook time must look like 2:30 or 1d 4:00.');
    if (st.ends === "probe" && !(st.probe >= 1 && st.probe <= 100))
      errs.push(n + "probe target must be 1–100 °C.");
  });
  return errs;
}

// Editor steps -> the server's stage list (anova_oven_api::Stage).
// Returns { stages, plan }: plan = Rest steps that end on a cool-down, for HA to act on
// (automation anova_local_rest_cooldown) because the oven has no falling-temperature ending.
function buildStages(recipe) {
  const out = [];
  const plan = [];
  const last = recipe.stages.length - 1;
  recipe.stages.forEach((st, i) => {
    if (st.mode === "rest") {
      // 25 °C, fan off, bottom element only: nothing heats unless the oven is below 25 °C.
      const rest = {
        kind: "cook", temperature_c: 25, temperature_bulbs_mode: "dry", steam_pct: 0, fan_speed: 0,
        heating_element_top: false, heating_element_rear: false, heating_element_bottom: true,
        title: (st.title || "").trim() || stepSummary(st),
        user_action_required: i > 0 && !!st.wait_before, probe_added: false,
      };
      if (rest.user_action_required && st.prompt) rest.prompt = st.prompt;
      if (st.ends === "timer") {
        rest.timer_added = true;
        rest.duration_secs = parseTime(st.duration) * 60;
        if (i === last && st.at_end === "off") rest.turn_off_at_end = true;
      } else {
        rest.timer_added = false;
        if (st.ends === "cool_oven" || st.ends === "cool_probe")
          plan.push({ i: out.length, w: st.ends === "cool_oven" ? "oven" : "probe", t: Number(st.cool), l: i === last });
      }
      out.push(rest);
      return;
    }
    const [, top, rear, bottom] = ELEMENTS[st.elements] || ELEMENTS.rear;
    const base = {
      kind: "cook",
      temperature_c: Number(st.temp),
      temperature_bulbs_mode: st.mode === "wet" ? "wet" : "dry",
      steam_pct: Number(st.steam) || 0,
      fan_speed: Math.round(Number(st.fan)),
      heating_element_top: top,
      heating_element_rear: rear,
      heating_element_bottom: bottom,
      title: (st.title || "").trim() || stepSummary({ ...st, preheat: false }),
    };
    const waitFirst = i > 0 && st.wait_before;
    let cookWait = waitFirst;
    let cookPrompt = waitFirst ? st.prompt : "";
    if (st.preheat) {
      const pre = { ...base, kind: "preheat", timer_added: false, probe_added: false,
        user_action_required: waitFirst, title: "Preheat to " + st.temp + " °C" };
      if (waitFirst && st.prompt) pre.prompt = st.prompt;
      out.push(pre);
      cookWait = !!st.wait_after_preheat;
      cookPrompt = st.wait_after_preheat ? (st.prompt || "Put the food in") : "";
    }
    const cook = { ...base, user_action_required: cookWait };
    if (cookPrompt) cook.prompt = cookPrompt;
    if (st.ends === "timer") {
      cook.timer_added = true;
      cook.duration_secs = parseTime(st.duration) * 60;
      cook.probe_added = false;
    } else if (st.ends === "probe") {
      cook.probe_added = true;
      cook.probe_target_c = Number(st.probe);
      cook.timer_added = false;
    } else {
      cook.timer_added = false;
      cook.probe_added = false;
    }
    if (i === last && st.at_end === "off" && st.ends !== "none") cook.turn_off_at_end = true;
    out.push(cook);
  });
  return { stages: out, plan };
}

// ---------- "Save last cook as a recipe" (sensor.anova_<k>_oven_recording) ----------
const DRAFT_EL = {
  "Rear": "rear", "Top": "top", "Bottom": "bottom",
  "Top + rear": "top+rear", "Bottom + rear": "rear+bottom", "Top + bottom": "top+bottom",
};

function elementsKey(list) {
  const s = new Set(list || []);
  const t = s.has("top"), r = s.has("rear"), b = s.has("bottom");
  if (t && r && b) return "all";
  if (t && r) return "top+rear";
  if (t && b) return "top+bottom";
  if (r && b) return "rear+bottom";
  if (t) return "top";
  if (b) return "bottom";
  return "rear";
}

// Recorded segments -> editor steps. Durations are the real elapsed times; changes held for
// under a minute (tapping the temperature up a few degrees) are dropped; a preheat segment
// becomes "Preheat first" on the step after it. Steam and elements come from the oven tab's
// New-cook settings when the cook matches them, otherwise they're guessed from what was seen.
function recordingToSteps(rec) {
  const a = (rec && rec.attributes) || {};
  const segs = (a.segments || []).map((x) => ({ ...x, el: [...(x.el || [])], t0: Date.parse(x.start) }));
  if (!segs.length) return { steps: [], fromDraft: false };
  const end = a.ended_at ? Date.parse(a.ended_at) : Date.now();
  // A segment ends where the next starts, or, if the oven was stopped and restarted within
  // 30 min (next.gap = when it stopped), at the stop; the off time becomes "wait for me".
  segs.forEach((x, i) => {
    const n = segs[i + 1];
    const stop = n ? (n.gap ? Date.parse(n.gap) : n.t0) : end;
    x.mins = Math.round((stop - x.t0) / 60000);
  });
  const kept = segs.filter((x, i) => x.mins >= 1 || i === segs.length - 1);
  const merged = [];
  for (const x of kept) {
    const p = merged[merged.length - 1];
    if (p && !x.gap && p.mode === x.mode && p.temp === x.temp && p.kind === x.kind && p.probe === x.probe) {
      p.mins += x.mins;
      p.el = [...new Set([...p.el, ...x.el])];
      p.steam = p.steam || x.steam;
    } else merged.push(x);
  }
  const d = a.draft;
  const firstCook = merged.find((x) => x.kind === "cook");
  const fromDraft = !!(d && firstCook && firstCook.mode === d.mode && firstCook.temp === d.temp);
  const steps = [];
  let preheat = false;
  for (const x of merged) {
    if (x.kind === "preheat") { preheat = true; continue; }
    const st = newStep();
    if (x.gap && steps.length) st.wait_before = true;
    if (x.kind === "rest") {
      st.mode = "rest";
      st.ends = "timer";
      st.duration = fmtTime(Math.max(1, x.mins));
      preheat = false;
      steps.push(st);
      continue;
    }
    st.mode = x.mode;
    st.temp = x.temp;
    st.preheat = preheat;
    preheat = false;
    if (x.probe !== null && x.probe !== undefined) { st.ends = "probe"; st.probe = x.probe; }
    else { st.ends = "timer"; st.duration = fmtTime(Math.max(1, x.mins)); }
    if (fromDraft) {
      st.steam = d.steam || 0;
      st.elements = DRAFT_EL[d.elements] || "rear";
    } else {
      st.steam = x.steam ? (x.mode === "wet" ? 100 : 30) : 0;
      st.elements = elementsKey(x.el);
    }
    steps.push(st);
  }
  if (preheat) {
    const x = merged[merged.length - 1];
    const st = newStep();
    st.mode = x.mode; st.temp = x.temp; st.preheat = true; st.ends = "none";
    steps.push(st);
  }
  if (fromDraft && d.preheat === "Preheat, then wait for me" && steps[0]) steps[0].wait_after_preheat = true;
  return { steps, fromDraft };
}

class AnovaPanel extends LitElement {
  static get properties() {
    return {
      hass: { type: Object },
      narrow: { type: Boolean },
      route: { type: Object },
      panel: { type: Object },
      recipes: { type: Array },
      editing: { type: Object },
      message: { type: Object },
      confirm: { type: String },
      loaded: { type: Boolean },
      tab: { type: String },
      viewError: { type: String },
    };
  }

  constructor() {
    super();
    let saved = "";
    try { saved = localStorage.getItem("anova-oven-panel-tab") || ""; } catch (e) { /* private window */ }
    this._savedTab = saved;
    this.tab = "recipes";
    this.viewError = "";
    this._viewCards = {}; // tab id -> top-level card elements, built once
    this.recipes = [];
    this.editing = null;
    this.message = null;
    this.confirm = "";
    this.loaded = false;
  }

  // The oven list arrives with the panel config, after the constructor.
  update(changed) {
    if (changed.has("panel")) {
      configure(this.panel && this.panel.config);
      if (this._savedTab && VIEW_TABS.some((t) => t.id === this._savedTab)) this.tab = this._savedTab;
      this._savedTab = "";
    }
    super.update(changed);
  }

  // 1 s tick so the oven cards' countdowns run between HA state updates.
  connectedCallback() {
    super.connectedCallback();
    this._tick = setInterval(() => {
      if (this.tab === "recipes" && OVENS.some((o) => this._endsAt(o))) this.requestUpdate();
    }, 1000);
  }

  disconnectedCallback() {
    clearInterval(this._tick);
    super.disconnectedCallback();
  }

  _endsAt(o) {
    const s = this.hass && this.hass.states["sensor." + o.id + "_stage_ends_at"];
    const t = s ? Date.parse(s.state) : NaN;
    return isNaN(t) ? null : t;
  }

  _num(entity, attr) {
    const s = this.hass && this.hass.states[entity];
    if (!s) return null;
    const v = parseFloat(attr ? s.attributes[attr] : s.state);
    return isNaN(v) ? null : v;
  }

  _countdown(ms) {
    let sec = Math.max(0, Math.round(ms / 1000));
    const d = Math.floor(sec / 86400); sec -= d * 86400;
    const h = Math.floor(sec / 3600); sec -= h * 3600;
    const m = Math.floor(sec / 60); sec -= m * 60;
    const p = (n) => String(n).padStart(2, "0");
    return (d ? d + "d " : "") + h + ":" + p(m) + ":" + p(sec);
  }

  // Oven (wet bulb in sous vide mode, like the dial) -> setpoint, probe, and the step countdown.
  _renderLive(o) {
    const now = this._num("climate." + o.id, "current_temperature");
    const sp = this._num("sensor." + o.id + "_setpoint");
    const probe = this._num("sensor." + o.id + "_probe_temperature");
    const doing = this.hass.states["sensor." + o.id + "_doing"];
    const probeTarget = doing ? parseFloat(doing.attributes.probe_target) : NaN;
    const ends = this._endsAt(o);
    const total = this._num("sensor." + o.id + "_timer_total");
    const f = (v) => (Math.round(v * 10) / 10).toFixed(1);
    return html`<div class="live">
      <span class="big">${now !== null ? f(now) + " °C" : "–"}</span>
      ${sp !== null ? html`<span class="muted"> → ${Math.round(sp)} °C</span>` : ""}
      ${probe !== null && !isNaN(probeTarget) ? html`<span class="muted"> · probe </span><span class="big">${f(probe)} °C</span><span class="muted"> → ${Math.round(probeTarget)} °C</span>` : ""}
    </div>
    ${ends ? html`<div class="live"><span class="big">⏱ ${this._countdown(ends - Date.now())}</span>
        <span class="muted"> left · ends ${new Date(ends).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></div>`
      : total ? html`<div class="live muted">⏱ ${this._countdown(total * 1000)} timer, starts when the oven is up to temperature</div>` : ""}`;
  }

  firstUpdated() {
    this._load();
  }

  async _load() {
    if (!this.hass) return;
    try {
      const res = await this.hass.callWS({
        type: "execute_script",
        sequence: [
          { action: "anova_oven_local.list_recipes", response_variable: "r" },
          { stop: "done", response_variable: "r" },
        ],
      });
      const list = (res && res.response && res.response.recipes) || [];
      this.recipes = list
        .map((r) => ({ name: r.name, stages: (r.stages || []).map(upgradeStep) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      this.loaded = true;
    } catch (e) {
      this._say("error", "Couldn't read the saved recipes: " + (e.message || e));
    }
  }

  _say(kind, text) {
    this.message = { kind, text };
    clearTimeout(this._msgTimer);
    this._msgTimer = setTimeout(() => { this.message = null; }, kind === "error" ? 15000 : 6000);
  }

  // ---------- editor ----------
  _new() {
    this.editing = { name: "", oldName: "", stages: [newStep()] };
  }

  _edit(r) {
    this.editing = { name: r.name, oldName: r.name, stages: r.stages.map((s) => ({ ...s })) };
  }

  _set(i, field, value) {
    const stages = this.editing.stages.map((s) => ({ ...s }));
    const numeric = ["temp", "steam", "fan", "probe"];
    const bool = ["preheat", "wait_after_preheat", "wait_before"];
    if (field === "cool") value = value === "" ? "" : Math.round(Number(value));
    if (numeric.includes(field)) value = value === "" ? "" : Math.round(Number(value));
    if (bool.includes(field)) value = !!value;
    stages[i][field] = value;
    if (field === "mode" && value === "wet" && stages[i].temp > 100) stages[i].temp = 60;
    if (field === "mode" && value === "rest" && stages[i].ends === "probe") stages[i].ends = "timer";
    if (field === "mode" && value !== "rest" && stages[i].ends.startsWith("cool")) stages[i].ends = "timer";
    if (field === "mode" && value === "rest") stages[i].preheat = false;
    this.editing = { ...this.editing, stages };
  }

  _addStep() {
    const prev = this.editing.stages[this.editing.stages.length - 1];
    const st = prev ? { ...prev, title: "", preheat: false, wait_after_preheat: false, wait_before: false, prompt: "" } : newStep();
    this.editing = { ...this.editing, stages: [...this.editing.stages, st] };
  }

  _removeStep(i) {
    const stages = this.editing.stages.filter((_, j) => j !== i);
    this.editing = { ...this.editing, stages };
  }

  _moveStep(i, d) {
    const stages = [...this.editing.stages];
    const j = i + d;
    if (j < 0 || j >= stages.length) return;
    [stages[i], stages[j]] = [stages[j], stages[i]];
    this.editing = { ...this.editing, stages };
  }

  async _save() {
    const r = this.editing;
    const errs = validate(r);
    if (errs.length) {
      this._say("error", errs.join(" "));
      return;
    }
    const name = r.name.trim();
    if (name !== r.oldName && this.recipes.some((x) => x.name === name)) {
      this._say("error", 'There is already a recipe called "' + name + '".');
      return;
    }
    try {
      await this.hass.callService("anova_oven_local", "save_recipe", {
        name,
        old_name: r.oldName || undefined,
        stages: r.stages,
      });
      this.editing = null;
      await this._load();
      this._say("ok", 'Saved "' + name + '".');
    } catch (e) {
      this._say("error", "Save failed: " + (e.message || e));
    }
  }

  async _delete(r) {
    if (this.confirm !== "del:" + r.name) {
      this.confirm = "del:" + r.name;
      return;
    }
    this.confirm = "";
    try {
      await this.hass.callService("anova_oven_local", "delete_recipe", { name: r.name });
      await this._load();
      this._say("ok", 'Deleted "' + r.name + '".');
    } catch (e) {
      this._say("error", "Delete failed: " + (e.message || e));
    }
  }

  // ---------- running ----------
  _cooking(o) {
    const s = this.hass && this.hass.states["binary_sensor." + o.id + "_cooking"];
    return s && s.state === "on";
  }

  _connected(o) {
    const s = this.hass && this.hass.states["binary_sensor." + o.id + "_connected"];
    return s && s.state === "on";
  }

  async _run(r, o) {
    const errs = validate(r);
    if (errs.length) {
      this._say("error", errs.join(" "));
      return;
    }
    if (!o.steam && r.stages.some((s) => s.mode === "wet")) {
      this._say("error", "The " + o.name.toLowerCase() + " oven can't do sous vide (steam is off for it).");
      return;
    }
    const key = "run:" + o.id + ":" + r.name;
    if (this._cooking(o) && this.confirm !== key) {
      this.confirm = key;
      return;
    }
    this.confirm = "";
    try {
      const built = buildStages(r);
      await this.hass.callService("script", o.id + "_run_stages", {
        title: r.name,
        stages: built.stages,
        rest_plan: built.plan,
      });
      this._say("ok", 'Started "' + r.name + '" on the ' + o.name.toLowerCase() + " oven.");
    } catch (e) {
      this._say("error", "Couldn't start: " + (e.message || e));
    }
  }

  _fromRecording(o) {
    const rec = this.hass.states["sensor." + o.id + "_recording"];
    const { steps, fromDraft } = recordingToSteps(rec);
    if (!steps.length) {
      this._say("error", "Nothing was recorded for that cook.");
      return;
    }
    this.editing = { name: "", oldName: "", stages: steps };
    this._say("ok", "Recorded " + steps.length + " step" + (steps.length > 1 ? "s" : "") + " from the " +
      o.name.toLowerCase() + " oven. Check them, give the recipe a name and press Save." +
      (fromDraft ? "" : " Steam and elements are guesses (the cook was set up on the oven), so check those."));
    window.scrollTo(0, 0);
  }

  _moreSteps(o) {
    const d = this.hass.states["sensor." + o.id + "_doing"];
    if (!d) return false;
    const i = d.attributes.stage_index, n = d.attributes.stage_count;
    return typeof i === "number" && typeof n === "number" && i + 1 < n;
  }

  // The server's next_stage works on any running stage; HA's Next step button is only
  // available while a stage waits for you, so this goes straight to the command topic.
  async _skip(o) {
    try {
      await this.hass.callService("mqtt", "publish", {
        topic: o.topic + "/cmd/next_stage",
        payload: "PRESS",
      });
    } catch (e) {
      this._say("error", "Failed: " + (e.message || e));
    }
  }

  async _press(entity) {
    try {
      await this.hass.callService("button", "press", { entity_id: entity });
    } catch (e) {
      this._say("error", "Failed: " + (e.message || e));
    }
  }

  // ---------- oven view tabs ----------
  _setTab(id) {
    this.tab = id;
    this.viewError = "";
    try { localStorage.setItem("anova-oven-panel-tab", id); } catch (e) { /* ignore */ }
  }

  updated() {
    const t = VIEW_TABS.find((x) => x.id === this.tab);
    if (!t || !t.view) return;
    const box = this.shadowRoot && this.shadowRoot.getElementById("view");
    if (!box) return;
    const cards = this._viewCards[t.id];
    if (cards) {
      if (box.firstChild !== cards[0]) { box.innerHTML = ""; cards.forEach((c) => box.appendChild(c)); }
      cards.forEach((c) => { c.hass = this.hass; });
    } else if (!this._building) {
      this._buildView(t);
    }
  }

  // Each grid section becomes a vertical-stack; runs of tiles (4 of 12 columns in the
  // sections view) become a 3-column grid so they keep their side-by-side layout.
  _sectionCard(section) {
    const out = [];
    let tiles = [];
    const flush = () => {
      if (tiles.length) out.push({ type: "grid", columns: 3, square: false, cards: tiles });
      tiles = [];
    };
    for (const c of section.cards || []) {
      if (c.type === "tile") { tiles.push(c); continue; }
      flush();
      out.push(c);
    }
    flush();
    return { type: "vertical-stack", cards: out };
  }

  async _buildView(t) {
    this._building = true;
    try {
      const helpers = await window.loadCardHelpers();
      // Custom cards (auto-entities) are only loaded by a Lovelace dashboard, so load the
      // module resources here in case this panel is the first page opened.
      try {
        const res = await this.hass.callWS({ type: "lovelace/resources" });
        await Promise.all(res.filter((r) => r.type === "module").map((r) =>
          import(new URL(r.url, location.origin).href).catch(() => null)));
      } catch (e) { /* resources are optional */ }
      const cfg = await this.hass.callWS({ type: "lovelace/config", url_path: t.dashboard });
      const view = (cfg.views || []).find((v) => v.path === t.view);
      if (!view) throw new Error('view "' + t.view + '" not found on dashboard "' + t.dashboard + '"');
      const sections = view.sections || [{ cards: view.cards || [] }];
      this._viewCards[t.id] = sections.map((s) => {
        const el = helpers.createCardElement(this._sectionCard(s));
        el.hass = this.hass;
        const wrap = document.createElement("div");
        wrap.className = "vsection";
        wrap.appendChild(el);
        Object.defineProperty(wrap, "hass", { set: (h) => { el.hass = h; } });
        return wrap;
      });
    } catch (e) {
      this.viewError = "Couldn't load the oven view: " + (e.message || e);
    }
    this._building = false;
    this.requestUpdate();
  }

  // ---------- render ----------
  render() {
    const t = VIEW_TABS.find((x) => x.id === this.tab) || VIEW_TABS[0];
    return html`
      <div class="toolbar">
        <ha-menu-button .hass=${this.hass} .narrow=${this.narrow}></ha-menu-button>
        <div class="title">Anova</div>
      </div>
      <div class="tabs">
        ${VIEW_TABS.map((x) => html`<button class="tab ${x.id === t.id ? "sel" : ""}" @click=${() => this._setTab(x.id)}>${x.name}</button>`)}
      </div>
      ${t.view ? html`
        <div class="content wide">
          ${this.viewError ? html`<div class="msg error">${this.viewError}</div>` : ""}
          ${!this._viewCards[t.id] && !this.viewError ? html`<div class="muted">Loading…</div>` : ""}
          <div id="view" class="vgrid"></div>
        </div>` : html`
        <div class="content">
          ${this._renderOvens()}
          ${this.message ? html`<div class="msg ${this.message.kind}">${this.message.text}</div>` : ""}
          ${this.editing ? this._renderEditor() : this._renderList()}
        </div>`}
    `;
  }

  _renderOvens() {
    if (!this.hass) return "";
    return html`<div class="ovens">
      ${OVENS.map((o) => {
        const doing = this.hass.states["sensor." + o.id + "_doing"];
        const stage = this.hass.states["sensor." + o.id + "_stage"];
        const ready = this.hass.states["binary_sensor." + o.id + "_next_stage_ready"];
        const cooking = this._cooking(o);
        return html`<div class="oven ${cooking ? "on" : ""}">
          <div class="oname">${o.name} oven ${this._connected(o) ? "" : html`<span class="off">· not connected</span>`}</div>
          <div class="odoing">${doing ? doing.state : "unknown"}
            ${cooking && stage ? html`<span class="muted">· ${stage.state}</span>` : ""}</div>
          ${cooking ? this._renderLive(o) : ""}
          ${cooking ? html`<div class="row">
            ${ready && ready.state === "on" ? html`<button class="primary" @click=${() => this._press("button." + o.id + "_next_stage")}>Next step</button>` : ""}
            ${(!ready || ready.state !== "on") && this._moreSteps(o) ? html`<button @click=${() => this._skip(o)}>Skip to next step</button>` : ""}
            <button class="danger" @click=${() => this._press("button." + o.id + "_stop")}>Stop</button>
          </div>` : ""}
        </div>`;
      })}
    </div>`;
  }

  _renderList() {
    return html`
      ${this._renderRecordings()}
      <div class="head">
        <h2>Saved recipes</h2>
        <button class="primary" @click=${this._new}>+ New recipe</button>
      </div>
      ${!this.loaded ? html`<div class="muted">Loading…</div>` : ""}
      ${this.loaded && !this.recipes.length ? html`<div class="muted">No recipes yet. Press New recipe to make one.</div>` : ""}
      ${this.recipes.map((r) => html`
        <div class="card">
          <div class="rname">${r.name}</div>
          <ol class="steps">${r.stages.map((s) => html`<li>${(s.title || "").trim() ? html`<b>${s.title}</b>: ` : ""}${stepSummary(s)}</li>`)}</ol>
          ${(() => { const l = r.stages[r.stages.length - 1]; return l && l.ends !== "none" ? html`<div class="muted">At the end: ${l.at_end === "off" ? "turn the oven off" : "keep holding"}</div>` : ""; })()}
          <div class="row">
            ${OVENS.map((o) => {
              const key = "run:" + o.id + ":" + r.name;
              const blocked = !o.steam && r.stages.some((s) => s.mode === "wet");
              return html`<button class="${this.confirm === key ? "danger" : "primary"}" ?disabled=${blocked}
                title=${blocked ? "Sous vide needs an oven with steam" : ""}
                @click=${() => this._run(r, o)}>${this.confirm === key ? "Replace the " + o.name.toLowerCase() + " cook?" : "Run on " + o.name}</button>`;
            })}
            <span class="spacer"></span>
            <button @click=${() => this._edit(r)}>Edit</button>
            <button class="${this.confirm === "del:" + r.name ? "danger" : ""}" @click=${() => this._delete(r)}>${this.confirm === "del:" + r.name ? "Really delete?" : "Delete"}</button>
          </div>
        </div>`)}
    `;
  }

  _renderRecordings() {
    if (!this.hass) return "";
    const cards = OVENS.map((o) => {
      const rec = this.hass.states["sensor." + o.id + "_recording"];
      if (!rec || rec.state === "idle") return "";
      const { steps } = recordingToSteps(rec);
      if (!steps.length) return "";
      const done = rec.state === "done";
      const when = done && rec.attributes.ended_at ? new Date(rec.attributes.ended_at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";
      return html`<div class="card rec">
        <div class="rname">${done ? "Last cook" : "Recording"} · ${o.name} oven ${when ? html`<span class="muted">(ended ${when})</span>` : html`<span class="muted">(so far)</span>`}</div>
        <ol class="steps">${steps.map((st) => html`<li>${stepSummary(st)}</li>`)}</ol>
        ${done ? html`<div class="row"><button class="primary" @click=${() => this._fromRecording(o)}>Save as a recipe…</button>
          <span class="muted small">Kept until the next cook on this oven.</span></div>` : ""}
      </div>`;
    });
    return html`${cards}`;
  }

  _renderRest(st, i, last) {
    return html`
      <label class="field">Rest ends
        <select @change=${(e) => this._set(i, "ends", e.target.value)}>
          <option value="timer" ?selected=${st.ends === "timer"}>After a time</option>
          <option value="cool_oven" ?selected=${st.ends === "cool_oven"}>When the oven cools to</option>
          <option value="cool_probe" ?selected=${st.ends === "cool_probe"}>When the probe cools to</option>
          <option value="none" ?selected=${st.ends === "none"}>When I move it on</option>
        </select>
      </label>
      ${st.ends === "timer" ? html`<label class="field">Time (h:mm, or 1d 4:00)
        <input type="text" .value=${st.duration} @input=${(e) => this._set(i, "duration", e.target.value)}
          class=${parseTime(st.duration) > 0 ? "" : "bad"}>
      </label>` : ""}
      ${st.ends === "cool_oven" || st.ends === "cool_probe" ? html`<label class="field">${st.ends === "cool_oven" ? "Oven" : "Probe"} down to °C
        <input type="number" min="1" max=${st.ends === "cool_oven" ? 250 : 100} step="1" .value=${String(st.cool)} @input=${(e) => this._set(i, "cool", e.target.value)}>
      </label>` : ""}
      ${st.ends === "none" ? html`<span class="muted small">It rests until you press Skip to next step on this page.</span>` : ""}
      <span class="muted small wide">Heating and fan off (the oven is set to 25 °C, so it only warms if the kitchen is colder than that).${st.ends.startsWith("cool") ? " Home Assistant watches the temperature and moves on when it gets there" + (i === last ? ", then turns the oven off." : ".") : ""}</span>
      ${i === last && st.ends === "timer" ? html`<label class="field">At the end
        <select @change=${(e) => this._set(i, "at_end", e.target.value)}>
          <option value="hold" ?selected=${st.at_end !== "off"}>Keep resting</option>
          <option value="off" ?selected=${st.at_end === "off"}>Turn the oven off</option>
        </select>
      </label>` : ""}`;
  }

  _renderEditor() {
    const r = this.editing;
    const last = r.stages.length - 1;
    return html`
      <div class="head">
        <h2>${r.oldName ? "Edit recipe" : "New recipe"}</h2>
      </div>
      <div class="card">
        <label class="field wide">Recipe name
          <input type="text" .value=${r.name} placeholder="e.g. Roast chicken"
            @input=${(e) => { this.editing = { ...this.editing, name: e.target.value }; }}>
        </label>
      </div>
      ${r.stages.map((st, i) => html`
        <div class="card step">
          <div class="stephead">
            <b>Step ${i + 1}</b>
            <span class="spacer"></span>
            <button class="small" ?disabled=${i === 0} @click=${() => this._moveStep(i, -1)} title="Move up">▲</button>
            <button class="small" ?disabled=${i === last} @click=${() => this._moveStep(i, 1)} title="Move down">▼</button>
            <button class="small" ?disabled=${r.stages.length === 1} @click=${() => this._removeStep(i)}>Remove</button>
          </div>
          <div class="grid">
            <label class="field wide">Name (optional)
              <input type="text" .value=${st.title} placeholder=${stepSummary(st)} @input=${(e) => this._set(i, "title", e.target.value)}>
            </label>
            ${i > 0 ? html`
              <label class="check wide"><input type="checkbox" .checked=${st.wait_before} @change=${(e) => this._set(i, "wait_before", e.target.checked)}>
                Wait for me before this step</label>` : ""}
            <label class="field">Mode
              <select @change=${(e) => this._set(i, "mode", e.target.value)}>
                <option value="dry" ?selected=${st.mode === "dry"}>Oven (dry bulb)</option>
                <option value="wet" ?selected=${st.mode === "wet"}>Sous vide (wet bulb)</option>
                <option value="rest" ?selected=${st.mode === "rest"}>Rest (heating off)</option>
              </select>
            </label>
            ${st.mode === "rest" ? this._renderRest(st, i, last) : html`
            <label class="field">Temperature °C
              <input type="number" min="25" max=${st.mode === "wet" ? 100 : 250} step="1" .value=${String(st.temp)} @input=${(e) => this._set(i, "temp", e.target.value)}>
            </label>
            <label class="check"><input type="checkbox" .checked=${st.preheat} @change=${(e) => this._set(i, "preheat", e.target.checked)}>
              Preheat first</label>
            ${st.preheat ? html`<label class="check"><input type="checkbox" .checked=${st.wait_after_preheat} @change=${(e) => this._set(i, "wait_after_preheat", e.target.checked)}>
              …then wait for me</label>` : html`<span></span>`}
            ${(i > 0 && st.wait_before) || (st.preheat && st.wait_after_preheat) ? html`
              <label class="field wide">Message while it waits
                <input type="text" .value=${st.prompt} placeholder="e.g. Put the potatoes in" @input=${(e) => this._set(i, "prompt", e.target.value)}>
              </label>` : ""}
            <label class="field">Ends
              <select @change=${(e) => this._set(i, "ends", e.target.value)}>
                <option value="timer" ?selected=${st.ends === "timer"}>After a time</option>
                <option value="probe" ?selected=${st.ends === "probe"}>When the probe reaches</option>
                <option value="none" ?selected=${st.ends === "none"}>When I move it on</option>
              </select>
            </label>
            ${st.ends === "timer" ? html`<label class="field">Time (h:mm, or 1d 4:00)
              <input type="text" .value=${st.duration} @input=${(e) => this._set(i, "duration", e.target.value)}
                class=${parseTime(st.duration) > 0 ? "" : "bad"}>
            </label>` : ""}
            ${st.ends === "probe" ? html`<label class="field">Probe target °C
              <input type="number" min="1" max="100" step="1" .value=${String(st.probe)} @input=${(e) => this._set(i, "probe", e.target.value)}>
            </label>` : ""}
            ${st.ends === "none" ? html`<span class="muted small">It holds until you press Skip to next step on this page.</span>` : ""}
            <label class="field">Steam %
              <input type="number" min="0" max="100" step="1" .value=${String(st.steam)} @input=${(e) => this._set(i, "steam", e.target.value)}>
            </label>
            <label class="field">Heating elements
              <select @change=${(e) => this._set(i, "elements", e.target.value)}>
                ${Object.entries(ELEMENTS).map(([k, v]) => html`<option value=${k} ?selected=${st.elements === k}>${v[0]}</option>`)}
              </select>
            </label>
            <label class="field">Fan %
              <input type="number" min="0" max="100" step="1" .value=${String(st.fan)} @input=${(e) => this._set(i, "fan", e.target.value)}>
            </label>
            ${i === last && st.ends !== "none" ? html`<label class="field">At the end
              <select @change=${(e) => this._set(i, "at_end", e.target.value)}>
                <option value="hold" ?selected=${st.at_end !== "off"}>Keep holding</option>
                <option value="off" ?selected=${st.at_end === "off"}>Turn the oven off</option>
              </select>
            </label>` : ""}`}
          </div>
        </div>`)}
      <div class="row">
        <button @click=${this._addStep}>+ Add step</button>
        <span class="spacer"></span>
        <button @click=${() => { this.editing = null; }}>Cancel</button>
        <button class="primary" @click=${this._save}>Save</button>
      </div>
      ${OVENS.some((o) => !o.steam) ? html`<div class="muted small">Steam and sous vide need an oven with steam: on ${OVENS.filter((o) => !o.steam).map((o) => o.name.toLowerCase()).join(", ")} steam is switched off and sous vide recipes can't run.</div>` : ""}
    `;
  }

  static get styles() {
    return css`
      :host {
        display: block;
        min-height: 100vh;
        background: var(--primary-background-color);
        color: var(--primary-text-color);
        font-family: var(--paper-font-body1_-_font-family, Roboto, sans-serif);
      }
      .toolbar {
        display: flex;
        align-items: center;
        height: 56px;
        padding: 0 8px;
        background: var(--app-header-background-color, var(--primary-color));
        color: var(--app-header-text-color, white);
      }
      .title { font-size: 20px; margin-left: 8px; }
      .content { max-width: 900px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
      .content.wide { max-width: 1400px; }
      .tabs {
        display: flex;
        gap: 4px;
        padding: 0 8px;
        background: var(--app-header-background-color, var(--primary-color));
        overflow-x: auto;
      }
      .tab {
        background: none;
        border: none;
        border-bottom: 3px solid transparent;
        border-radius: 0;
        color: var(--app-header-text-color, white);
        opacity: 0.75;
        padding: 10px 14px;
        font-size: 15px;
        cursor: pointer;
        white-space: nowrap;
      }
      .tab.sel { opacity: 1; border-bottom-color: var(--app-header-text-color, white); }
      .vgrid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 16px; align-items: start; }
      @media (max-width: 870px) { .vgrid { grid-template-columns: minmax(0, 1fr); } }
      .ovens { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; margin-bottom: 16px; }
      .oven {
        background: var(--card-background-color);
        border-radius: 12px;
        padding: 12px 14px;
        border: 1px solid var(--divider-color);
      }
      .oven.on { border-color: var(--primary-color); }
      .oname { font-weight: 600; }
      .odoing { margin: 4px 0; }
      .live { margin: 4px 0; }
      .live .big { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
      .off { color: var(--error-color); font-weight: normal; }
      .head { display: flex; align-items: center; gap: 12px; margin: 8px 0; }
      .head h2 { margin: 0; font-size: 18px; flex: 1; }
      .card {
        background: var(--card-background-color);
        border-radius: 12px;
        padding: 14px;
        margin-bottom: 12px;
        border: 1px solid var(--divider-color);
      }
      .rname { font-weight: 600; font-size: 16px; }
      .card.rec { border-style: dashed; }
      .steps { margin: 6px 0; padding-left: 20px; }
      .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
      .spacer { flex: 1; }
      .stephead { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
      .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; align-items: end; }
      .wide { grid-column: 1 / -1; }
      @media (max-width: 560px) { .grid { grid-template-columns: 1fr; } }
      .field { display: flex; flex-direction: column; font-size: 13px; color: var(--secondary-text-color); gap: 4px; }
      .check { display: flex; align-items: center; gap: 8px; font-size: 14px; }
      input[type="text"], input[type="number"], select {
        font: inherit;
        font-size: 15px;
        padding: 8px;
        border-radius: 8px;
        border: 1px solid var(--divider-color);
        background: var(--secondary-background-color, var(--card-background-color));
        color: var(--primary-text-color);
        min-width: 0;
      }
      input.bad { border-color: var(--error-color); }
      button {
        font: inherit;
        font-size: 14px;
        padding: 8px 14px;
        border-radius: 8px;
        border: 1px solid var(--divider-color);
        background: var(--card-background-color);
        color: var(--primary-text-color);
        cursor: pointer;
      }
      button.small { padding: 4px 10px; font-size: 13px; }
      button.primary { background: var(--primary-color); color: var(--text-primary-color, white); border-color: var(--primary-color); }
      button.danger { background: var(--error-color); color: white; border-color: var(--error-color); }
      button:disabled { opacity: 0.45; cursor: default; }
      .muted { color: var(--secondary-text-color); }
      .small { font-size: 13px; }
      .msg { padding: 10px 14px; border-radius: 8px; margin-bottom: 12px; }
      .msg.ok { background: rgba(67, 160, 71, 0.15); }
      .msg.error { background: rgba(219, 68, 55, 0.15); color: var(--error-color); }
    `;
  }
}

customElements.define("anova-oven-panel", AnovaPanel);
