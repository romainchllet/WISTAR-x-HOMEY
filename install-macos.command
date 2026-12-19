#!/bin/bash
# Wistar Shutters for Homey Pro: macOS installer / installeur macOS.
# Double-click it in Finder (the first time: right click > Open).
# Double-clique dessus dans le Finder (la première fois : clic droit > Ouvrir).

CLI="homey@4.4.0"
DIR="$(cd "$(dirname "$0")" && pwd)"
LOCAL_NODE="$DIR/.node"

finish() { echo; read -r -p "Press Enter to close / Appuie sur Entrée pour fermer." _; exit "${1:-0}"; }

cd "$DIR" || finish 1
export PATH="$LOCAL_NODE/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

node_ok() {
  command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" -ge 22 ] 2>/dev/null
}

echo "=== Wistar Shutters for Homey / Volets Wistar pour Homey ==="
echo

if ! node_ok; then
  echo "Node.js 22+ is missing / Node.js 22 ou plus est absent."
  read -r -p "Download Node.js 24 from nodejs.org into this folder only? / Le télécharger depuis nodejs.org, dans ce dossier uniquement ? [y/o/N] " ok
  case "$ok" in y|Y|o|O|yes|oui) ;; *) echo "Cancelled / Annulé."; finish 1;; esac
  case "$(uname -m)" in arm64) arch=darwin-arm64;; *) arch=darwin-x64;; esac
  base="https://nodejs.org/dist/latest-v24.x"
  line="$(curl -fsSL "$base/SHASUMS256.txt" | grep " node-v.*-$arch\.tar\.gz$")"
  sum="${line%% *}"; file="${line##* }"
  [ -n "$file" ] || { echo "Node.js not found on nodejs.org."; finish 1; }
  curl -fL --progress-bar "$base/$file" -o "/tmp/$file" || { echo "Download failed."; finish 1; }
  echo "$sum  /tmp/$file" | shasum -a 256 -c - >/dev/null || { echo "Checksum mismatch, stopping."; rm -f "/tmp/$file"; finish 1; }
  mkdir -p "$LOCAL_NODE" && tar -xzf "/tmp/$file" -C "$LOCAL_NODE" --strip-components 1
  rm -f "/tmp/$file"
  node_ok || { echo "Node.js could not be set up."; finish 1; }
fi

SETTINGS="$HOME/.athom-cli/settings.json"
if [ -s "$SETTINGS" ] && grep -q '"homeyApi"' "$SETTINGS"; then
  echo "1/3 Already logged in to Homey / Déjà connecté à Homey."
else
  echo "1/3 Log in to your Homey account in the browser page that opens."
  echo "    Connecte-toi à ton compte Homey dans la page qui s'ouvre."
  # The CLI can exit with an error even after a successful login: step 2 tells.
  npx -y "$CLI" login
fi
echo
echo "2/3 Choose your Homey Pro / Choisis ta Homey Pro"
npx -y "$CLI" select || finish 2
echo
echo "3/3 Installing the app (1-2 min) / Installation de l'app (1 à 2 min)"
npx -y "$CLI" app install || finish 3
echo
echo "Done! Add your shutter in Homey: + > New device > Wistar Shutters."
echo "C'est installé ! Ajoute ton volet dans Homey : + > Nouvel appareil > Volets Wistar."
finish 0
