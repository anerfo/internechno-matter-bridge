# Intertechno ITGW-433 → Matter Bridge

Diese Bridge stellt Intertechno-Funksteckdosen und -schalter, die am
ITGW-433-LAN-Gateway angelernt sind, als Matter-Geräte bereit. Home Assistant
(oder Apple Home, Google Home, Alexa) kann die Geräte dann über Matter
einbinden. Eine kleine Weboberfläche dient zur Einrichtung, Gateway-Suche und
Statusanzeige.

## Aufbau

```
Browser ── HTTP :8080 ──► Weboberfläche (Konfiguration / Status)
Matter-Controller ──────► Matter-Bridge (Node.js / matter.js)
                              │ UDP :49880
                              ▼
                       Intertechno ITGW-433
                              │ 433 MHz
                              ▼
                    Funksteckdosen / -schalter
```

Das Gateway wird direkt per UDP angesprochen. Es ist kein zusätzlicher
433-MHz-Sender und keine Cloud nötig.

## Voraussetzungen

- ITGW-433 im selben Netzwerk wie die Bridge, mit fester IP bzw.
  DHCP-Reservierung
- Node.js >= 22.13 (getestet mit Node 26)
- Home Assistant mit Matter-Integration und Matter-Server-Add-on
- mDNS im Netzwerk (für die Matter-Kommissionierung)

## Schnellstart

```bash
cd intertechno-matter-bridge
npm install
npm start
```

Beim ersten Start wird eine `config.yaml` mit Standardwerten angelegt. Danach
die Weboberfläche öffnen:

```
http://<IP-des-Hosts>:8080
```

Dort Gateway suchen bzw. IP eintragen, Geräte anlegen, speichern und die
Bridge neu starten.

## Gateway automatisch suchen

Das ITGW-433 (bzw. die kompatiblen Brematic-/HCGW-Gateways) hat ein eigenes
Discovery-Kommando. Die Bridge durchsucht die lokalen `/24`-Netze:

1. An jede Adresse wird `SEARCH HCGW` per UDP an Port `49880` gesendet.
2. Kompatible Gateways antworten mit
   `HCGW:VC:...;MC:...;FW:...;IP:...;;`.
3. Nur antwortende Gateways erscheinen als Kandidaten; die Antwortdetails
   (Hersteller, Modell, Firmware) werden in der Weboberfläche angezeigt.
4. Ein Klick auf **Übernehmen** trägt die IP ein. Gespeichert wird erst mit
   **Konfiguration speichern**.

Bei fehlender Gateway-IP startet die Suche automatisch. Alternativ kann in der
Konfiguration ein eigenes `discovery.cidr` angegeben werden. Die Suche sendet
keine Schaltbefehle; das passiert nur, wenn du in der Statusseite **ON/OFF**
testest.

## Weboberfläche

- **Status:** Bridge-, Gateway- und Matter-Status, Pairing-Code, Geräte mit
  ON/OFF-Test, Ereignisprotokoll
- **Konfiguration:** Gateway, Matter, Weboberfläche, Netzwerksuche und Geräte
- **Bridge neu starten:** Übernimmt gespeicherte Änderungen ohne Neustart des
  Containers
- Optionaler Basic-Auth-Schutz über `web.username` / `web.password`

Änderungen an `web.bind` oder `web.port` benötigen einen Neustart des
Containers/Prozesses. Änderungen am `matter.storagePath` werden erst nach
einem Prozessneustart wirksam.

## Konfiguration

`config.yaml` wird von der Weboberfläche geschrieben. Manuell sieht sie so aus:

```yaml
gateway:
  host: 192.168.178.50   # leer = automatische Suche
  port: 49880
  ackTimeoutMs: 750      # wie lange auf die Gateway-Antwort gewartet wird
  repeat: 2              # Funkbefehl mehrfach senden (1-10)
  gapMs: 120             # Pause zwischen den Wiederholungen
  systemCode: itgw       # Hauscode für Self-Learning-Geräte (1-5 Zeichen)
  wakeBeforeSend: true   # vor jedem Befehl per Discovery aufwecken/prüfen

matter:
  id: intertechno-itgw-433-bridge
  port: 5540
  passcode: 20202021     # vor dem ersten Pairing ändern
  discriminator: 3840
  storagePath: ./data

web:
  bind: 0.0.0.0
  port: 8080
  # username: admin
  # password: change-me

discovery:
  # cidr: 192.168.178.0/24
  timeoutMs: 350

devices:
  - id: wohnzimmer-licht
    name: Wohnzimmer Licht
    type: light          # light | socket
    code: A1             # A1..P16, wie am Gateway angelernt
  - id: gartensteckdose
    name: Gartensteckdose
    type: socket
    code: B2
```

