#!/usr/bin/env bash
# Installs (or repairs) Juniper on this server. Safe to run again.
#   curl -fsSL https://raw.githubusercontent.com/JerryB42/Juniper/main/ops/install.sh | bash
# What it does:
#  1. checks Node 22, installs git and xvfb if missing
#  2. gets Juniper's code from GitHub into /srv/juniper/repo
#  3. moves his keys, memories, dream diary and blueprints over from the old
#     Mindcraft install in /opt/juniper (the old folder is left as it was)
#  4. installs the juniper, juniper-discord and watchdog services and the
#     `juniper` command, then starts him and waits until he is in the world
set -euo pipefail

REPO_URL="${JUNIPER_REPO:-https://github.com/JerryB42/Juniper.git}"
BASE="${JUNIPER_BASE:-/srv/juniper}"
OLD="${JUNIPER_OLD:-/opt/juniper}"
DATA="$BASE/data"
BACKUP="$BASE/backup-old-$(date +%Y%m%d-%H%M%S)"

step() { echo; echo "== $*"; }
die() { echo "Install stopped: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "please run as root"

step "Checking the server"
command -v node >/dev/null || die "Node is not installed (Node 22 is needed)"
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || die "Node 22 or newer is needed, this server has $(node -v)"
missing=()
command -v git >/dev/null || missing+=(git)
command -v xvfb-run >/dev/null || missing+=(xvfb)
command -v ss >/dev/null || missing+=(iproute2)
if [ ${#missing[@]} -gt 0 ]; then
    echo "Installing: ${missing[*]}"
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing[@]}"
fi
echo "Node $(node -v), git and xvfb are ready."

step "Getting Juniper from GitHub"
mkdir -p "$BASE/releases" "$DATA"
if [ -d "$BASE/repo/.git" ]; then
    git -C "$BASE/repo" fetch --quiet --tags --force origin
else
    git clone --quiet "$REPO_URL" "$BASE/repo"
fi
echo "Code is in $BASE/repo"

step "Moving his things over from $OLD"
copy_if_missing() { # src dest
    if [ -e "$1" ] && [ ! -e "$2" ]; then mkdir -p "$(dirname "$2")"; cp -a "$1" "$2"; echo "  copied $(basename "$1")"; fi
}
if [ -d "$OLD" ]; then
    copy_if_missing "$OLD/keys.json" "$DATA/keys.json"
    copy_if_missing "$OLD/bots/Junie_Lantern" "$DATA/bots/Junie_Lantern"
    copy_if_missing "$OLD/addons/juniper/config.json" "$DATA/config.json"
    copy_if_missing "$OLD/juniper.json" "$DATA/juniper.old.json"
    if [ -f "$DATA/config.json" ]; then
        # Discord was switched off because of the old reply-flood bug, which is fixed now.
        node -e '
          const fs = require("fs"); const f = process.argv[1]; const c = JSON.parse(fs.readFileSync(f, "utf8"));
          const k = (() => { try { return JSON.parse(fs.readFileSync(process.argv[2], "utf8")) } catch { return {} } })();
          if (c.discord && c.discord.kaiUserId && k.DISCORD_BOT_TOKEN && c.discord.enabled === false && !c.discord.keepOff) {
            c.discord.enabled = true; fs.writeFileSync(f, JSON.stringify(c, null, 2)); console.log("  Discord switched back on (the flood bug is fixed)");
          }' "$DATA/config.json" "$DATA/keys.json"
    fi
else
    echo "  no old install found, starting fresh"
fi
[ -f "$DATA/keys.json" ] && chmod 600 "$DATA/keys.json"
[ -f "$DATA/config.json" ] || echo '{}' > "$DATA/config.json"
if [ ! -f "$DATA/keys.json" ] || ! grep -q ANTHROPIC_API_KEY "$DATA/keys.json"; then
    echo
    echo "No Claude key found. Put it in $DATA/keys.json like this, then run this installer again:"
    echo '  {"ANTHROPIC_API_KEY": "your key here"}'
    exit 1
fi

step "Retiring the old Mindcraft service"
mkdir -p "$BACKUP"
if [ -d /etc/systemd/system/juniper.service.d ]; then
    mv /etc/systemd/system/juniper.service.d "$BACKUP/"
    echo "  moved its add-on settings to $BACKUP"
fi
for f in juniper.service juniper-watchdog.service juniper-watchdog.timer; do
    if [ -f "/etc/systemd/system/$f" ] && ! grep -q "/srv/juniper/current" "/etc/systemd/system/$f"; then
        cp -a "/etc/systemd/system/$f" "$BACKUP/"
    fi
done
[ -f /usr/local/bin/juniper-watchdog ] && mv /usr/local/bin/juniper-watchdog "$BACKUP/" || true
rmdir "$BACKUP" 2>/dev/null || echo "  old service files saved in $BACKUP"
systemctl daemon-reload

step "Installing and starting Juniper"
ln -sfn "$BASE/repo/ops/juniper" /usr/local/bin/juniper
chmod +x "$BASE/repo/ops/"*.sh "$BASE/repo/ops/juniper"
juniper update "${JUNIPER_REF:-}" || die "he did not come up; see: juniper logs"

step "Done"
juniper status
echo
echo "Handy commands: juniper status | juniper logs -f | juniper update | juniper rollback | juniper help"
