// lueftung-karte v1.0.0
// Einzeln installierbares Modul (Home Assistant Marketplace / HACS, Kategorie Dashboard).
window.customCards = window.customCards || [];
// Eigener Block: Namen bleiben lokal, auch wenn mehrere Karten zusammen geladen werden.
{
// ---------------------------------------------------------------------------
// Lüftung-Karte: Komfortlüftung mit Wärmetauscher (z. B. ComfoAir über ESPHome).
// Schema mit Außen-, Zu-, Ab- und Fortluft, Ventilatoren und Bypass, Wärmerückgewinnung,
// Lüftungsstufen, Sonderbetrieb (Stoßlüften / Party / Abwesend mit Restzeit) und Filter.
//
//   type: custom:lueftung-karte
//   titel: Lüftung
//   klima: climate.comfoair                  # Pflicht: fan_mode = Lüftungsstufe
//   aussen / zuluft / abluft / fortluft: sensor.x   # Temperaturen (optional)
//   zuluft_ventilator / abluft_ventilator: sensor.x # Ventilator in % (optional)
//   zuluft_drehzahl / abluft_drehzahl: sensor.x     # U/min (optional)
//   bypass: sensor.x                         # Bypass-Klappe in % (optional)
//   sommer / frostschutz / vorheizung: binary_sensor.x   # optional
//   stufen: [quiet, low, medium, high]       # angezeigte Stufen (fan_mode-Werte)
//   filter_stunden: sensor.x                 # Filter-Betriebsstunden
//   filter_wochen: sensor.x                  # Filter-Wechselintervall in Wochen (oder filter_intervall: 2688 h)
//   filter_status: sensor.x                  # "Ok" / "Full"
//   filter_reset: button.x                   # Filter zurücksetzen (mit Rückfrage)
//   # Sonderbetrieb (optional, alle zusammen):
//   modus: input_select.x                    # Aus / Stoßlüften / Party / Abwesend
//   timer: timer.x
//   start_skript: script.x                   # Feld "modus"
//   ende_skript: script.x
//   stoss_dauer / party_dauer / abwesend_dauer: input_number.x   # min / h / Tage

const TYPE_LK = "lueftung-karte";

const STUFEN = {
  auto: { kurz: "Auto", name: "Automatik" },
  quiet: { kurz: "A", name: "Abwesend" },
  off: { kurz: "A", name: "Abwesend" },
  low: { kurz: "1", name: "Niedrig" },
  medium: { kurz: "2", name: "Mittel" },
  high: { kurz: "3", name: "Hoch" },
};

const SONDER = [
  { modus: "Stoßlüften", icon: "mdi:weather-windy", key: "stoss_dauer", einheit: "min", farbe: "#03a9f4" },
  { modus: "Party", icon: "mdi:party-popper", key: "party_dauer", einheit: "h", farbe: "#ab47bc" },
  { modus: "Abwesend", icon: "mdi:home-export-outline", key: "abwesend_dauer", einheit: "Tage", farbe: "#78909c" },
];

class LueftungKarte extends HTMLElement {
  setConfig(config) {
    if (!config?.klima) throw new Error("klima (climate-Entität der Lüftung) wird benötigt");
    this._config = { titel: "Lüftung", stufen: ["quiet", "low", "medium", "high"], ...config };
    this._bestaetigen = false;
    this._sig = "";
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  connectedCallback() {
    this._takt = setInterval(() => this._restzeit(), 1000);
  }
  disconnectedCallback() { clearInterval(this._takt); clearTimeout(this._bestTimer); }

  // ---------- Hilfen ----------
  _s(id) { return id ? this._hass?.states[id] : undefined; }
  _zahl(id) {
    const s = this._s(id);
    const v = s ? Number(s.state) : NaN;
    return isNaN(v) ? null : v;
  }
  _an(id) { return this._s(id)?.state === "on"; }
  _fmt(v, stellen = 1) { return v == null ? "–" : v.toLocaleString("de-DE", { maximumFractionDigits: stellen, minimumFractionDigits: 0 }); }
  _temp(v) { return v == null ? "–" : `${this._fmt(v, 1)} °C`; }
  _farbe(t) {
    if (t == null) return "var(--disabled-text-color, #999)";
    const x = Math.min(1, Math.max(0, (t + 10) / 35)); // -10 °C blau … 25 °C rot
    return `hsl(${Math.round(215 - 215 * x)}, 75%, 50%)`;
  }
  _info(id) {
    if (!id) return;
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: id }, bubbles: true, composed: true }));
  }
  _dienst(domain, service, data) { return this._hass.callService(domain, service, data); }
  _skript(id, data) {
    if (!id) return Promise.resolve();
    return this._dienst("script", id.replace(/^script\./, ""), data || {});
  }
  _sonderAktiv() {
    const m = this._s(this._config.modus)?.state;
    return m && m !== "Aus" && m !== "unknown" && m !== "unavailable" ? m : null;
  }

  // ---------- Aktionen ----------
  async _setzeStufe(stufe) {
    const c = this._config;
    if (this._sonderAktiv()) await this._skript(c.ende_skript);
    await this._dienst("climate", "set_fan_mode", { entity_id: c.klima, fan_mode: stufe });
  }
  _starteSonder(modus) {
    const c = this._config;
    if (this._sonderAktiv() === modus) return this._skript(c.ende_skript);
    return this._skript(c.start_skript, { modus });
  }
  _dauerAendern(id, schritt) {
    const s = this._s(id);
    if (!s) return;
    const a = s.attributes;
    const neu = Math.min(Number(a.max ?? 9999), Math.max(Number(a.min ?? 1), Number(s.state) + schritt * Number(a.step || 1)));
    this._dienst(id.split(".")[0], "set_value", { entity_id: id, value: neu });
  }
  _filterReset() {
    const c = this._config;
    if (!this._bestaetigen) {
      this._bestaetigen = true;
      this._sig = "";
      this._update();
      clearTimeout(this._bestTimer);
      this._bestTimer = setTimeout(() => { this._bestaetigen = false; this._sig = ""; this._update(); }, 5000);
      return;
    }
    clearTimeout(this._bestTimer);
    this._bestaetigen = false;
    this._sig = "";
    this._dienst("button", "press", { entity_id: c.filter_reset });
    this._update();
  }

  // ---------- Darstellung ----------
  _render() {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { padding: 12px 16px 14px; height: 100%; box-sizing: border-box; }
        .kopf { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
        .titel { flex: 1; font-size: 15px; font-weight: 500; color: var(--primary-text-color); }
        .chip { font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 12px; cursor: pointer; white-space: nowrap;
          background: var(--secondary-background-color, rgba(127,127,127,.15)); color: var(--secondary-text-color); }
        .chip.warn { background: rgba(229,57,53,.15); color: #e53935; }
        .chip.schip { color: #fff; }
        .melde { display: none; margin: 0 0 8px; padding: 7px 10px; border-radius: 10px; font-size: 13px; font-weight: 500;
          background: rgba(229,57,53,.14); color: #e53935; align-items: center; gap: 8px; cursor: pointer; }
        .melde.an { display: flex; }
        .melde ha-icon { --mdc-icon-size: 20px; flex: none; }

        svg.schema { width: 100%; height: auto; display: block; cursor: default; }
        svg.schema text { font-family: var(--ha-font-family-body, inherit); }
        svg .t { font-size: 13px; font-weight: 600; fill: var(--primary-text-color); cursor: pointer; }
        svg .l { font-size: 10px; fill: var(--secondary-text-color); }
        svg .seite { font-size: 10px; fill: var(--secondary-text-color); letter-spacing: .08em; text-transform: uppercase; }
        svg .rohr { fill: none; stroke-width: 7; stroke-linecap: round; opacity: .28; }
        svg .strom { fill: none; stroke-width: 3; stroke-linecap: round; stroke-dasharray: 2 10; animation: fliess linear infinite; }
        svg .strom.steht { animation: none; opacity: .35; }
        svg .tauscher { fill: var(--card-background-color, #fff); stroke: var(--secondary-text-color); stroke-width: 1.5; }
        svg .rippe { stroke: var(--divider-color, rgba(127,127,127,.35)); stroke-width: 1; }
        svg .bypass { fill: none; stroke: #ff9800; stroke-width: 2; stroke-dasharray: 4 4; opacity: 0; transition: opacity .4s; }
        svg .bypass.offen { opacity: .9; animation: fliess 1.2s linear infinite; }
        svg .rad { transform-box: fill-box; transform-origin: center; }
        svg .rad.dreht { animation: dreh linear infinite; }
        svg .ventil circle { fill: var(--card-background-color, #fff); stroke: var(--secondary-text-color); stroke-width: 1.2; }
        svg .ventil path { fill: var(--secondary-text-color); }
        svg .ventil { cursor: pointer; }
        @keyframes fliess { to { stroke-dashoffset: -24; } }
        @keyframes dreh { to { transform: rotate(360deg); } }

        .kennz { display: flex; flex-wrap: wrap; gap: 6px 14px; justify-content: center; margin: 2px 0 10px; font-size: 12px; color: var(--secondary-text-color); }
        .kennz span { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
        .kennz b { color: var(--primary-text-color); font-weight: 600; }
        .kennz ha-icon { --mdc-icon-size: 16px; }
        .kennz .aktiv { color: #ff9800; }

        .abschnitt { font-size: 12px; color: var(--secondary-text-color); margin: 4px 0 6px; display: flex; justify-content: space-between; }
        .stufen { display: grid; gap: 6px; margin-bottom: 12px; }
        button { font: inherit; border: none; cursor: pointer; color: var(--primary-text-color);
          background: var(--secondary-background-color, rgba(127,127,127,.12)); border-radius: 12px; }
        button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
        .stufe { padding: 8px 2px 6px; display: flex; flex-direction: column; align-items: center; gap: 1px; transition: background .2s, color .2s; }
        .stufe .k { font-size: 18px; font-weight: 700; line-height: 1.1; }
        .stufe .n { font-size: 11px; color: var(--secondary-text-color); }
        .stufe.an { background: var(--primary-color); color: var(--text-primary-color, #fff); }
        .stufe.an .n { color: inherit; opacity: .85; }
        .stufe.vorgemerkt { box-shadow: inset 0 0 0 2px var(--primary-color); }

        .sonder { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 12px; }
        .sb { padding: 0 4px 6px; display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0;
          border-radius: 12px; background: var(--secondary-background-color, rgba(127,127,127,.12)); transition: background .2s; }
        .sb .haupt { background: transparent; color: inherit; width: 100%; padding: 8px 2px 2px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
        .sb ha-icon { --mdc-icon-size: 22px; }
        .sb .n { font-size: 12px; font-weight: 600; white-space: nowrap; }
        .sb.an { color: #fff; }
        .sb .rest { font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 22px; }
        .dauer { display: flex; align-items: center; justify-content: center; gap: 2px; font-size: 12px; color: var(--secondary-text-color); }
        .dauer .pm { width: 22px; height: 22px; border-radius: 11px; padding: 0; font-size: 15px; line-height: 22px;
          background: transparent; color: var(--secondary-text-color); }
        .dauer .pm:hover { background: rgba(127,127,127,.18); }
        .dauer .w { min-width: 44px; text-align: center; font-variant-numeric: tabular-nums; }

        .filter { border-top: 1px solid var(--divider-color, rgba(127,127,127,.25)); padding-top: 10px; display: grid;
          grid-template-columns: 22px 1fr auto; gap: 4px 10px; align-items: center; }
        .filter > ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); cursor: pointer; }
        .filter > ha-icon.voll { color: #e53935; }
        .filter .txt { font-size: 13px; color: var(--primary-text-color); cursor: pointer; min-width: 0; }
        .filter .txt small { display: block; font-size: 11px; color: var(--secondary-text-color); }
        .balken { grid-column: 2 / 4; position: relative; height: 6px; border-radius: 3px; background: var(--divider-color, rgba(127,127,127,.25)); overflow: hidden; }
        .balken .f { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 3px; transition: width .6s, background .6s; }
        .reset { font-size: 12px; font-weight: 600; padding: 6px 12px; white-space: nowrap; }
        .reset.frage { background: #e53935; color: #fff; }
      </style>
      <ha-card>
        <div class="kopf"><div class="titel"></div><div class="chip"></div></div>
        <div class="melde"><ha-icon icon="mdi:air-filter"></ha-icon><span></span></div>
        ${this._schemaSvg()}
        <div class="kennz"></div>
        <div class="abschnitt"><span>Lüftungsstufe</span><span class="vorm"></span></div>
        <div class="stufen"></div>
        <div class="sonderteil">
          <div class="abschnitt"><span>Sonderbetrieb</span><span class="sinfo"></span></div>
          <div class="sonder"></div>
        </div>
        <div class="filter"></div>
      </ha-card>`;
    const r = this.shadowRoot;
    r.querySelector(".chip").addEventListener("click", () => this._info(this._config.klima));
    r.querySelector(".melde").addEventListener("click", () => this._info(this._config.filter_status || this._config.filter_stunden));
    for (const el of r.querySelectorAll("[data-info]")) el.addEventListener("click", () => this._info(this._config[el.dataset.info]));
  }

  _schemaSvg() {
    // Kreuzstrom-Tauscher als Raute in der Mitte, Außenluft -> Zuluft und Abluft -> Fortluft kreuzen sich.
    return `
      <svg class="schema" viewBox="0 0 320 170" role="img" aria-label="Lüftungsschema">
        <text class="seite" x="8" y="12">Außen</text>
        <text class="seite" x="312" y="12" text-anchor="end">Haus</text>
        <line x1="160" y1="4" x2="160" y2="166" stroke="var(--divider-color, rgba(127,127,127,.3))" stroke-dasharray="3 4"/>

        <path class="rohr r-aussen" d="M 20 40 L 120 40 L 160 85"/>
        <path class="rohr r-zuluft" d="M 160 85 L 200 130 L 300 130"/>
        <path class="rohr r-abluft" d="M 300 40 L 200 40 L 160 85"/>
        <path class="rohr r-fortluft" d="M 160 85 L 120 130 L 20 130"/>

        <path class="strom s-zu" d="M 20 40 L 120 40 L 160 85 L 200 130 L 300 130"/>
        <path class="strom s-ab" d="M 300 40 L 200 40 L 160 85 L 120 130 L 20 130"/>
        <path class="bypass" d="M 105 40 C 150 40, 165 45, 205 70 C 222 82, 222 110, 210 128"/>

        <g>
          <polygon class="tauscher" points="160,50 195,85 160,120 125,85"/>
          <line class="rippe" x1="142" y1="67" x2="177" y2="102"/>
          <line class="rippe" x1="151" y1="58" x2="186" y2="93"/>
          <line class="rippe" x1="133" y1="76" x2="168" y2="111"/>
          <line class="rippe" x1="177" y1="67" x2="142" y2="102"/>
          <line class="rippe" x1="168" y1="58" x2="133" y2="93"/>
          <line class="rippe" x1="186" y1="76" x2="151" y2="111"/>
        </g>

        <g class="ventil v-zu" data-info="zuluft_ventilator" transform="translate(250 130)">
          <circle r="11"/><g class="rad"><path d="M0 -8 C 4 -8 4 -2 0 0 C -4 -2 -4 -8 0 -8 Z"/><path d="M0 -8 C 4 -8 4 -2 0 0 C -4 -2 -4 -8 0 -8 Z" transform="rotate(120)"/><path d="M0 -8 C 4 -8 4 -2 0 0 C -4 -2 -4 -8 0 -8 Z" transform="rotate(240)"/></g>
        </g>
        <g class="ventil v-ab" data-info="abluft_ventilator" transform="translate(70 130)">
          <circle r="11"/><g class="rad"><path d="M0 -8 C 4 -8 4 -2 0 0 C -4 -2 -4 -8 0 -8 Z"/><path d="M0 -8 C 4 -8 4 -2 0 0 C -4 -2 -4 -8 0 -8 Z" transform="rotate(120)"/><path d="M0 -8 C 4 -8 4 -2 0 0 C -4 -2 -4 -8 0 -8 Z" transform="rotate(240)"/></g>
        </g>
        <text class="l v-zu-txt" x="250" y="158" text-anchor="middle"></text>
        <text class="l v-ab-txt" x="70" y="158" text-anchor="middle"></text>

        <text class="l" x="20" y="28">Außenluft</text>
        <text class="t t-aussen" data-info="aussen" x="66" y="28"></text>
        <text class="l" x="300" y="28" text-anchor="end">Abluft</text>
        <text class="t t-abluft" data-info="abluft" x="254" y="28" text-anchor="end"></text>
        <text class="l" x="20" y="118">Fortluft</text>
        <text class="t t-fortluft" data-info="fortluft" x="62" y="118"></text>
        <text class="l" x="300" y="118" text-anchor="end">Zuluft</text>
        <text class="t t-zuluft" data-info="zuluft" x="258" y="118" text-anchor="end"></text>
      </svg>`;
  }

  _restzeit() {
    const r = this.shadowRoot;
    const t = this._s(this._config?.timer);
    const el = r?.querySelector(".sb.an .rest");
    if (!el || !t) return;
    let ms = 0;
    if (t.state === "active" && t.attributes.finishes_at) ms = new Date(t.attributes.finishes_at).getTime() - Date.now();
    else if (t.state === "paused" && t.attributes.remaining) {
      const [h, m, s] = String(t.attributes.remaining).split(":").map(Number);
      ms = ((h * 60 + m) * 60 + s) * 1000;
    }
    const sek = Math.max(0, Math.round(ms / 1000));
    const tage = Math.floor(sek / 86400), h = Math.floor((sek % 86400) / 3600), m = Math.floor((sek % 3600) / 60), s = sek % 60;
    const zz = (n) => String(n).padStart(2, "0");
    const text = tage > 0 ? `${tage} T ${h}:${zz(m)} h` : h > 0 ? `${h}:${zz(m)}:${zz(s)}` : `${m}:${zz(s)}`;
    el.textContent = text;
    const chip = r.querySelector(".chip.schip");
    if (chip) chip.textContent = `${this._sonderAktiv()} · ${text}`;
  }

  _update() {
    const r = this.shadowRoot, c = this._config, h = this._hass;
    if (!r || !c || !h) return;
    const klima = this._s(c.klima);
    const fan = klima?.attributes?.fan_mode;
    const modi = klima?.attributes?.fan_modes || [];
    const sonder = this._sonderAktiv();

    // Kopf
    r.querySelector(".titel").textContent = c.titel;
    const chip = r.querySelector(".chip");
    chip.className = "chip";
    chip.style.background = "";
    if (!klima || klima.state === "unavailable") { chip.textContent = "nicht erreichbar"; chip.classList.add("warn"); }
    else if (sonder) {
      const def = SONDER.find((x) => x.modus === sonder);
      chip.classList.add("schip");
      chip.style.background = def?.farbe || "var(--primary-color)";
      chip.textContent = sonder;
    } else chip.textContent = STUFEN[fan] ? `Stufe ${STUFEN[fan].name}` : (fan || klima.state);

    // Filtermeldung
    const fs = this._s(c.filter_status)?.state;
    const voll = fs != null && /full|voll/i.test(fs);
    const melde = r.querySelector(".melde");
    melde.classList.toggle("an", voll);
    melde.querySelector("span").textContent = "Filter ist voll – bitte wechseln";

    // Schema
    const tA = this._zahl(c.aussen), tZ = this._zahl(c.zuluft), tAb = this._zahl(c.abluft), tF = this._zahl(c.fortluft);
    const setzeT = (sel, v) => { r.querySelector(sel).textContent = this._temp(v); };
    setzeT(".t-aussen", tA); setzeT(".t-zuluft", tZ); setzeT(".t-abluft", tAb); setzeT(".t-fortluft", tF);
    r.querySelector(".r-aussen").style.stroke = this._farbe(tA);
    r.querySelector(".r-zuluft").style.stroke = this._farbe(tZ);
    r.querySelector(".r-abluft").style.stroke = this._farbe(tAb);
    r.querySelector(".r-fortluft").style.stroke = this._farbe(tF);
    const vZu = this._zahl(c.zuluft_ventilator), vAb = this._zahl(c.abluft_ventilator);
    const nZu = this._zahl(c.zuluft_drehzahl), nAb = this._zahl(c.abluft_drehzahl);
    // Fließende Punkte: Farbe der austretenden Luft, Tempo nach Ventilatorleistung.
    const strom = (sel, farbe, v, n) => {
      const el = r.querySelector(sel);
      el.classList.toggle("steht", (v ?? n ?? 50) <= 0);
      el.style.stroke = farbe;
      el.style.animationDuration = `${(2.6 - 2 * Math.min(1, (v ?? 50) / 100)).toFixed(2)}s`;
    };
    strom(".s-zu", this._farbe(tZ), vZu, nZu);
    strom(".s-ab", this._farbe(tF), vAb, nAb);
    const rad = (sel, v, n) => {
      const el = r.querySelector(`${sel} .rad`);
      const laeuft = (v ?? n ?? 0) > 0;
      el.classList.toggle("dreht", laeuft);
      el.style.animationDuration = `${(3.2 - 2.8 * Math.min(1, (v ?? 40) / 100)).toFixed(2)}s`;
    };
    rad(".v-zu", vZu, nZu); rad(".v-ab", vAb, nAb);
    const vtxt = (v, n) => [v != null ? `${this._fmt(v, 0)} %` : null, n != null ? `${this._fmt(n, 0)} U/min` : null].filter(Boolean).join(" · ");
    r.querySelector(".v-zu-txt").textContent = vtxt(vZu, nZu);
    r.querySelector(".v-ab-txt").textContent = vtxt(vAb, nAb);
    const bp = this._zahl(c.bypass);
    r.querySelector(".bypass").classList.toggle("offen", bp != null && bp > 0);

    // Kennzahlen
    const kz = [];
    if (tA != null && tZ != null && tAb != null && Math.abs(tAb - tA) >= 3 && !(bp > 0)) {
      const eta = Math.round(Math.min(100, Math.max(0, ((tZ - tA) / (tAb - tA)) * 100)));
      kz.push(`<span title="(Zuluft − Außenluft) / (Abluft − Außenluft)"><ha-icon icon="mdi:sync"></ha-icon>Wärmerückgewinnung <b>${eta} %</b></span>`);
    }
    if (c.bypass && bp != null) kz.push(`<span data-k="bypass" class="${bp > 0 ? "aktiv" : ""}"><ha-icon icon="mdi:valve"></ha-icon>Bypass <b>${bp > 0 ? `${this._fmt(bp, 0)} %` : "zu"}</b></span>`);
    if (c.sommer && this._s(c.sommer)) kz.push(`<span data-k="sommer" class="${this._an(c.sommer) ? "aktiv" : ""}"><ha-icon icon="mdi:weather-sunny"></ha-icon>${this._an(c.sommer) ? "Sommerbetrieb" : "Winterbetrieb"}</span>`);
    if (c.frostschutz && this._an(c.frostschutz)) kz.push(`<span data-k="frostschutz" class="aktiv"><ha-icon icon="mdi:snowflake-alert"></ha-icon>Frostschutz aktiv</span>`);
    if (c.vorheizung && this._an(c.vorheizung)) kz.push(`<span data-k="vorheizung" class="aktiv"><ha-icon icon="mdi:radiator"></ha-icon>Vorheizung an</span>`);
    const kzHtml = kz.join("");
    const kzEl = r.querySelector(".kennz");
    if (kzEl.dataset.h !== kzHtml) {
      kzEl.dataset.h = kzHtml;
      kzEl.innerHTML = kzHtml;
      for (const el of kzEl.querySelectorAll("[data-k]")) el.addEventListener("click", () => this._info(c[el.dataset.k]));
    }

    // Ab hier nur neu aufbauen, wenn sich etwas Sichtbares geändert hat (Knöpfe behalten den Fokus).
    const dauerWerte = SONDER.map((d) => this._s(c[d.key])?.state).join("|");
    const fh = this._zahl(c.filter_stunden), fw = this._zahl(c.filter_wochen);
    const vorgemerkt = sonder ? this._s(c.vorher)?.state : null;
    const sig = [fan, modi.join(","), sonder, dauerWerte, fh, fw, fs, this._bestaetigen, vorgemerkt, this._s(c.timer)?.state].join("#");
    if (sig === this._sig) { this._restzeit(); return; }
    this._sig = sig;

    // Stufen
    const stufen = c.stufen.filter((s) => !modi.length || modi.includes(s));
    const sEl = r.querySelector(".stufen");
    sEl.style.gridTemplateColumns = `repeat(${Math.max(1, stufen.length)}, 1fr)`;
    sEl.innerHTML = stufen.map((s) => {
      const d = STUFEN[s] || { kurz: s, name: s };
      const cls = ["stufe", fan === s ? "an" : "", vorgemerkt === s ? "vorgemerkt" : ""].join(" ");
      return `<button class="${cls}" data-s="${s}" title="${d.name}"><span class="k">${d.kurz}</span><span class="n">${d.name}</span></button>`;
    }).join("");
    for (const b of sEl.querySelectorAll("button")) b.addEventListener("click", () => this._setzeStufe(b.dataset.s));
    r.querySelector(".vorm").textContent = sonder && vorgemerkt && STUFEN[vorgemerkt] ? `danach: ${STUFEN[vorgemerkt].name}` : "";

    // Sonderbetrieb
    const teil = r.querySelector(".sonderteil");
    const hatSonder = c.start_skript && c.ende_skript && c.modus;
    teil.style.display = hatSonder ? "" : "none";
    if (hatSonder) {
      const box = r.querySelector(".sonder");
      box.innerHTML = SONDER.map((d) => {
        const aktiv = sonder === d.modus;
        const ds = this._s(c[d.key]);
        const w = ds ? Number(ds.state) : null;
        const dauer = aktiv
          ? `<span class="rest"></span>`
          : ds ? `<span class="dauer"><button class="pm" data-pm="-1" data-k="${d.key}" aria-label="kürzer">−</button><span class="w">${this._fmt(w, 0)} ${d.einheit}</span><button class="pm" data-pm="1" data-k="${d.key}" aria-label="länger">+</button></span>` : "";
        return `<div class="sb ${aktiv ? "an" : ""}" style="${aktiv ? `background:${d.farbe}` : ""}">
            <button class="haupt" data-m="${d.modus}" title="${aktiv ? `${d.modus} beenden` : `${d.modus} starten`}">
              <ha-icon icon="${aktiv ? "mdi:stop-circle-outline" : d.icon}" style="${aktiv ? "" : `color:${d.farbe}`}"></ha-icon>
              <span class="n">${d.modus}</span></button>${dauer}</div>`;
      }).join("");
      for (const b of box.querySelectorAll(".haupt")) b.addEventListener("click", () => this._starteSonder(b.dataset.m));
      for (const b of box.querySelectorAll(".pm")) b.addEventListener("click", (e) => { e.stopPropagation(); this._dauerAendern(c[b.dataset.k], Number(b.dataset.pm)); });
      r.querySelector(".sinfo").textContent = sonder ? "nochmal tippen = beenden" : "";
    }

    // Filter
    const fEl = r.querySelector(".filter");
    const intervall = fw != null ? fw * 168 : (c.filter_intervall ? Number(c.filter_intervall) : null);
    if (c.filter_stunden || c.filter_status) {
      fEl.style.display = "";
      const anteil = fh != null && intervall ? Math.min(1, fh / intervall) : null;
      const restW = fh != null && intervall ? Math.max(0, (intervall - fh) / 168) : null;
      const zeile1 = voll ? "Filter voll" : "Filter ok";
      const zeile2 = [fh != null ? `${this._fmt(fh, 0)} h${intervall ? ` von ${this._fmt(intervall, 0)} h` : ""}` : null,
        restW != null ? (restW > 0 ? `Wechsel in ~${this._fmt(restW, 0)} Wochen` : "Wechsel fällig") : null].filter(Boolean).join(" · ");
      const farbe = anteil == null ? "var(--primary-color)" : `hsl(${Math.round(120 - 120 * anteil)}, 70%, 45%)`;
      fEl.innerHTML = `
        <ha-icon class="${voll ? "voll" : ""}" icon="mdi:air-filter"></ha-icon>
        <div class="txt">${zeile1}<small>${zeile2}</small></div>
        ${c.filter_reset ? `<button class="reset ${this._bestaetigen ? "frage" : ""}">${this._bestaetigen ? "Wirklich zurücksetzen?" : "Filter gewechselt"}</button>` : "<span></span>"}
        ${anteil != null ? `<div class="balken"><div class="f" style="width:${(anteil * 100).toFixed(1)}%;background:${farbe}"></div></div>` : ""}`;
      fEl.querySelector("ha-icon").addEventListener("click", () => this._info(c.filter_stunden || c.filter_status));
      fEl.querySelector(".txt").addEventListener("click", () => this._info(c.filter_stunden || c.filter_status));
      fEl.querySelector(".reset")?.addEventListener("click", () => this._filterReset());
    } else fEl.style.display = "none";

    this._restzeit();
  }

  getCardSize() { return 7; }
  getGridOptions() { return { columns: 12, rows: "auto", min_columns: 6 }; }

  static getStubConfig(hass) {
    const ids = Object.keys(hass?.states ?? {});
    const f = (re, dom = "sensor.") => ids.find((id) => id.startsWith(dom) && re.test(id));
    const klima = ids.find((id) => id.startsWith("climate.") && /comfo|lueft|luft|ventil/i.test(id)) || ids.find((id) => id.startsWith("climate."));
    const cfg = {
      titel: "Lüftung", klima,
      aussen: f(/outside_air_temperature$/), zuluft: f(/supply_air_temperature$/),
      abluft: f(/return_air_temperature$/), fortluft: f(/exhaust_air_temperature$/),
      zuluft_ventilator: f(/intake_fan_speed$/), abluft_ventilator: f(/exhaust_fan_speed$/),
      zuluft_drehzahl: f(/intake_fan_speed_rpm$/), abluft_drehzahl: f(/exhaust_fan_speed_rpm$/),
      bypass: f(/bypass_valve$/), sommer: f(/summer_mode$/, "binary_sensor."),
      frostschutz: f(/frost_protection_active$/, "binary_sensor."), vorheizung: f(/preheating_state$/, "binary_sensor."),
      filter_stunden: f(/filter_hours$/), filter_wochen: f(/filter_warning_weeks$/), filter_status: f(/filter_status$/),
      filter_reset: f(/reset_filter$|filter_reset$/, "button."),
      modus: f(/sonderbetrieb_modus$/, "input_select."), timer: f(/sonderbetrieb$/, "timer."),
      start_skript: f(/sonderbetrieb_starten$/, "script."), ende_skript: f(/sonderbetrieb_beenden$/, "script."),
      vorher: f(/stufe_vor_sonderbetrieb$/, "input_text."),
      stoss_dauer: f(/stosslueften_timer$|stoss.*dauer$/, "input_number."),
      party_dauer: f(/party_dauer$/, "input_number."), abwesend_dauer: f(/abwesend_dauer$/, "input_number."),
    };
    return Object.fromEntries(Object.entries(cfg).filter(([, v]) => v));
  }

  static getConfigForm() {
    const ent = (domain, extra = {}) => ({ entity: { filter: { domain, ...extra } } });
    const labels = {
      titel: "Titel", klima: "Lüftung (climate)", aussen: "Außenluft", zuluft: "Zuluft", abluft: "Abluft", fortluft: "Fortluft",
      zuluft_ventilator: "Zuluft-Ventilator (%)", abluft_ventilator: "Abluft-Ventilator (%)",
      zuluft_drehzahl: "Zuluft-Drehzahl", abluft_drehzahl: "Abluft-Drehzahl", bypass: "Bypass-Klappe (%)",
      sommer: "Sommerbetrieb", frostschutz: "Frostschutz", vorheizung: "Vorheizung", stufen: "Angezeigte Stufen",
      filter_stunden: "Filter-Betriebsstunden", filter_wochen: "Filter-Intervall (Wochen)", filter_status: "Filterstatus",
      filter_reset: "Filter zurücksetzen (Taste)", modus: "Sonderbetrieb-Modus", timer: "Sonderbetrieb-Timer",
      start_skript: "Skript Start", ende_skript: "Skript Ende", vorher: "Gemerkte Stufe (input_text)",
      stoss_dauer: "Dauer Stoßlüften (min)", party_dauer: "Dauer Party (h)", abwesend_dauer: "Dauer Abwesend (Tage)",
    };
    return {
      schema: [
        { name: "titel", selector: { text: {} } },
        { name: "klima", required: true, selector: ent("climate") },
        { type: "expandable", name: "temp", flatten: true, title: "Temperaturen und Ventilatoren", schema: [
          { type: "grid", name: "", schema: [
            { name: "aussen", selector: ent("sensor") }, { name: "abluft", selector: ent("sensor") },
            { name: "fortluft", selector: ent("sensor") }, { name: "zuluft", selector: ent("sensor") },
            { name: "zuluft_ventilator", selector: ent("sensor") }, { name: "abluft_ventilator", selector: ent("sensor") },
            { name: "zuluft_drehzahl", selector: ent("sensor") }, { name: "abluft_drehzahl", selector: ent("sensor") },
          ] },
          { name: "bypass", selector: ent("sensor") },
          { name: "sommer", selector: ent("binary_sensor") },
          { name: "frostschutz", selector: ent("binary_sensor") },
          { name: "vorheizung", selector: ent("binary_sensor") },
          { name: "stufen", selector: { select: { multiple: true, options: [
            { value: "auto", label: "Automatik" }, { value: "quiet", label: "Abwesend (A)" },
            { value: "low", label: "Niedrig (1)" }, { value: "medium", label: "Mittel (2)" }, { value: "high", label: "Hoch (3)" } ] } } },
        ] },
        { type: "expandable", name: "fil", flatten: true, title: "Filter", schema: [
          { name: "filter_stunden", selector: ent("sensor") }, { name: "filter_wochen", selector: ent("sensor") },
          { name: "filter_status", selector: ent("sensor") }, { name: "filter_reset", selector: ent("button") },
        ] },
        { type: "expandable", name: "son", flatten: true, title: "Sonderbetrieb (Stoßlüften / Party / Abwesend)", schema: [
          { name: "modus", selector: ent("input_select") }, { name: "timer", selector: ent("timer") },
          { name: "start_skript", selector: ent("script") }, { name: "ende_skript", selector: ent("script") },
          { name: "vorher", selector: ent("input_text") },
          { name: "stoss_dauer", selector: ent("input_number") }, { name: "party_dauer", selector: ent("input_number") },
          { name: "abwesend_dauer", selector: ent("input_number") },
        ] },
      ],
      computeLabel: (s) => labels[s.name] ?? s.name,
      computeHelper: (s) => ({
        klima: "Climate-Entität, deren Lüfterstufe (fan_mode) die Lüftungsstufe ist",
        start_skript: "Wird mit dem Feld „modus“ (Stoßlüften, Party, Abwesend) aufgerufen",
        vorher: "Optional: zeigt an, auf welche Stufe nach dem Sonderbetrieb zurückgeschaltet wird",
      })[s.name],
    };
  }
}

if (!customElements.get(TYPE_LK)) customElements.define(TYPE_LK, LueftungKarte);
if (!window.customCards.some((c) => c.type === TYPE_LK)) {
  window.customCards.push({ type: TYPE_LK, name: "Lüftung-Karte", description: "Komfortlüftung: Schema mit Temperaturen und Bypass, Stufen, Stoßlüften/Party/Abwesend mit Restzeit und Filter", preview: true });
}
}

console.info("%c lueftung-karte %c v1.0.0 ", "color:#fff;background:#03a9f4;font-weight:700", "color:#03a9f4");