Die `id` muss eindeutig und stabil bleiben. Sie bestimmt den Matter-Endpoint
und sollte nach dem Pairing nicht mehr geändert werden. Die Bridge kann auch
ohne Gateway/Geräte starten; dann läuft nur die Weboberfläche.

## Gateway ohne Matter testen

```bash
npm run send -- A1 on
npm run send -- A1 off
```

Das sendet das Intertechno-Ein/Aus-Telegramm für Code A1. Bitte ein Gerät
verwenden, bei dem ein versehentliches Schalten unkritisch ist. Alternativ
den ON/OFF-Test in der Statusseite verwenden.

## Starten

```bash
npm start
```

Beim ersten Start wird ein Matter-QR-Code und ein manueller Pairing-Code im
Terminal ausgegeben. Der Pairing-Code steht auch in der Weboberfläche.

## In Home Assistant einbinden

1. Sicherstellen, dass das Matter-Server-Add-on installiert und gestartet ist.
2. **Einstellungen → Geräte & Dienste → Integration hinzufügen → Matter**.
3. **Einrichtungscode eingeben** wählen und den manuellen Pairing-Code aus der
   Weboberfläche eingeben (oder den QR-Code öffnen/scannen).
4. Die Bridge erscheint als ein Matter-Gerät mit den konfigurierten
   Steckdosen/Lichtern als Untergeräte.

Die Bridge muss während des Pairings laufen. Nach dem Pairing speichert
Matter die Verbindung in `./data`; ein Neustart der Bridge ist unproblematisch.

## Self-Learning-Empfänger anlernen

Neuere Intertechno-Empfänger (selbstlernend, 26-Bit-Code) reagieren nicht auf
die klassischen A1–P16-Befehle. Für sie gibt es das zweite Protokoll mit einem
gemeinsamen `gateway.systemCode` (Standard `itgw`) und einer Modulnummer 1–16
pro Gerät.

1. Gerät in der Weboberfläche auf `Self-Learning (1-16)` stellen und eine
   Modulnummer vergeben (`code: "1"`, `"2"`, …). Speichern und die Bridge neu
   starten.
2. Die Steckdose in den Anlernmodus bringen (Taste halten, bis sie blinkt).
3. In der Statusseite beim Gerät **Anlernen** klicken. Die Bridge sendet 30 s
   lang den Anlernrahmen.
4. Danach sollte die Steckdose auf ON/OFF der Bridge reagieren.

Der Systemcode wird nur zum Anlernen und Schalten verwendet; alle
Self-Learning-Geräte können denselben Systemcode mit unterschiedlichen
Modulnummern nutzen. Ein bereits vorhandener Code aus der Intertechno-App kann
in `gateway.systemCode` eingetragen werden, wenn er bekannt ist.

## Wichtige Einschränkungen

- **Keine Rückmeldung:** Das ITGW-433 sendet nur in Richtung 433 MHz. Es gibt
  keine Zustandsrückmeldung. Home Assistant zeigt den zuletzt von der Bridge
  gesendeten Zustand. Wird ein Gerät zusätzlich mit einer Fernbedienung
  geschaltet, kann die Anzeige abweichen.
- **Zuverlässiges Schalten:** Die Bridge sendet Funkbefehle grundsätzlich
  nacheinander und wiederholt jeden Befehl (`gateway.repeat`, Standard 2) mit
  einer kurzen Pause (`gateway.gapMs`, Standard 120 ms). Zusätzlich wird jeder
  empfangene Matter-Befehl übertragen, auch wenn der gemeldete Zustand bereits
  passt. So lässt sich ein im Funkweg verlorener Befehl einfach erneut senden;
  bei Bedarf `repeat` erhöhen (z. B. auf 3) und `gapMs` beibehalten.
