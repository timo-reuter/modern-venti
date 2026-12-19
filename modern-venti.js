/* Modern Venti Card (Deckenventilator)
 * Zero-dependency Home Assistant Lovelace Custom Card
 * Version: 1.0.0
 */

const CARD_VERSION = "1.0.0";

const COLOR_PRESETS = [
  { id: "red", name: "Rot", hex: "#ef4444" },
  { id: "blue", name: "Blau", hex: "#38bdf8" },
  { id: "green", name: "Grün", hex: "#22c55e" },
  { id: "amber", name: "Bernstein", hex: "#f5a623" },
];

const BLADE_ANGLES_BASE = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function hexToRgbString(hex) {
  if (!hex || typeof hex !== "string") return "56, 189, 248";
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return "56, 189, 248";
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return "56, 189, 248";
  return `${r}, ${g}, ${b}`;
}

function getStageLabel(speed) {
  if (speed <= 0) return "Standby";
  if (speed <= 20) return "Stufe 1 · Leise";
  if (speed <= 45) return "Stufe 2 · Sanft";
  if (speed <= 75) return "Stufe 3 · Mittel";
  return "Stufe 4 · Turbo";
}

class ModernVentiCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this._hass = null;
    this._config = null;
    this._initialized = false;

    this._settingsOpen = false;
    this._isDragging = false;
    this._dragPercent = null;
    this._lastSpeed = 40;

    // Lokaler Fallback für Ton/Richtung, falls die Entität keinen eigenen Schalter besitzt
    this._localDirection = "summer"; // 'summer' (forward) | 'winter' (reverse)
    this._localSound = true;

    // Kartenfarbe (wird im localStorage gespeichert)
    this._accentHex = "#38bdf8";
    this._accentName = "Blau";
    this._isCustomColor = false;

    // Animations-Status
    this._bladeEls = [];
    this._bladeAngle = 0.3;
    this._currentVelocity = 0;
    this._lastFrameTime = 0;
    this._rafId = null;
  }

  static getStubConfig() {
    return {
      type: "custom:modern-venti",
      entity: "fan.deckenventilator",
      sound_entity: null,
      name: "Deckenventilator",
      subtitle: "Geschwindigkeit, Richtung & Ton",
      presets: [0, 25, 55, 100],
      accent_color: "#38bdf8",
    };
  }

  static getConfigElement() {
    return document.createElement("modern-venti-editor");
  }

  setConfig(config) {
    if (!config || !config.entity) {
      throw new Error("Bitte eine gültige Ventilator-Entität (entity) angeben.");
    }

    this._config = {
      name: "Deckenventilator",
      subtitle: "Geschwindigkeit, Richtung & Ton",
      sound_entity: null,
      presets: [0, 25, 55, 100],
      accent_color: "#38bdf8",
      ...config,
    };

    // Gespeicherte Farbe laden oder Config-Standard nutzen
    const savedHex = this._loadStored("accent_hex");
    const savedName = this._loadStored("accent_name");
    const savedCustom = this._loadStored("accent_custom");

    if (savedHex) {
      this._accentHex = savedHex;
      this._accentName = savedName || savedHex.toUpperCase();
      this._isCustomColor = savedCustom === "true";
    } else if (this._config.accent_color) {
      this._accentHex = this._config.accent_color;
      const preset = COLOR_PRESETS.find(
        (p) => p.hex.toLowerCase() === this._config.accent_color.toLowerCase()
      );
      this._accentName = preset ? preset.name : this._config.accent_color.toUpperCase();
      this._isCustomColor = !preset;
    }

    const savedSound = this._loadStored("sound");
    if (savedSound !== null) {
      this._localSound = savedSound === "true";
    }

    if (!this._initialized) {
      this._buildDOM();
      this._initialized = true;
    }

    this._updateView();
    this._startAnimation();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._initialized && this._config) {
      this._buildDOM();
      this._initialized = true;
      this._startAnimation();
    }
    if (!this._isDragging) {
      this._updateView();
    }
  }

  connectedCallback() {
    if (this._initialized) {
      this._startAnimation();
    }
  }

  disconnectedCallback() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  getCardSize() {
    return 6;
  }

  _isLightMode() {
    if (this._hass && this._hass.themes && typeof this._hass.themes.darkMode === "boolean") {
      return !this._hass.themes.darkMode;
    }
    return false;
  }

  _storageKey(suffix) {
    const id = (this._config && this._config.entity) || "default";
    return `modern_venti_${id}_${suffix}`;
  }

  _saveStored(suffix, value) {
    try {
      window.localStorage.setItem(this._storageKey(suffix), String(value));
    } catch (_) {
      // Speicherfehler in eingeschränkten Webviews ignorieren
    }
  }

  _loadStored(suffix) {
    try {
      return window.localStorage.getItem(this._storageKey(suffix));
    } catch (_) {
      return null;
    }
  }

  _getEntityState() {
    if (!this._hass || !this._config) return null;
    return this._hass.states[this._config.entity] || null;
  }

  _getSpeedPercent(stateObj) {
    if (this._isDragging && this._dragPercent !== null) {
      return this._dragPercent;
    }
    if (!stateObj || stateObj.state !== "on") return 0;
    const pct = stateObj.attributes && stateObj.attributes.percentage;
    if (typeof pct === "number") return clamp(Math.round(pct), 0, 100);
    return 100;
  }

  _getDirection(stateObj) {
    const dir = stateObj && stateObj.attributes && stateObj.attributes.direction;
    if (dir === "reverse") return "winter";
    if (dir === "forward") return "summer";
    return this._localDirection;
  }

  _getSoundState() {
    if (this._config && this._config.sound_entity && this._hass) {
      const sObj = this._hass.states[this._config.sound_entity];
      if (sObj) return sObj.state === "on";
    }
    return this._localSound;
  }

  _togglePower() {
    const stateObj = this._getEntityState();
    if (!this._hass || !this._config) return;
    const isOn = stateObj && stateObj.state === "on";

    if (isOn) {
      const cur = this._getSpeedPercent(stateObj);
      if (cur > 0) this._lastSpeed = cur;
      this._hass.callService("fan", "turn_off", {
        entity_id: this._config.entity,
      });
    } else {
      const target = this._lastSpeed > 0 ? this._lastSpeed : 40;
      this._hass.callService("fan", "turn_on", {
        entity_id: this._config.entity,
        percentage: target,
      });
    }
  }

  _setSpeed(pct) {
    if (!this._hass || !this._config) return;
    const target = clamp(Math.round(pct), 0, 100);
    if (target <= 0) {
      this._hass.callService("fan", "turn_off", {
        entity_id: this._config.entity,
      });
    } else {
      this._lastSpeed = target;
      this._hass.callService("fan", "set_percentage", {
        entity_id: this._config.entity,
        percentage: target,
      });
    }
  }

  _toggleDirection() {
    const stateObj = this._getEntityState();
    const current = this._getDirection(stateObj);
    const next = current === "summer" ? "winter" : "summer";
    const haDir = next === "summer" ? "forward" : "reverse";
    this._localDirection = next;

    if (this._hass && this._config) {
      this._hass.callService("fan", "set_direction", {
        entity_id: this._config.entity,
        direction: haDir,
      });
    }
    this._updateView();
  }

  _toggleSound() {
    if (this._config && this._config.sound_entity && this._hass) {
      const entityId = this._config.sound_entity;
      const domain = entityId.split(".")[0];
      const currentOn = this._getSoundState();
      if (domain === "switch" || domain === "input_boolean") {
        this._hass.callService(domain, currentOn ? "turn_off" : "turn_on", {
          entity_id: entityId,
        });
        return;
      }
      this._hass.callService("homeassistant", "toggle", {
        entity_id: entityId,
      });
      return;
    }

    this._localSound = !this._localSound;
    this._saveStored("sound", this._localSound);
    this._updateView();
  }

  _setAccentColor(hex, name, isCustom) {
    this._accentHex = hex;
    this._accentName = name || hex.toUpperCase();
    this._isCustomColor = Boolean(isCustom);

    this._saveStored("accent_hex", this._accentHex);
    this._saveStored("accent_name", this._accentName);
    this._saveStored("accent_custom", this._isCustomColor);

    this._updateView();
  }

  _buildDOM() {
    const presets = (this._config && this._config.presets) || [0, 25, 55, 100];
    const presetButtonsHtml = presets
      .map((p) => {
        const label = p === 0 ? "Aus" : `${p} %`;
        return `<button type="button" class="preset-btn" data-preset="${p}">${label}</button>`;
      })
      .join("");

    const colorDotsHtml = COLOR_PRESETS.map(
      (c) => `
      <button
        type="button"
        class="color-dot-btn"
        data-color="${c.hex}"
        data-color-name="${c.name}"
        style="background: ${c.hex};"
        aria-label="Farbe ${c.name}"
        title="${c.name}"
      ></button>`
    ).join("");

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          --bg-card: #161614;
          --border-subtle: rgba(255, 255, 255, 0.08);
          --accent: #38bdf8;
          --accent-rgb: 56, 189, 248;
          --glow-intensity: 0.28;
          --text-main: #f4f3ef;
          --text-muted: #9a9890;
          --text-dim: #6e6c65;
          --card-bg-1: #191917;
          --card-bg-2: #141412;
          --stage-bg-1: #131311;
          --stage-bg-2: #0e0e0c;
          --text-strong: #ffffff;
          --text-soft: #c8c6be;
          --dot-off: #4e4d48;
          --surface-1: rgba(255, 255, 255, 0.03);
          --surface-2: rgba(255, 255, 255, 0.045);
          --surface-3: rgba(255, 255, 255, 0.06);
          --border-strong: rgba(255, 255, 255, 0.12);
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }

        :host([data-light]) {
          --bg-card: var(--ha-card-background, var(--card-background-color, #ffffff));
          --border-subtle: var(--divider-color, rgba(15, 23, 42, 0.1));
          --text-main: var(--primary-text-color, #111827);
          --text-muted: var(--secondary-text-color, #6b7280);
          --text-dim: #9ca3af;
          --card-bg-1: #ffffff;
          --card-bg-2: #f4f6f9;
          --stage-bg-1: #f8fafc;
          --stage-bg-2: #edf1f6;
          --text-strong: #111827;
          --text-soft: #374151;
          --dot-off: #cbd5e1;
          --surface-1: rgba(15, 23, 42, 0.03);
          --surface-2: rgba(15, 23, 42, 0.06);
          --surface-3: rgba(15, 23, 42, 0.09);
          --border-strong: rgba(15, 23, 42, 0.18);
        }

        * {
          box-sizing: border-box;
          -webkit-tap-highlight-color: transparent;
        }

        .ha-card {
          position: relative;
          overflow: hidden;
          width: 100%;
          background: linear-gradient(180deg, var(--card-bg-1) 0%, var(--card-bg-2) 100%);
          border: 1px solid var(--border-subtle);
          border-radius: 26px;
          padding: 1.5rem;
          color: var(--text-main);
          box-shadow:
            0 24px 60px rgba(0, 0, 0, 0.55),
            inset 0 1px 0 var(--surface-2);
          transition: border-color 0.3s ease;
        }

        /* Dynamischer Farbverlauf oben links (skaliert mit Geschwindigkeit) */
        .ha-card::before {
          content: '';
          position: absolute;
          top: -60px;
          left: -60px;
          width: 320px;
          height: 240px;
          border-radius: 50%;
          background: radial-gradient(
            circle at 38% 38%,
            rgba(var(--accent-rgb), 0.92) 0%,
            rgba(var(--accent-rgb), 0.34) 38%,
            rgba(var(--accent-rgb), 0) 72%
          );
          opacity: var(--glow-intensity);
          pointer-events: none;
          filter: blur(18px);
          transition: opacity 0.3s ease, background 0.35s ease;
          z-index: 0;
        }

        .ha-card > * {
          position: relative;
          z-index: 1;
        }

        .header {
          display: flex;
          align-items: center;
          gap: 14px;
        }

        .header-icon-btn {
          width: 50px;
          height: 50px;
          border-radius: 15px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(var(--accent-rgb), 0.14);
          border: 1px solid rgba(var(--accent-rgb), 0.55);
          color: var(--accent);
          box-shadow: 0 0 22px rgba(var(--accent-rgb), 0.16);
          transition: all 0.25s ease;
          cursor: pointer;
          flex-shrink: 0;
        }

        .header-icon-btn:hover {
          background: rgba(var(--accent-rgb), 0.22);
          transform: translateY(-1px);
        }

        .header-icon-btn.is-off {
          background: var(--surface-2);
          border-color: var(--border-subtle);
          color: var(--text-dim);
          box-shadow: none;
        }

        .title-wrap {
          min-width: 0;
        }

        .title {
          margin: 0;
          font-size: 1.15rem;
          font-weight: 700;
          letter-spacing: -0.01em;
          color: var(--text-strong);
          line-height: 1.2;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .subtitle {
          margin: 3px 0 0;
          font-size: 0.8rem;
          color: var(--text-muted);
          line-height: 1.3;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .controls-row {
          margin-top: 1rem;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
        }

        .preset-bar {
          display: inline-flex;
          align-items: center;
          gap: 2px;
          padding: 4px;
          border-radius: 999px;
          background: var(--surface-1);
          border: 1px solid var(--border-subtle);
        }

        .preset-btn {
          padding: 6px 13px;
          border-radius: 999px;
          font-size: 0.78rem;
          font-weight: 500;
          color: var(--text-soft);
          background: transparent;
          border: none;
          cursor: pointer;
          transition: all 0.2s ease;
          white-space: nowrap;
        }

        .preset-btn:hover {
          color: var(--text-strong);
          background: var(--surface-3);
        }

        .preset-btn.active {
          background: rgba(var(--accent-rgb), 0.18);
          color: var(--accent);
          box-shadow: inset 0 0 0 1px rgba(var(--accent-rgb), 0.45);
        }

        .gear-btn {
          width: 36px;
          height: 36px;
          border-radius: 11px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: var(--surface-1);
          border: 1px solid var(--border-subtle);
          color: var(--text-soft);
          cursor: pointer;
          transition: all 0.2s ease;
          flex-shrink: 0;
        }

        .gear-btn:hover,
        .gear-btn.active {
          color: var(--accent);
          border-color: rgba(var(--accent-rgb), 0.45);
          background: rgba(var(--accent-rgb), 0.12);
        }

        /* Aufklappbares Farb-Menü */
        .settings-drawer {
          max-height: 0;
          opacity: 0;
          overflow: hidden;
          transition: max-height 0.3s ease, opacity 0.22s ease, margin-top 0.3s ease;
        }

        .settings-drawer.open {
          max-height: 160px;
          opacity: 1;
          margin-top: 14px;
        }

        .settings-inner {
          border-radius: 16px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          background: var(--surface-1);
          padding: 13px 14px;
        }

        .settings-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 10px;
        }

        .settings-title {
          font-size: 0.7rem;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: var(--text-muted);
          font-weight: 600;
        }

        .color-name-label {
          font-size: 0.72rem;
          color: var(--text-soft);
          font-weight: 500;
        }

        .color-controls {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }

        .color-dots {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .color-dot-btn {
          width: 34px;
          height: 34px;
          border-radius: 999px;
          border: 2px solid var(--border-strong);
          cursor: pointer;
          transition: transform 0.18s ease, box-shadow 0.2s ease, border-color 0.2s ease;
          padding: 0;
          flex-shrink: 0;
        }

        .color-dot-btn:hover {
          transform: scale(1.08);
        }

        .color-dot-btn.active {
          border-color: var(--text-strong);
          box-shadow: 0 0 0 3px rgba(var(--accent-rgb), 0.35);
          transform: scale(1.08);
        }

        .pipette-wrap {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 12px 6px 9px;
          border-radius: 999px;
          background: var(--surface-2);
          border: 1px solid var(--border-subtle);
          color: var(--text-soft);
          font-size: 0.76rem;
          font-weight: 500;
          cursor: pointer;
          transition: all 0.2s ease;
          white-space: nowrap;
        }

        .pipette-wrap:hover,
        .pipette-wrap.active {
          border-color: rgba(var(--accent-rgb), 0.6);
          background: rgba(var(--accent-rgb), 0.14);
          color: var(--text-strong);
        }

        .pipette-input {
          position: absolute;
          opacity: 0;
          width: 1px;
          height: 1px;
          pointer-events: none;
        }

        /* Hero Prozent + Status */
        .hero-row {
          margin-top: 1.25rem;
          display: flex;
          align-items: center;
          gap: 14px;
        }

        .hero-pct-wrap {
          display: flex;
          align-items: baseline;
          gap: 2px;
          line-height: 1;
          user-select: none;
        }

        .hero-percent {
          font-size: 2.45rem;
          font-weight: 700;
          letter-spacing: -0.03em;
          color: var(--accent);
          font-variant-numeric: tabular-nums;
        }

        .hero-unit {
          font-size: 1.15rem;
          font-weight: 500;
          color: var(--text-soft);
        }

        .status-badge {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 7px 14px;
          border-radius: 999px;
          background: var(--surface-2);
          border: 1px solid var(--border-subtle);
          font-size: 0.8rem;
          font-weight: 500;
          color: var(--text-soft);
        }

        .status-dot {
          width: 9px;
          height: 9px;
          border-radius: 999px;
          background: var(--accent);
          box-shadow: 0 0 10px rgba(var(--accent-rgb), 0.8);
          transition: all 0.25s ease;
          flex-shrink: 0;
        }

        .status-dot.small {
          width: 7px;
          height: 7px;
        }

        .status-dot.is-off {
          background: var(--dot-off);
          box-shadow: none;
        }

        /* 3 Info-Kacheln */
        .tiles-grid {
          margin-top: 1rem;
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 10px;
        }

        .mini-tile {
          background: var(--surface-1);
          border: 1px solid var(--border-subtle);
          border-radius: 16px;
          padding: 0.85rem 0.9rem;
          display: flex;
          flex-direction: column;
          gap: 0.35rem;
          min-width: 0;
          cursor: pointer;
          transition: border-color 0.2s ease, background 0.2s ease;
          text-align: left;
          color: inherit;
          font-family: inherit;
        }

        .mini-tile:hover {
          border-color: rgba(var(--accent-rgb), 0.42);
          background: var(--surface-2);
        }

        .tile-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          font-size: 0.74rem;
          color: var(--text-muted);
        }

        .tile-val {
          font-size: 1.05rem;
          font-weight: 700;
          color: var(--text-strong);
          line-height: 1.15;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .tile-sub {
          font-size: 0.7rem;
          color: var(--text-dim);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        /* Ventilator-Visualisierungsbühne */
        .stage-wrap {
          margin-top: 0.875rem;
        }

        .fan-stage {
          width: 100%;
          background: linear-gradient(180deg, var(--stage-bg-1) 0%, var(--stage-bg-2) 100%);
          border: 1px solid var(--border-subtle);
          border-radius: 18px;
          padding: 0.25rem 0.5rem 0.6rem;
          cursor: pointer;
          transition: border-color 0.25s ease;
          position: relative;
          overflow: hidden;
        }

        .fan-stage:hover {
          border-color: rgba(var(--accent-rgb), 0.45);
        }

        .fan-stage svg {
          width: 100%;
          height: auto;
          display: block;
        }

        /* Luftstrom-Animationen */
        @keyframes airflowDown {
          0% { transform: translateY(-10px); opacity: 0; }
          30% { opacity: 0.65; }
          100% { transform: translateY(28px); opacity: 0; }
        }

        @keyframes airflowUp {
          0% { transform: translateY(28px); opacity: 0; }
          30% { opacity: 0.65; }
          100% { transform: translateY(-10px); opacity: 0; }
        }

        .airflow-line {
          opacity: 0;
          pointer-events: none;
        }

        .fan-stage.running.summer .airflow-line {
          animation: airflowDown var(--flow-duration, 1.8s) linear infinite;
        }

        .fan-stage.running.winter .airflow-line {
          animation: airflowUp var(--flow-duration, 1.8s) linear infinite;
        }

        /* Haupt-Steuerungskarte mit Slider */
        .control-card {
          margin-top: 0.875rem;
          background: var(--surface-1);
          border: 1px solid var(--border-subtle);
          border-radius: 18px;
          padding: 1rem;
        }

        .control-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 14px;
        }

        .control-left {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
        }

        .round-toggle {
          width: 46px;
          height: 46px;
          border-radius: 999px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(var(--accent-rgb), 0.14);
          border: 1px solid rgba(var(--accent-rgb), 0.55);
          color: var(--accent);
          cursor: pointer;
          transition: all 0.25s ease;
          flex-shrink: 0;
        }

        .round-toggle:hover {
          background: rgba(var(--accent-rgb), 0.24);
        }

        .round-toggle.is-off {
          background: var(--surface-2);
          border-color: var(--border-subtle);
          color: var(--text-dim);
        }

        .control-name {
          font-size: 0.95rem;
          font-weight: 700;
          color: var(--text-strong);
          line-height: 1.2;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .control-sub {
          font-size: 0.76rem;
          color: var(--text-muted);
          margin-top: 2px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .control-pct-wrap {
          text-align: right;
          user-select: none;
          flex-shrink: 0;
        }

        .control-pct {
          font-size: 1.08rem;
          font-weight: 700;
          color: var(--text-strong);
          font-variant-numeric: tabular-nums;
        }

        .control-unit {
          font-size: 0.78rem;
          color: var(--text-muted);
        }

        /* Geschwindigkeits-Balken */
        .speed-track {
          position: relative;
          width: 100%;
          height: 48px;
          border-radius: 14px;
          background: rgba(var(--accent-rgb), 0.14);
          border: 1px solid rgba(var(--accent-rgb), 0.35);
          overflow: hidden;
          cursor: ew-resize;
          touch-action: none;
          user-select: none;
          transition: background 0.25s ease, border-color 0.25s ease;
        }

        .speed-track.is-off {
          background: var(--surface-2);
          border-color: var(--border-subtle);
        }

        .speed-fill {
          position: absolute;
          inset: 0 auto 0 0;
          width: 0%;
          background: linear-gradient(90deg, rgba(var(--accent-rgb), 0.85) 0%, var(--accent) 100%);
          border-radius: 12px;
          transition: opacity 0.2s ease;
          pointer-events: none;
        }

        .speed-thumb {
          position: absolute;
          top: 50%;
          right: 8px;
          transform: translateY(-50%);
          width: 4px;
          height: 22px;
          border-radius: 999px;
          background: var(--text-strong);
          box-shadow: 0 0 8px rgba(0, 0, 0, 0.45);
        }

        /* Fußzeile */
        .footer {
          margin-top: 1rem;
          padding-top: 0.75rem;
          border-top: 1px solid var(--surface-3);
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 0.73rem;
          color: var(--text-dim);
        }

        .sync-badge {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 4px 10px;
          border-radius: 999px;
          background: var(--surface-1);
          border: 1px solid var(--border-strong);
          font-size: 0.7rem;
          font-weight: 500;
          color: var(--text-soft);
        }

        @media (max-width: 420px) {
          .ha-card {
            padding: 1.15rem;
            border-radius: 22px;
          }
          .tiles-grid {
            gap: 8px;
          }
          .mini-tile {
            padding: 0.75rem 0.72rem;
          }
          .tile-val {
            font-size: 0.95rem;
          }
          .preset-btn {
            padding: 6px 10px;
            font-size: 0.74rem;
          }
        }
      </style>

      <div class="ha-card" id="haCard">
        <!-- 1. Header -->
        <header class="header">
          <button id="headerToggle" type="button" class="header-icon-btn" aria-label="Deckenventilator ein- oder ausschalten">
            <svg id="headerFanSvg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.33-6 4Zm0 0c2.67-2 4-4 4-6a4 4 0 0 0-8 0c0 2 1.33 4 4 6Zm0 0c-2.67 2-4 4-4 6a4 4 0 0 0 8 0c0-2-1.33-4-4-6Z" />
              <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
            </svg>
          </button>
          <div class="title-wrap">
            <h1 class="title" id="cardTitle">Deckenventilator</h1>
            <p class="subtitle" id="cardSubtitle">Geschwindigkeit, Richtung &amp; Ton</p>
          </div>
        </header>

        <!-- 2. Schnellwahl-Leiste + Einstellungen -->
        <section class="controls-row">
          <div class="preset-bar" role="group" aria-label="Geschwindigkeits-Schnellwahl">
            ${presetButtonsHtml}
          </div>
          <button id="settingsBtn" type="button" class="gear-btn" aria-label="Kartenfarbe wählen" aria-expanded="false">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </section>

        <!-- Aufklappbares Einstellungs-Menü: Kartenfarbe -->
        <section id="settingsDrawer" class="settings-drawer" aria-label="Kartenfarbe wählen">
          <div class="settings-inner">
            <div class="settings-head">
              <span class="settings-title">Kartenfarbe</span>
              <span id="colorLabel" class="color-name-label">Blau</span>
            </div>
            <div class="color-controls">
              <div class="color-dots" role="group" aria-label="Farbauswahl-Punkte">
                ${colorDotsHtml}
              </div>

              <label id="pipetteLabel" class="pipette-wrap" title="Freie Farbe mit Pipette wählen">
                <input id="colorPicker" type="color" class="pipette-input" value="#38bdf8" aria-label="Freie Farbe wählen" />
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <path d="m2 22 1-1h3l9-9" />
                  <path d="M3 21v-3l9-9" />
                  <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
                </svg>
                <span>Pipette</span>
              </label>
            </div>
          </div>
        </section>

        <!-- 3. Große Prozentanzeige & Status-Badge -->
        <section class="hero-row">
          <div class="hero-pct-wrap">
            <span id="heroPercent" class="hero-percent">0</span>
            <span class="hero-unit">%</span>
          </div>
          <div class="status-badge">
            <span id="statusDot" class="status-dot"></span>
            <span id="statusText">Ausgeschaltet</span>
          </div>
        </section>

        <!-- 4. Drei anklickbare Info-Kacheln (Status, Richtung, Ton) -->
        <section class="tiles-grid">
          <button id="tileStatusCard" type="button" class="mini-tile" aria-label="Ventilator ein- oder ausschalten">
            <div class="tile-top">
              <span>Status</span>
              <span id="tileDotStatus" class="status-dot small"></span>
            </div>
            <div id="tileState" class="tile-val">Aus</div>
            <div id="tileRpm" class="tile-sub">Standby</div>
          </button>

          <button id="tileDirectionCard" type="button" class="mini-tile" aria-label="Sommer oder Winter umschalten">
            <div class="tile-top">
              <span>Richtung</span>
              <span id="tileDotDirection" class="status-dot small"></span>
            </div>
            <div id="tileDirection" class="tile-val">Sommer</div>
            <div id="tileDirectionSub" class="tile-sub">Vorwärts · Kühlt</div>
          </button>

          <button id="tileSoundCard" type="button" class="mini-tile" aria-label="Signalton ein- oder ausschalten">
            <div class="tile-top">
              <span>Ton</span>
              <span id="tileDotSound" class="status-dot small"></span>
            </div>
            <div id="tileSound" class="tile-val">Ein</div>
            <div id="tileSoundSub" class="tile-sub">Signalton aktiv</div>
          </button>
        </section>

        <!-- 5. Moderne Ventilator-Grafik: Schwarzer Zylinder (Ø15 cm, H 25 cm) + 3-blättriger Holz-Propeller -->
        <section class="stage-wrap">
          <div id="fanStage" class="fan-stage summer" role="button" tabindex="0" aria-label="Deckenventilator antippen zum Ein- oder Ausschalten">
            <svg viewBox="0 0 420 156" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <linearGradient id="ceilingGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stop-color="#2c2b27" />
                  <stop offset="100%" stop-color="#141412" stop-opacity="0" />
                </linearGradient>

                <linearGradient id="cylinderGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stop-color="#0b0b0c" />
                  <stop offset="22%" stop-color="#262629" />
                  <stop offset="48%" stop-color="#171719" />
                  <stop offset="80%" stop-color="#0d0d0e" />
                  <stop offset="100%" stop-color="#060607" />
                </linearGradient>

                <linearGradient id="woodBladeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stop-color="#c9935c" />
                  <stop offset="45%" stop-color="#9e6b3b" />
                  <stop offset="100%" stop-color="#694120" />
                </linearGradient>

                <linearGradient id="woodBladeDarkGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stop-color="#a87646" />
                  <stop offset="55%" stop-color="#7c512a" />
                  <stop offset="100%" stop-color="#4e3016" />
                </linearGradient>

                <radialGradient id="fanAmbientGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.34" />
                  <stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
                </radialGradient>
              </defs>

              <!-- Deckenkante -->
              <rect x="0" y="0" width="420" height="10" fill="url(#ceilingGrad)" />
              <line x1="28" y1="6" x2="392" y2="6" stroke="rgba(255,255,255,0.14)" stroke-width="1.5" />

              <!-- Ambient-Luftschein -->
              <ellipse id="ambientGlow" cx="210" cy="96" rx="150" ry="38" fill="url(#fanAmbientGlow)" opacity="0" />

              <!-- Dynamische Luftstrom-Linien -->
              <g stroke="var(--accent)" stroke-width="1.8" stroke-linecap="round" fill="none">
                <path class="airflow-line" style="animation-delay: 0s;" d="M 105 90 Q 100 105 106 118" />
                <path class="airflow-line" style="animation-delay: 0.45s;" d="M 145 96 Q 140 112 146 125" />
                <path class="airflow-line" style="animation-delay: 0.9s;" d="M 275 96 Q 280 112 274 125" />
                <path class="airflow-line" style="animation-delay: 1.35s;" d="M 315 90 Q 320 105 314 118" />
              </g>

              <!-- Schwarzer Zylinder (Ø15 cm, Höhe 25 cm -> Verhältnis 3 : 5) -->
              <ellipse cx="210" cy="8" rx="28" ry="4" fill="#1d1d20" stroke="rgba(255,255,255,0.12)" stroke-width="0.8" />
              <rect x="186" y="7" width="48" height="72" rx="3" fill="url(#cylinderGrad)" stroke="rgba(255,255,255,0.08)" stroke-width="0.8" />
              <rect x="195" y="9" width="4" height="68" fill="rgba(255,255,255,0.05)" rx="2" />
              <ellipse cx="210" cy="79" rx="24" ry="5" fill="#121214" stroke="rgba(255,255,255,0.1)" stroke-width="0.8" />
              <rect x="203" y="79" width="14" height="10" fill="#141416" />

              <!-- Rotierender 3-blättriger Holz-Propeller -->
              <g id="bladesGroup" transform="translate(210, 91)"></g>

              <!-- Zentrale schwarze Kappe -->
              <ellipse cx="210" cy="94" rx="13" ry="5" fill="#1a1a1d" stroke="rgba(255,255,255,0.14)" stroke-width="0.9" />
              <ellipse cx="210" cy="92" rx="7" ry="2.2" fill="#2d2d31" />

              <!-- Dezent zentrierte Beschriftung -->
              <text id="svgStageLabel" x="210" y="138" text-anchor="middle" font-family="Inter, sans-serif" font-size="11.5" font-weight="600" fill="#7c7a72">Aus · Sommer</text>
              <text x="210" y="151" text-anchor="middle" font-family="Inter, sans-serif" font-size="9" font-weight="500" fill="#7c7a72">Ø 15 cm × 25 cm · 3-Blatt Holz</text>
            </svg>
          </div>
        </section>

        <!-- 6. Hauptregler + Geschwindigkeits-Balken -->
        <section class="control-card">
          <div class="control-head">
            <div class="control-left">
              <button id="cardToggle" type="button" class="round-toggle" aria-label="Ventilator umschalten">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.33-6 4Zm0 0c2.67-2 4-4 4-6a4 4 0 0 0-8 0c0 2 1.33 4 4 6Zm0 0c-2.67 2-4 4-4 6a4 4 0 0 0 8 0c0-2-1.33-4-4-6Z" />
                  <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
                </svg>
              </button>
              <div class="title-wrap">
                <div class="control-name" id="controlName">Deckenventilator</div>
                <div id="sliderSubLabel" class="control-sub">Aus · Sommerbetrieb</div>
              </div>
            </div>
            <div class="control-pct-wrap">
              <span id="sliderPercent" class="control-pct">0</span>
              <span class="control-unit">%</span>
            </div>
          </div>

          <div
            id="speedTrack"
            class="speed-track"
            role="slider"
            tabindex="0"
            aria-label="Geschwindigkeit des Deckenventilators"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow="0"
          >
            <div id="speedFill" class="speed-fill">
              <div class="speed-thumb"></div>
            </div>
          </div>
        </section>

        <!-- 7. Fußzeile -->
        <footer class="footer">
          <span>Kacheln tippen: Richtung/Ton · Balken ziehen: Tempo</span>
          <span class="sync-badge" id="syncBadge">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent);">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span id="syncText">Bereit</span>
          </span>
        </footer>
      </div>
    `;

    // 3-blättrigen Holz-Propeller initial erstellen
    const bladesGroup = this.shadowRoot.getElementById("bladesGroup");
    this._bladeEls = [];
    if (bladesGroup) {
      for (let i = 0; i < 3; i++) {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("stroke", "rgba(40, 22, 10, 0.55)");
        path.setAttribute("stroke-width", "0.8");
        bladesGroup.appendChild(path);
        this._bladeEls.push(path);
      }
    }

    this._bindEvents();
  }

  _drawBlades(angleRad) {
    const bladesGroup = this.shadowRoot.getElementById("bladesGroup");
    if (!bladesGroup || !this._bladeEls.length) return;
    const radius = 148;

    const items = BLADE_ANGLES_BASE.map((base, idx) => {
      const a = angleRad + base;
      return { idx, x: Math.cos(a) * radius, depth: Math.sin(a) };
    }).sort((a, b) => a.depth - b.depth);

    items.forEach((item) => {
      const el = this._bladeEls[item.idx];
      const tipX = item.x;
      const yOffset = item.depth * 9.5;
      const thicknessRoot = 4.2 + (item.depth + 1) * 1.1;
      const thicknessTip = 2.6 + (item.depth + 1) * 2.1;
      const midX = tipX * 0.55;
      const midY = yOffset * 0.55;

      const d = [
        `M 0 ${-thicknessRoot * 0.45}`,
        `Q ${midX.toFixed(1)} ${(midY - thicknessTip * 0.65).toFixed(1)} ${tipX.toFixed(1)} ${(yOffset - thicknessTip * 0.4).toFixed(1)}`,
        `Q ${(tipX * 1.03).toFixed(1)} ${yOffset.toFixed(1)} ${tipX.toFixed(1)} ${(yOffset + thicknessTip * 0.6).toFixed(1)}`,
        `Q ${midX.toFixed(1)} ${(midY + thicknessTip * 0.7).toFixed(1)} 0 ${(thicknessRoot * 0.55).toFixed(1)}`,
        "Z",
      ].join(" ");

      el.setAttribute("d", d);
      el.setAttribute(
        "fill",
        item.depth >= 0 ? "url(#woodBladeGrad)" : "url(#woodBladeDarkGrad)"
      );
      el.setAttribute("opacity", (0.78 + (item.depth + 1) * 0.11).toFixed(2));
      bladesGroup.appendChild(el);
    });
  }

  _startAnimation() {
    if (this._rafId !== null) return;
    this._lastFrameTime = performance.now();

    const step = (now) => {
      try {
        const dt = Math.min((now - this._lastFrameTime) / 1000, 0.05);
        this._lastFrameTime = now;

        const stateObj = this._getEntityState();
        const speed = this._getSpeedPercent(stateObj);
        const dir = this._getDirection(stateObj);
        const dirMultiplier = dir === "summer" ? 1 : -1;

        const targetVelocity =
          speed > 0 ? dirMultiplier * (0.9 + (speed / 100) * 10.5) : 0;

        this._currentVelocity +=
          (targetVelocity - this._currentVelocity) * Math.min(1, dt * 3.5);

        if (Math.abs(this._currentVelocity) > 0.005) {
          this._bladeAngle += this._currentVelocity * dt;
          const headerFanSvg = this.shadowRoot.getElementById("headerFanSvg");
          if (headerFanSvg) {
            headerFanSvg.style.transform = `rotate(${
              ((this._bladeAngle * 180) / Math.PI) % 360
            }deg)`;
          }
        }

        this._drawBlades(this._bladeAngle);
      } catch (err) {
        console.error("modern-venti Animation Fehler:", err);
      }

      this._rafId = requestAnimationFrame(step);
    };

    this._rafId = requestAnimationFrame(step);
  }

  _bindEvents() {
    const $ = (id) => this.shadowRoot.getElementById(id);

    $("headerToggle").addEventListener("click", () => this._togglePower());
    $("cardToggle").addEventListener("click", () => this._togglePower());
    $("tileStatusCard").addEventListener("click", () => this._togglePower());

    $("fanStage").addEventListener("click", () => this._togglePower());
    $("fanStage").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this._togglePower();
      }
    });

    $("tileDirectionCard").addEventListener("click", () => this._toggleDirection());
    $("tileSoundCard").addEventListener("click", () => this._toggleSound());

    $("settingsBtn").addEventListener("click", () => {
      this._settingsOpen = !this._settingsOpen;
      $("settingsDrawer").classList.toggle("open", this._settingsOpen);
      $("settingsBtn").classList.toggle("active", this._settingsOpen);
      $("settingsBtn").setAttribute("aria-expanded", String(this._settingsOpen));
    });

    this.shadowRoot.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._setSpeed(Number(btn.dataset.preset));
      });
    });

    this.shadowRoot.querySelectorAll(".color-dot-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._setAccentColor(btn.dataset.color, btn.dataset.colorName, false);
      });
    });

    $("colorPicker").addEventListener("input", (e) => {
      const hex = e.target.value;
      this._setAccentColor(hex, hex.toUpperCase(), true);
    });

    // Flüssiger Pointer/Touch-Slider
    const track = $("speedTrack");
    const calcPct = (clientX) => {
      const rect = track.getBoundingClientRect();
      if (!rect.width) return 0;
      return clamp(Math.round(((clientX - rect.left) / rect.width) * 100), 0, 100);
    };

    const onPointerMove = (e) => {
      if (!this._isDragging) return;
      this._dragPercent = calcPct(e.clientX);
      this._updateView();
    };

    const onPointerUp = (e) => {
      if (!this._isDragging) return;
      this._isDragging = false;
      const finalPct = calcPct(e.clientX);
      this._dragPercent = null;
      if (track.releasePointerCapture) {
        try {
          track.releasePointerCapture(e.pointerId);
        } catch (_) {}
      }
      this._setSpeed(finalPct);
      this._updateView();
    };

    track.addEventListener("pointerdown", (e) => {
      this._isDragging = true;
      this._dragPercent = calcPct(e.clientX);
      if (track.setPointerCapture) {
        try {
          track.setPointerCapture(e.pointerId);
        } catch (_) {}
      }
      this._updateView();
    });

    track.addEventListener("pointermove", onPointerMove);
    track.addEventListener("pointerup", onPointerUp);
    track.addEventListener("pointercancel", onPointerUp);

    track.addEventListener("keydown", (e) => {
      const current = this._getSpeedPercent(this._getEntityState());
      if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        e.preventDefault();
        this._setSpeed(current + 5);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        e.preventDefault();
        this._setSpeed(current - 5);
      }
    });
  }

  _updateView() {
    if (!this._initialized || !this._config) return;
    const $ = (id) => this.shadowRoot.getElementById(id);

    this.toggleAttribute("data-light", this._isLightMode());

    const stateObj = this._getEntityState();
    const isUnavailable =
      !stateObj ||
      stateObj.state === "unavailable" ||
      stateObj.state === "unknown";

    const speed = isUnavailable ? 0 : this._getSpeedPercent(stateObj);
    const isOn = !isUnavailable && speed > 0;
    const dir = this._getDirection(stateObj);
    const isSummer = dir === "summer";
    const soundOn = this._getSoundState();

    const modeLabel = isSummer ? "Sommer" : "Winter";
    const dirName = isSummer ? "Vorwärts" : "Rückwärts";
    const dirHint = isSummer ? "Vorwärts · Kühlt" : "Rückwärts · Wärmt";

    // Dynamische Akzentfarbe & Header-Glow
    const accentRgb = hexToRgbString(this._accentHex);
    this.style.setProperty("--accent", this._accentHex);
    this.style.setProperty("--accent-rgb", accentRgb);
    const glow = isOn ? 0.12 + (speed / 100) * 0.42 : 0.04;
    this.style.setProperty("--glow-intensity", glow.toFixed(2));

    // Titel & Untertitel
    const title =
      this._config.name ||
      (stateObj && stateObj.attributes && stateObj.attributes.friendly_name) ||
      "Deckenventilator";
    $("cardTitle").textContent = title;
    $("cardSubtitle").textContent =
      this._config.subtitle || "Geschwindigkeit, Richtung & Ton";
    $("controlName").textContent = title;

    // Hero Prozent
    $("heroPercent").textContent = String(speed);
    $("heroPercent").style.color = isOn ? "var(--accent)" : "#6e6c65";
    $("sliderPercent").textContent = String(speed);

    // Status-Texte
    if (isUnavailable) {
      $("statusText").textContent = "Nicht erreichbar";
      $("sliderSubLabel").textContent = "Offline";
      $("tileState").textContent = "—";
      $("svgStageLabel").textContent = "Offline";
      $("svgStageLabel").setAttribute("fill", "#7c7a72");
    } else if (!isOn) {
      $("statusText").textContent = "Ausgeschaltet";
      $("sliderSubLabel").textContent = `Aus · ${modeLabel}betrieb`;
      $("tileState").textContent = "Aus";
      $("svgStageLabel").textContent = `Aus · ${modeLabel}`;
      $("svgStageLabel").setAttribute("fill", "#7c7a72");
    } else {
      $("statusText").textContent = `An · ${modeLabel}betrieb`;
      $("sliderSubLabel").textContent = `Ein · ${speed} % · ${dirName}`;
      $("tileState").textContent = "Ein";
      $("svgStageLabel").textContent = `${speed} % · ${modeLabel}`;
      $("svgStageLabel").setAttribute("fill", "#f4f3ef");
    }

    $("tileRpm").textContent = isUnavailable ? "Offline" : getStageLabel(speed);

    // Richtungskachel
    $("tileDirection").textContent = modeLabel;
    $("tileDirectionSub").textContent = dirHint;

    // Tonkachel
    $("tileSound").textContent = soundOn ? "Ein" : "Aus";
    $("tileSoundSub").textContent = soundOn
      ? "Signalton aktiv"
      : "Stummgeschaltet";

    // Ein/Aus-Zustände
    [$("headerToggle"), $("cardToggle"), $("speedTrack")].forEach((el) => {
      el.classList.toggle("is-off", !isOn);
    });
    [$("statusDot"), $("tileDotStatus"), $("tileDotDirection")].forEach(
      (dot) => {
        dot.classList.toggle("is-off", !isOn);
      }
    );
    $("tileDotSound").classList.toggle("is-off", !soundOn);

    // Geschwindigkeits-Balken
    const fill = $("speedFill");
    fill.style.opacity = isOn ? "1" : "0";
    fill.style.width = isOn ? `${Math.max(speed, 4.5)}%` : "0%";
    $("speedTrack").setAttribute("aria-valuenow", String(speed));

    // Bühne & Luftstrom
    const stage = $("fanStage");
    stage.classList.toggle("running", isOn);
    stage.classList.toggle("summer", isSummer);
    stage.classList.toggle("winter", !isSummer);
    const flowDuration = isOn ? Math.max(0.55, 2.4 - (speed / 100) * 1.8) : 2.4;
    stage.style.setProperty("--flow-duration", `${flowDuration.toFixed(2)}s`);
    $("ambientGlow").setAttribute(
      "opacity",
      isOn ? (0.3 + (speed / 100) * 0.7).toFixed(2) : "0"
    );

    // Aktive Preset-Taste markieren
    this.shadowRoot.querySelectorAll(".preset-btn").forEach((btn) => {
      const pVal = Number(btn.dataset.preset);
      const match = pVal === 0 ? !isOn : isOn && Math.abs(speed - pVal) <= 3;
      btn.classList.toggle("active", match);
    });

    // Aktive Kartenfarbe markieren
    this.shadowRoot.querySelectorAll(".color-dot-btn").forEach((btn) => {
      btn.classList.toggle(
        "active",
        !this._isCustomColor &&
          btn.dataset.color.toLowerCase() === this._accentHex.toLowerCase()
      );
    });
    $("pipetteLabel").classList.toggle("active", this._isCustomColor);
    $("colorLabel").textContent = this._accentName;
    if ($("colorPicker").value.toLowerCase() !== this._accentHex.toLowerCase()) {
      $("colorPicker").value = this._accentHex;
    }

    // Sync-Badge
    $("syncText").textContent = isUnavailable ? "Offline" : "Synchron";
  }
}

class ModernVentiEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = null;
    this._built = false;
  }

  set hass(hass) {
    this._hass = hass;
  }

  setConfig(config) {
    this._config = { ...config };
    this._build();
    this._sync();
  }

  _emit(patch) {
    this._config = { ...this._config, ...patch };
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: this._config } }));
  }

  _build() {
    if (this._built) return;
    this.shadowRoot.innerHTML = `
      <style>
        .w { display: flex; flex-direction: column; gap: 10px; }
        .r { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 0.85rem; }
        input[type=text] {
          width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 10px;
          border: 1px solid var(--divider-color, #cbd5e1);
          background: var(--card-background-color, #ffffff);
          color: var(--primary-text-color, #111827); font-size: 0.88rem;
        }
        .h { font-size: 0.74rem; color: var(--secondary-text-color, #6b7280); }
      </style>
      <div class="w">
        <input id="entity" type="text" placeholder="Entitaet: fan.deckenventilator">
        <input id="sound_entity" type="text" placeholder="Ton-Entitaet (optional): switch.deckenventilator_ton">
        <input id="name" type="text" placeholder="Titel">
        <input id="subtitle" type="text" placeholder="Untertitel">
        <input id="presets" type="text" placeholder="Schnellwahl, z.B. 0, 25, 55, 100">
        <input id="accent_color" type="text" placeholder="Akzentfarbe, z.B. #38bdf8">
        <div class="h">Leere Felder werden nicht gespeichert.</div>
      </div>
    `;
    this._built = true;

    const bind = (id, key, parse) => {
      const el = this.shadowRoot.getElementById(id);
      el.addEventListener("change", () => {
        const raw = el.value.trim();
        if (!raw) {
          const next = { ...this._config };
          delete next[key];
          this._config = next;
          this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: this._config } }));
          return;
        }
        this._emit({ [key]: parse ? parse(raw) : raw });
      });
    };

    bind("entity", "entity");
    bind("sound_entity", "sound_entity");
    bind("name", "name");
    bind("subtitle", "subtitle");
    bind("accent_color", "accent_color");
    bind("presets", "presets", (raw) =>
      raw.split(",").map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n))
    );
  }

  _sync() {
    if (!this._built || !this._config) return;
    const set = (id, val) => {
      const el = this.shadowRoot.getElementById(id);
      if (el) el.value = val == null ? "" : String(val);
    };
    set("entity", this._config.entity);
    set("sound_entity", this._config.sound_entity);
    set("name", this._config.name);
    set("subtitle", this._config.subtitle);
    set("accent_color", this._config.accent_color);
    set(
      "presets",
      Array.isArray(this._config.presets) ? this._config.presets.join(", ") : this._config.presets
    );
  }
}

if (!customElements.get("modern-venti-editor")) {
  customElements.define("modern-venti-editor", ModernVentiEditor);
}
if (!customElements.get("modern-venti")) {
  customElements.define("modern-venti", ModernVentiCard);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type: "modern-venti",
  name: "Modern Venti Card",
  description:
    "Moderner Deckenventilator-Schalter mit schwarzem Zylinder, 3-blättrigem Holz-Propeller, Sommer-/Winter-Umschaltung, Ton-Schalter und freier Kartenfarbe.",
  preview: true,
});
