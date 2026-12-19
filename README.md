# Modern Venti Card für Home Assistant

Eine moderne, eigenständige Lovelace Custom Card (reines JavaScript Web Component, **keine externen Abhängigkeiten**) zur Steuerung von **Deckenventilatoren** mit Geschwindigkeit, Sommer-/Winter-Umschaltung und Signalton.

![Modern Venti Card – dunkles Design](modern-venti-dunkel.png)

## Highlights

- **Dynamischer Header-Farbverlauf**: Der weiche Schein oben links hinter dem Ventilator-Icon und dem Titel passt sich der gewählten Kartenfarbe an und skaliert mit der Geschwindigkeit.
- **Animierte Ventilator-Grafik**: Schwarzer Decken-Zylinder mit perspektivisch animiertem **3-blättrigem Holz-Propeller** und dynamischen Luftstrom-Linien (nach unten im Sommer, nach oben im Winter).
- **Schnellwahl-Leiste**: `Aus`, `25 %`, `55 %`, `100 %` (frei über YAML konfigurierbar).
- **Drei interaktive Kacheln**:
  - **Status**: Ein-/Ausschalten und Anzeige der aktuellen Stufe
  - **Richtung**: Direktes Umschalten zwischen **Sommer** (Vorwärts / Kühlt) und **Winter** (Rückwärts / Wärmt)
  - **Ton**: Signalton ein- oder ausschalten (nutzt optional eine eigene Home Assistant Entität wie `switch.*` oder `input_boolean.*`)
- **Einstellungs-Menü (Kartenfarbe)**:
  - **4 Schnellwahl-Punkte**: Rot, Blau, Grün, Bernstein
  - **Pipette**: Freie Farbwahl für Akzente, Slider, Punkte und Header-Glow
  - Speichert die gewählte Farbe pro Entität automatisch im Browser (`localStorage`)
- **Hell- und Dunkelmodus**: Die Karte folgt dem Theme von Home Assistant (`hass.themes.darkMode`).
- **Flüssiger Touch- & Maus-Slider** sowie Tastatursteuerung.

## Installation

### Über HACS (Benutzerdefiniertes Repository)

1. Öffne **HACS** → **Frontend** → Menü (⋮) → **Benutzerdefinierte Repositories**
2. Repository-URL eintragen: `https://github.com/timo-reuter/modern-venti`
3. Kategorie **Lovelace** wählen und hinzufügen
4. Die Karte installieren und Home Assistant neu laden

### Manuell

1. `modern-venti.js` nach `config/www/` kopieren
2. In Home Assistant unter **Einstellungen → Dashboards → Ressourcen** hinzufügen:
   `/local/modern-venti.js` (Typ: JavaScript-Modul)

## Konfiguration

```yaml
type: custom:modern-venti
entity: fan.deckenventilator
sound_entity: switch.deckenventilator_ton # optional
name: Deckenventilator
subtitle: Geschwindigkeit, Richtung & Ton
presets:
  - 0
  - 25
  - 55
  - 100
accent_color: "#38bdf8"
```

| Option | Typ | Beschreibung |
| --- | --- | --- |
| `entity` | string | **Pflicht** – Ventilator-Entität (`fan.*`) |
| `sound_entity` | string | Optional – Entität für den Signalton (`switch.*`, `input_boolean.*`) |
| `name` | string | Titel der Karte |
| `subtitle` | string | Untertitel der Karte |
| `presets` | list | Schnellwahl-Stufen in Prozent |
| `accent_color` | string | Akzentfarbe als Hex-Wert |

## Lizenz

MIT – siehe [LICENSE](LICENSE)