- **Zwei Funkprotokolle:** Klassische Empfänger nutzen A1–P16 (`protocol:
  classic`). Selbstlernende 26-Bit-Empfänger nutzen `protocol: selflearning`
  mit Modul 1–16 und dem gemeinsamen `gateway.systemCode`; siehe Abschnitt
  „Self-Learning-Empfänger anlernen“.
- **Nur Ein/Aus:** Dimmen wird nicht unterstützt. Für Rollläden (z. B. CMR-500)
  sind `UP`/`DOWN` zwar technisch vorhanden, aber ohne Positionsrückmeldung und
  ohne dokumentierten Stop-Code. Ein `shutter`-Gerätetyp ist deshalb noch nicht
  enthalten.
- **Test-Vendor-ID:** `vendorId: 65521` (`0xFFF1`) ist die Matter-Test-Vendor-ID.
  Für den privaten Betrieb ist das üblich; eine zertifizierte Produkt-Vendor-ID
  ist damit nicht verbunden.
- **Passcode ändern:** Der Beispiel-Passcode `20202021` ist öffentlich bekannt.
  Vor dem ersten Pairing in der Weboberfläche ändern.
- **Weboberfläche ohne Auth:** Standardmäßig ist die Weboberfläche ohne
  Passwort erreichbar. Für ein gemeinsam genutztes Netzwerk Basic Auth über
  `web.username` / `web.password` aktivieren.
- **Ein Gateway pro Bridge:** Die Konfiguration ist auf ein Gateway ausgelegt.
  Mehrere Gateways lassen sich über mehrere Bridge-Instanzen mit jeweils
  eigenem `matter.id`, Port und `storagePath` betreiben.

## Firewall / Netzwerk

- Ausgehend: UDP zu `gateway.host:49880`
- Eingehend/ausgehend: UDP 5540 (Matter)
- Eingehend: TCP 8080 (Weboberfläche)
- mDNS: UDP 5353, Multicast `224.0.0.251` / `ff02::fb`

Bei Docker muss die Bridge mit `network_mode: host` laufen, sonst funktioniert
die Matter-Kommissionierung über mDNS in der Regel nicht.

## Dauerbetrieb mit systemd

```ini
[Unit]
Description=Intertechno ITGW-433 Matter Bridge
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=andi
WorkingDirectory=/home/andi/experiments/gpx-creator/intertechno-matter-bridge
ExecStart=/usr/bin/npm start
Restart=always

[Install]
WantedBy=multi-user.target
```

Alternativ bauen und direkt starten:

```bash
npm run build
node dist/run.js config.yaml
```

Die Weboberfläche läuft dann unter `http://<host>:8080`.

## Docker

```bash
docker compose up -d --build
```

Danach `http://<IP-des-Hosts>:8080` öffnen. Beim ersten Start legt die Bridge
`./config/config.yaml` an; die Datei bleibt über Container-Neustarts erhalten.
Die Matter-Daten liegen in `./data`.

`compose.yaml` verwendet `network_mode: host`, damit Matter per mDNS gefunden
wird und die Gateway-Suche das echte LAN sieht. Die Weboberfläche ist dadurch
ohne zusätzliches Port-Mapping erreichbar.

## Fehlersuche

- **Gateway nicht gefunden:** IP manuell eintragen, `discovery.cidr` prüfen
  oder sicherstellen, dass die Bridge im selben Netzwerk läuft. Bei Docker
  `network_mode: host` verwenden.
- **Keine Gateway-Bestätigung:** Das Gateway antwortet nicht immer auf leere
  Probes. Ein ON/OFF-Test in der Statusseite zeigt, ob der Befehl ankommt.
- **Matter-Pairing scheitert:** Prüfen, ob die Bridge im Status einen manuellen
  Pairing-Code zeigt, ob UDP 5540 erreichbar ist und ob mDNS zwischen Bridge
  und Home Assistant funktioniert.
- **Nach Änderungen:** In der Weboberfläche speichern und **Bridge neu starten**
  klicken. Bereits gepairte Endpoints bleiben in `./data` gespeichert; die
  `id` eines Geräts nicht wiederverwenden.
- **Kompletter Reset:** Bridge stoppen, `./data` löschen, neu starten und erneut
  pairen.
