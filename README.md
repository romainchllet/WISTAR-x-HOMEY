# Wistar Shutters for Homey Pro

*[Version française plus bas](#version-française)*

Homey Pro app that controls **Wistar 433 MHz rolling code roller shutters** (remotes WSRE901 / Saray Roll, WSRE1101N...) **without changing the motor and without extra hardware**. Homey becomes one more remote: the motor learns it next to your original remote, which keeps working (a Wistar motor stores up to 15 remotes).

- Up / Stop / Down, Homey flows, voice assistants
- **Position in %** (time based), self-correcting at each full open / close
- **Last transmission** line on the device, for troubleshooting
- A small tool to **decode your own remote** from a Homey developer tools recording

> Status: community project, tested on **one** shutter (Saray Roll WSRE901 remote, large patio door). Other Wistar variants may need a different profile or settings. No warranty: you use it at your own risk. Feedback welcome!

## Why it works when "rolling code is impossible on Homey"

The rolling code of these remotes is **not encrypted**: an 8-bit counter sent in clear, protected by a CRC-8. The app does not copy your remote: it creates **its own remote** (own address, own counter) and pairs it with the motor using the official "copy" procedure of the Wistar manual.

Three things were needed on Homey, found by recording a real WSRE901 remote:

1. **Remote type byte** `X` in the frame (0x00 on WSRE1101N, 0x01 on WSRE901), included in the CRC.
2. **Counter direction**: +1 per press on WSRE901, -1 on WSRE1101N.
3. **Long press**: on the tested motor a short press only makes a small step; Up / Down must send a long press. And Homey's radio cannot leave more than 32.7 ms of silence between frames, so every frame gets its own short wake-up signal, otherwise the motor only sees the first one.

## Requirements

- Homey Pro (2023 or later, 433 MHz radio)
- A computer with Node.js 22+ (the macOS installer can download it for you)
- Your original Wistar remote (needed to pair)

## Install

First download the app: green **Code** button > **Download ZIP**, then unzip it.

**macOS**: double-click `install-macos.command` in the unzipped folder. The first time, macOS may block it: right click > Open (or System Settings > Privacy & Security > Open anyway). It logs you in to Homey, lets you choose your Homey and installs the app.

**Windows / Linux / manual**:
```
npm install --global homey
homey login
homey select
cd path/to/this/folder
homey app install
```

## Pair a shutter

Open the pairing screen **first**: the motor only waits a few seconds.

1. Homey app: **+ > New device > Wistar Shutters > Wistar roller shutter**. Keep **WSRE901** selected unless your remote counter goes down (see the tool below).
2. Stand near the shutter.
3. On the **original remote**: **UP and DOWN at the same time** (really together).
4. Within 10 s: **STOP 8 times**. The shutter moves back and forth.
5. Right away, tap **Send pairing**. The shutter moves back and forth again: paired.
6. Continue, choose the room.

Then **time one full opening and one full closing** with a stopwatch (from when the shutter starts moving) and enter them in the device settings, **Position** group. Defaults (22.6 s / 20.9 s) come from a large patio door shutter.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Wake-up signal length | 58 | maximum Homey's radio allows |
| Wake-up before every frame | on | needed on the tested WSRE901 motor |
| Frames for Up / Down | 15 | ~2.2 s press; increase if the shutter only makes a small step |
| Frames for Stop | 4 | keep short: a long STOP = favourite position |
| Full opening / closing time | 22.6 / 20.9 s | measure yours |

## Limitations

- One-way radio: the motor never reports back. The position is **estimated**; using the original remote makes Homey lose track until the next full open / close.
- The Up / Down press lasts about 2.2 s and a STOP can only be sent after it: the smallest move is about 10 % of the travel. A position closer than that overshoots a little (the slider then shows the real estimate).
- Pairing uses one of the 15 remote slots of the motor.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No back and forth when pairing | UP and DOWN were not pressed exactly together. Retry steps 3 to 5, closer to the shutter. Try wake-up "None". |
| Only one command works, then nothing | Wrong counter direction: remove the device and pair again with the other remote type. |
| Small step instead of full travel | Increase **Frames for Up / Down** (and keep "wake-up before every frame" on). |
| STOP sends the shutter somewhere else | STOP too long (favourite position): lower **Frames for Stop**. |

The **Last transmission** line shows what was sent: command, counter, number of frames, real radio durations and estimated position.

## Decode your own remote

1. Open [tools.developer.homey.app/tools/signals](https://tools.developer.homey.app/tools/signals), choose your Homey, 433 MHz, **Record**.
2. Short press DOWN, wait 2 s, short press STOP, wait 2 s, short press UP. Stop and download the `.vcd` file.
3. `node tools/decode-vcd.js recording.vcd`

It prints the remote type, the last address byte and the counter direction, so you know which profile to choose. **Do not post your remote address publicly.**

## Protocol

- OOK 433.92 MHz, Manchester, half symbol ~405 µs (bit 1 = carrier then silence)
- Press = preamble (~180 ms) + 4 ms silence + frames
- Frame = start bit + 8 bytes `K, K^X, K^C, K^A0, K^A1, K^A2, N^C, K`, K = CRC-8/SMBUS of `X, C, A0, A1, A2, N^C`
- C: UP 0x80, STOP 0x40, DOWN 0x20, UP+DOWN 0xA0
- WSRE901: X = 0x01, address ends with 0x00, counter +1, 8 frames per short press, at least 65 ms between frames
- WSRE1101N: X = 0x00, address ends with 0xFF, counter -1, frames 6.19 ms apart

## Credits and licence

Protocol first decoded by **bricodx** in [wistar-volet-mqtt](https://github.com/bricodx/wistar-volet-mqtt) (ESP32 + CC1101, MIT). This app ports it to Homey and adds the WSRE901 variant. MIT licence.

---

## Version française

App Homey Pro qui pilote les **volets roulants Wistar 433 MHz à code tournant** (télécommandes WSRE901 / Saray Roll, WSRE1101N...) **sans changer le moteur ni ajouter de matériel**. Homey devient une télécommande de plus : le moteur l'apprend à côté de ta télécommande d'origine, qui continue de marcher (un moteur Wistar retient jusqu'à 15 télécommandes).

- Monter / Stop / Descendre, Flows, assistants vocaux
- **Position en %** (au chronomètre), recalée à chaque ouverture ou fermeture complète
- Ligne **Dernier envoi** sur l'appareil, pour le dépannage
- Un petit outil pour **décoder ta propre télécommande** à partir d'un enregistrement des outils développeur Homey

> Projet communautaire testé sur **un** volet (télécommande Saray Roll WSRE901, baie vitrée). D'autres variantes Wistar peuvent demander un autre profil ou d'autres réglages. Sans garantie. Les retours sont bienvenus !

**Pourquoi ça marche alors qu'on lit partout que le code tournant est impossible sur Homey** : le code tournant de ces télécommandes n'est **pas chiffré** (compteur 8 bits en clair, protégé par un CRC-8). L'app ne copie pas ta télécommande : elle crée **sa propre télécommande** (adresse et compteur à elle) et l'appaire avec la procédure « copie » de la notice Wistar. Il a fallu trouver, en enregistrant une vraie WSRE901 : l'octet de type de télécommande, le sens du compteur (+1 par appui sur la WSRE901) et l'appui long (le moteur testé ne fait qu'un petit pas sur un appui bref ; et comme la radio de Homey ne sait pas faire plus de 32,7 ms de silence entre les trames, chaque trame reçoit son propre signal de réveil).

**Installation** : télécharge d'abord l'app (bouton vert **Code** > **Download ZIP**) et dézippe-la. Sur Mac, double-clic sur `install-macos.command` (la première fois, macOS peut le bloquer : clic droit > Ouvrir, ou Réglages Système > Confidentialité et sécurité > Ouvrir quand même). Sur PC : `npm install --global homey`, `homey login`, `homey select`, puis `homey app install` dans le dossier de l'app.

**Appairage** (ouvre l'écran d'appairage **avant**, le moteur n'attend que quelques secondes) :
1. Homey : **+ > Nouvel appareil > Volets Wistar > Volet roulant Wistar**. Laisse **WSRE901** sauf si ton compteur descend (voir l'outil).
2. Sur la **télécommande d'origine** : **HAUT et BAS en même temps**.
3. Dans les 10 s : **8 fois STOP**. Le volet fait un va-et-vient.
4. Tout de suite : **Envoyer l'appairage**. Nouveau va-et-vient : c'est appairé.

Ensuite, **chronomètre une montée et une descente complètes** (à partir du moment où le volet bouge) et saisis-les dans les réglages, groupe **Position**. Les valeurs par défaut (22,6 s / 20,9 s) viennent d'un volet de baie vitrée.

**Limites** : liaison radio à sens unique, la position est estimée (la télécommande d'origine décale le calcul jusqu'à la prochaine ouverture ou fermeture complète). Le plus petit déplacement est d'environ 10 % de la course. L'appairage occupe une des 15 places du moteur.

**Décoder ta télécommande** : enregistre trois appuis brefs (BAS, STOP, HAUT) sur [tools.developer.homey.app/tools/signals](https://tools.developer.homey.app/tools/signals), puis `node tools/decode-vcd.js enregistrement.vcd`. **Ne publie pas l'adresse de ta télécommande.**

Protocole décodé à l'origine par **bricodx** ([wistar-volet-mqtt](https://github.com/bricodx/wistar-volet-mqtt), licence MIT). Licence MIT.
