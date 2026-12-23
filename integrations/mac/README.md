# Startsymbol für deinen Mac

Ein Klick auf **„LearnHarness (Hermes)“** im Dock:

1. holt den neuesten Stand von GitHub (`git pull`, im Hintergrund)
2. installiert neue Abhängigkeiten, nur wenn sie sich geändert haben
3. öffnet den Tunnel zu Hermes auf deinem Server (verbindet sich bei
   Netzabbrüchen neu)
4. startet LearnHarness

**Beenden mit Cmd+Q**: das schließt auch den Tunnel. Ein zweiter Klick,
während LearnHarness läuft, meldet nur „LearnHarness läuft schon“.

## Einmal einrichten

Im Terminal (einmalig; `root@<server-ip>` = dein SSH-Login zum Hermes-Server):

```bash
~/LearningHarness/integrations/mac/install-launcher.sh root@<server-ip>
```

Als `<server-ip>` die **Tailscale-Adresse** des Servers nehmen (`tailscale status`),
nicht die öffentliche IP. Alle anderen Verbindungen vom Mac zum Server laufen
über Tailscale; mit zwei Adressen bricht bei einer Änderung nur ein Teil, und
SSH müsste aus dem Internet erreichbar bleiben. Schon eingerichtet? Dann reicht
es, `LH_HERMES_SSH` in `~/.config/learnharness/launcher.env` zu ändern.

Das Skript prüft die SSH-Verbindung (muss ohne Passwort gehen), merkt sich
Ordner, Server und den Pfad zu `node`/`npm`
(`~/.config/learnharness/launcher.env`) und legt das Symbol in
`~/Applications` an. Danach das Symbol ins Dock ziehen.

Läuft Hermes auf diesem Mac, das Argument weglassen.

## Gut zu wissen

- Läuft als fertig gebaute Version. Nur wenn sich der Code geändert hat, baut
  das Startsymbol sie neu (`app-build.sh`); dieser Start dauert ein bis zwei
  Minuten länger. Klappt das Bauen nicht, startet LearnHarness im langsameren
  Entwicklungsmodus.
- Die App ist nur auf diesem Mac erreichbar (`127.0.0.1`), nicht im WLAN.
- Lern-Daten liegen in `data/` im Repo, Fenster-Einstellungen im Profil
  `LearnHarness-dev`, getrennt von der installierten Original-App.
- Tests: `integrations/mac/test-app-build.sh` und
  `integrations/mac/test-start-learnharness.sh` (nur Wegwerf-Ordner).
- Ohne Internet startet die vorhandene Version; ohne Server-Verbindung startet
  LearnHarness trotzdem (dann eben ohne Hermes-Modelle).
- Probleme? Log: `~/Library/Logs/LearnHarness-launcher.log`
- Code-Ordner nicht in Google Drive legen (tausende Dateien, Konflikte mit
  Git) – GitHub ist der Weg für Updates, Drive nur für deine Notizen.

## Fach-Unterlagen aus iCloud für Hermes

Hermes läuft auf dem Server und sieht iCloud nicht, aber Google Drive. Das
Startsymbol kopiert deshalb neue oder geänderte Dateien eines Fach-Ordners
aus iCloud nach `<Brain>/LearnHarness/Faecher/<Fach>/Originale/` (Google
Drive) — beim Start und alle 15 Minuten, solange LearnHarness offen ist.
Hermes macht daraus Text in `Folien/` bzw. `Klausuren/`, den die
Fach-Überprüfung liest. Es wird nie etwas gelöscht; ausgelagerte
iCloud-Dateien holt das Skript vorher auf den Mac.

Einmalig pro Fach (Pfad: Ordner im Finder auswählen, ⌥ + Rechtsklick →
„als Pfadname kopieren“):

```bash
~/LearningHarness/integrations/mac/subject-sync.sh add "IntSec" "/Pfad/zum/iCloud/IntSec"
```

Prüfen bzw. sofort kopieren:

```bash
~/LearningHarness/integrations/mac/subject-sync.sh list
```
```bash
~/LearningHarness/integrations/mac/subject-sync.sh once
```

## Backup der LearnHarness-Daten

`data/` (Chats, Graph, Fächer, Lernzeit) liegt sonst nur auf dieser Platte.
`backup-data.sh` packt jeden Abend um 21:15 `data/` und
`~/.config/learnharness` nach Google Drive:
`Meine Ablage/Backups/LearnHarness/learnharness-JJJJ-MM-TT.tar.gz`
(eins pro Tag, 30 Tage lang). Schläft der Mac um 21:15, läuft es nach dem
Aufwachen. Der Ordner `Backups/LearnHarness` wird vom Server-Backup angelegt;
fehlt er, bricht das Skript mit einer Meldung ab, statt einen zweiten
anzulegen. Der Server-Fehlermelder schreibt per Telegram, wenn drei Tage lang
kein neues Backup in Drive ankam.

Einmal einrichten:

```bash
~/LearningHarness/integrations/mac/install-backup.sh
```

Log: `~/Library/Logs/learnharness-backup.log`. Zurückholen: LearnHarness
schließen, Archiv aus Drive holen, dann
`tar -xzf learnharness-….tar.gz -C ~/LearningHarness data` (nur `data/`;
die Einstellungen liegen im Archiv unter `learnharness/` und gehören nach
`~/.config/`). Tests:
`integrations/mac/test-backup-data.sh`.
