#!/bin/sh
# Installs this machine's adhere executable from the latest GitHub release in
# ~/.local/bin, replacing any already there. Set ADHERE_VERSION to a release tag
# to install that release instead:
#
#   curl -fsSL https://github.com/darkmatter/adhere/raw/main/scripts/install.sh | sh
#   curl -fsSL https://github.com/darkmatter/adhere/raw/main/scripts/install.sh | ADHERE_VERSION=v0.27.0 sh
#
# The release names each executable for `uname -s` and `uname -m`
# (scripts/npm-packages.ts).
set -eu

dir="$HOME/.local/bin"
case "${ADHERE_VERSION:-}" in
  *[!A-Za-z0-9._+-]*) echo "error: ADHERE_VERSION may only contain letters, digits, ., _, + and -" >&2; exit 1 ;;
esac
asset="adhere-$(uname -s)-$(uname -m)"
if [ -n "${ADHERE_VERSION:-}" ]; then
  url="https://github.com/darkmatter/adhere/releases/download/$ADHERE_VERSION/$asset"
else
  url="https://github.com/darkmatter/adhere/releases/latest/download/$asset"
fi

mkdir -p "$dir"
# Download beside it, then rename over it, so a failed update keeps the old one.
curl -fsSL -o "$dir/adhere.tmp" "$url"
chmod 755 "$dir/adhere.tmp"
mv "$dir/adhere.tmp" "$dir/adhere"
echo "Installed $dir/adhere"
