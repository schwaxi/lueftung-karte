# Lüftung-Karte

Komfortlüftung mit Wärmetauscher (z. B. Zehnder/Wernig ComfoAir über ESPHome): Schema mit Außen-, Zu-, Ab- und Fortluft, Ventilatoren und Bypass, Wärmerückgewinnung, Lüftungsstufen, Sonderbetrieb (Stoßlüften / Party / Abwesend mit Restzeit) und Filter mit Rücksetzen.

![Lüftung-Karte](images/lueftung-karte.png)

## Installation

### Über den Marketplace (Home Assistant 2026.11 und neuer)

1. **Einstellungen** → **Marketplace** → **Aus Link hinzufügen**.
2. Die Adresse dieses Repositorys eintragen, Kategorie **Dashboard**.
3. **Lüftung-Karte** installieren. Die Ressource wird dabei automatisch eingetragen.

### Über HACS (ältere Versionen)

**HACS** → ⋮ → **Benutzerdefinierte Repositories** → Adresse dieses Repositorys, Typ **Dashboard** → installieren.

### Manuell

`lueftung-karte.js` nach `/config/www/` kopieren und unter **Einstellungen** → **Dashboards** → ⋮ → **Ressourcen**
als JavaScript-Modul `/local/lueftung-karte.js` eintragen.

## Verwendung

```yaml
type: custom:lueftung-karte
klima: climate.comfoair
```

Beim Hinzufügen über die Kartenauswahl werden die Entitäten der
[esphome-comfoair](https://github.com/wichers/esphome-comfoair)-Komponente automatisch gesucht.

## Konfiguration

```yaml
type: custom:lueftung-karte
titel: Lüftung
klima: climate.comfoair                        # Pflicht: fan_mode = Lüftungsstufe
aussen: sensor.comfoair_outside_air_temperature
zuluft: sensor.comfoair_supply_air_temperature
abluft: sensor.comfoair_return_air_temperature
fortluft: sensor.comfoair_exhaust_air_temperature
zuluft_ventilator: sensor.comfoair_intake_fan_speed      # %
abluft_ventilator: sensor.comfoair_exhaust_fan_speed     # %
zuluft_drehzahl: sensor.comfoair_intake_fan_speed_rpm
abluft_drehzahl: sensor.comfoair_exhaust_fan_speed_rpm
bypass: sensor.comfoair_bypass_valve                     # %
sommer: binary_sensor.comfoair_summer_mode
frostschutz: binary_sensor.comfoair_frost_protection_active
vorheizung: binary_sensor.comfoair_preheating_state
stufen: [quiet, low, medium, high]            # angezeigte Stufen (fan_mode-Werte), auch auto
filter_stunden: sensor.comfoair_filter_hours
filter_wochen: sensor.comfoair_filter_warning_weeks      # oder filter_intervall: 2688 (Stunden)
filter_status: sensor.comfoair_filter_status             # "Ok" / "Full"
filter_reset: button.comfoair_reset_filter               # mit Rückfrage
# Sonderbetrieb (optional)
modus: input_select.luftung_sonderbetrieb_modus          # Aus / Stoßlüften / Party / Abwesend
timer: timer.luftung_sonderbetrieb
start_skript: script.lueftung_sonderbetrieb_starten      # bekommt das Feld "modus"
ende_skript: script.lueftung_sonderbetrieb_beenden
vorher: input_text.luftung_stufe_vor_sonderbetrieb       # zeigt "danach: …"
stoss_dauer: input_number.stosslueften_timer             # Minuten
party_dauer: input_number.luftung_party_dauer            # Stunden
abwesend_dauer: input_number.luftung_abwesend_dauer      # Tage
```

### Bedienung

- **Stufen A / 1 / 2 / 3**: setzen die Lüfterstufe. Läuft gerade ein Sonderbetrieb, wird er dabei beendet.
- **Stoßlüften / Party / Abwesend**: Tippen startet den Modus mit der darunter eingestellten Dauer (− / +).
  Während er läuft, zeigt die Kachel die Restzeit; nochmal tippen beendet ihn vorzeitig.
- **Filter gewechselt**: zweimal tippen (Rückfrage), dann wird der Filterzähler der Anlage zurückgesetzt.
- Werte und Symbole öffnen per Tippen den Verlauf der jeweiligen Entität.

### Sonderbetrieb in Home Assistant

Die Karte steuert den Sonderbetrieb nicht selbst, sondern ruft zwei Skripte auf. So läuft er auch ohne
geöffnetes Dashboard weiter und übersteht einen Neustart. Benötigt werden:

- ein `timer` mit `restore: true`,
- ein `input_select` mit den Optionen `Aus`, `Stoßlüften`, `Party`, `Abwesend`,
- ein `input_text`, in dem die Stufe vor dem Sonderbetrieb gemerkt wird,
- je Modus ein `input_number` für die Dauer,
- ein Start-Skript (Feld `modus`: Stufe merken, Modus setzen, Lüfterstufe setzen, Timer starten),
- ein Ende-Skript (Timer stoppen, gemerkte Stufe setzen, Modus auf `Aus`),
- eine Automation, die beim Ereignis `timer.finished` das Ende-Skript aufruft.

## Lizenz

MIT
