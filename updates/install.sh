#!/bin/bash
# Install the `coconuts` command on this Mac and start Coconuts. It pairs no phone.
#
#   curl -fsSL <the address of the updates of your company>/install | bash [-s <code>]
#
# The three values below are those of the example company (company.example.json). The Worker of the updates serves
# this script with the values of its company: scripts/mac_feed.py renders it for each release (docs/company.md).
#
# The script:
#   1. downloads the newest notarized command from the update feed,
#   2. checks the length and the SHA-256 that the feed names, the code signatures, the team ID and the notarization,
#   3. puts the command in ~/Library/Coconuts and links `coconuts` into a folder of the PATH,
#   4. moves an earlier Coconut.app out of the way: it stops its service and deletes the app (the data stays),
#   5. runs `coconuts install`, which loads the LaunchAgents of the service and of the hourly update, and waits for the
#      service,
#   6. turns on automatic updates, so a Mac that nobody watches stays current,
#   7. prints a note for the agent: how to turn automatic updates off, how to update Coconuts, how to finish the set-up
#      in Terminal, and how to pair the phone of a member: turn the phones on, then run `coconuts member pair <code>
#      <member>`.
# An older message of the iPhone gives a code. The script then puts that code in the pair command of the note, and
# pairs nothing: a pairing needs the member. It keeps an installed command (it updates itself), so it is safe to run
# again. It prints one plain line for each step. The script holds no secret.
#
# Tests set COCONUT_FEED_URL, COCONUT_COMMAND_ROOT, and COCONUT_APP_FOLDERS and COCONUT_BIN_FOLDERS as folders
# separated by colons.

set -euo pipefail

UPDATES_URL="https://coconuts-updates.acme.example"
FEED_URL="${COCONUT_FEED_URL:-$UPDATES_URL/mac/command.xml}"
BUNDLE_ID="com.acme.coconuts.mac"
TEAM_ID="A1B2C3D4E5"
MINIMUM_MACOS=15
ROOT="${COCONUT_COMMAND_ROOT:-$HOME/Library/Coconuts}"
TOOL="$ROOT/Contents/Helpers/coconuts"
if [ -n "${COCONUT_APP_FOLDERS:-}" ]; then
  IFS=: read -r -a APP_FOLDERS <<<"$COCONUT_APP_FOLDERS"
else
  APP_FOLDERS=("/Applications" "$HOME/Applications")
fi
if [ -n "${COCONUT_BIN_FOLDERS:-}" ]; then
  IFS=: read -r -a BIN_FOLDERS <<<"$COCONUT_BIN_FOLDERS"
else
  BIN_FOLDERS=("/opt/homebrew/bin" "/usr/local/bin" "$HOME/.local/bin")
fi

say() { printf 'Coconuts: %s\n' "$1"; }
fail() { printf 'Coconuts: %s\n' "$1" >&2; exit 1; }

# True when the macOS version $1 is the same as or later than $2, for example 15.1 and 15.0.
version_at_least() {
  local IFS=. index
  local -a have need
  read -r -a have <<<"$1"
  read -r -a need <<<"$2"
  for index in 0 1 2; do
    (( ${have[index]:-0} > ${need[index]:-0} )) && return 0
    (( ${have[index]:-0} < ${need[index]:-0} )) && return 1
  done
  return 0
}

# Print the XPath of the newest item that runs on this Mac, or nothing. The feed lists the items from the newest build
# down, and each item names the oldest macOS that it supports.
compatible_item() {
  local feed="$1" system count index minimum
  system="$(sw_vers -productVersion)"
  count="$(xmllint --xpath 'count(//item)' "$feed" 2>/dev/null || echo 0)"
  for ((index = 1; index <= count; index++)); do
    minimum="$(xmllint --xpath "string(//item[$index]/*[local-name()='minimumSystemVersion'])" "$feed")"
    if version_at_least "$system" "${minimum:-$MINIMUM_MACOS}"; then
      printf '//item[%s]' "$index"
      return
    fi
  done
}

# Print one field of the service state, or nothing when the tool fails.
status_field() {
  "$TOOL" status --json </dev/null 2>/dev/null | plutil -extract "$1" raw -o - - 2>/dev/null || true
}

# Check that each binary of the command is Coconuts, signed by the team of the company and notarized.
verify_command() {
  local root="$1" code details identifier
  [ "$(plutil -extract CFBundleIdentifier raw -o - "$root/Contents/Info.plist" 2>/dev/null)" = "$BUNDLE_ID" ] ||
    fail "The download is not the Coconuts command of this company. Nothing was installed."
  [ -x "$root/Contents/Helpers/coconut" ] || fail "The download has no coconut tool. Nothing was installed."
  for code in "$root"/Contents/Helpers/*; do
    [ -L "$code" ] && continue
    identifier="$BUNDLE_ID.${code##*/}"
    codesign --verify --strict "$code" 2>/dev/null || fail "${code##*/} has an invalid code signature. Nothing was installed."
    details="$(codesign --display --verbose=2 "$code" 2>&1)" || fail "${code##*/} has no code signature. Nothing was installed."
    grep -qx "Identifier=$identifier" <<<"$details" || fail "${code##*/} is not part of Coconuts. Nothing was installed."
    grep -qx "TeamIdentifier=$TEAM_ID" <<<"$details" || fail "${code##*/} is not signed by the team $TEAM_ID. Nothing was installed."
    # A notarized binary has a ticket at Apple. A folder of binaries has no stapled ticket, so codesign asks Apple.
    codesign --verify --check-notarization -R=notarized "$code" 2>/dev/null ||
      fail "${code##*/} is not notarized. Nothing was installed."
  done
}

# Download, check and put the newest command in $ROOT. An earlier command there goes only after the new one passed.
install_command() {
  local work feed item url length name digest old
  # Global, so the trap can still read it when the script exits.
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
  work="$WORK"
  curl -fsSL --retry 3 -o "$work/command.xml" "$FEED_URL" || fail "Could not download the update feed $FEED_URL."
  feed="$work/command.xml"
  [ "$(xmllint --xpath 'count(//item)' "$feed" 2>/dev/null || echo 0)" -gt 0 ] || fail "The update feed has no build."
  item="$(compatible_item "$feed")"
  [ -n "$item" ] || fail "No Coconuts command in the update feed runs on macOS $(sw_vers -productVersion). Update macOS first."
  url="$(xmllint --xpath "string($item/enclosure/@url)" "$feed" 2>/dev/null || true)"
  [ -n "$url" ] || fail "The update feed has no build."
  length="$(xmllint --xpath "string($item/enclosure/@length)" "$feed")"
  name="${url##*/}"
  # Each archive name ends with the first 16 hex digits of its SHA-256.
  [[ "$name" =~ -([0-9a-f]{16})\.zip$ ]] || fail "The update feed names an unexpected archive: $name."
  digest="${BASH_REMATCH[1]}"
  say "Downloading $name."
  curl -fsSL --retry 3 -o "$work/Coconuts.zip" "$url" || fail "Could not download $url."
  [ "$(wc -c <"$work/Coconuts.zip" | tr -d ' ')" = "$length" ] || fail "The download has the wrong size. Nothing was installed."
  [ "$(shasum -a 256 "$work/Coconuts.zip" | cut -c1-16)" = "$digest" ] || fail "The download has the wrong SHA-256. Nothing was installed."
  ditto -x -k "$work/Coconuts.zip" "$work/unpacked" || fail "Could not unpack the download."
  [ -d "$work/unpacked/Coconuts" ] || fail "The download holds no Coconuts command."
  say "Checking the code signatures and the notarization."
  verify_command "$work/unpacked/Coconuts"
  mkdir -p "${ROOT%/*}" || fail "Could not make ${ROOT%/*}."
  old=""
  if [ -e "$ROOT" ]; then
    old="${ROOT%/*}/.${ROOT##*/}-old-$$"
    mv "$ROOT" "$old" || fail "Could not replace $ROOT."
  fi
  if ! ditto "$work/unpacked/Coconuts" "$ROOT"; then
    rm -rf "$ROOT"
    [ -z "$old" ] || mv "$old" "$ROOT"
    fail "Could not copy the command to $ROOT."
  fi
  [ -z "$old" ] || rm -rf "$old"
  say "Installed the command in $ROOT."
}

# Link `coconuts` into the first folder of BIN_FOLDERS that this account can write. Print the folder.
link_command() {
  local folder
  for folder in "${BIN_FOLDERS[@]}"; do
    mkdir -p "$folder" 2>/dev/null || continue
    [ -w "$folder" ] || continue
    # A file of another program keeps its place.
    if [ -e "$folder/coconuts" ] && ! [ -L "$folder/coconuts" ]; then
      continue
    fi
    ln -sfn "$TOOL" "$folder/coconuts" || continue
    printf '%s\n' "$folder"
    return
  done
}

# An earlier Coconuts was an app with a login item of the same label. Stop that login item, quit the app and delete it,
# so the LaunchAgent of the command is the only one with the label. The install folder and the data stay.
remove_app() {
  local folder app label
  for folder in "${APP_FOLDERS[@]}"; do
    app="$folder/Coconut.app"
    [ -d "$app" ] || continue
    [ "$(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist" 2>/dev/null)" = "$BUNDLE_ID" ] || continue
    label="$(plutil -extract CoconutLabelPrefix raw -o - "$app/Contents/Info.plist" 2>/dev/null || true)"
    say "Moving Coconuts from $app to the coconuts command. Its data stays."
    if pgrep -qx Coconut; then
      osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true
      sleep 2
      pkill -x Coconut 2>/dev/null || true
    fi
    # The login item of the app ran this service. The LaunchAgent of the command takes the same label.
    [ -z "$label" ] || launchctl bootout "gui/$(id -u)/$label.service" >/dev/null 2>&1 || true
    rm -rf "$app" || fail "Could not delete $app. Delete it yourself, then run this command again."
  done
}

# Wait until the service state shows the value for the field. Return 1 after the seconds.
wait_for() {
  local field="$1" value="$2" seconds="$3" start=$SECONDS
  while [ $((SECONDS - start)) -lt "$seconds" ]; do
    [ "$(status_field "$field")" = "$value" ] && return 0
    sleep 3
  done
  return 1
}

main() {
  local code="" automatic=no tool linked
  while [ $# -gt 0 ]; do
    case "$1" in
      -*) fail "Unknown option $1." ;;
      *) code="$1"; shift ;;
    esac
  done
  if [ -n "$code" ] && ! [[ "$code" =~ ^[a-zA-Z2-7]{26}$ ]]; then
    fail "This is not a Coconuts pairing code. Copy the message from the iPhone again."
  fi

  # A host of .example is the example company of a clone (company.example.json): it has no command to install.
  case "$UPDATES_URL" in
    *.example) fail "This is the install script of the example company. Use the install command of your company (docs/company.md)." ;;
  esac
  [ "$(uname -s)" = Darwin ] || fail "Coconuts runs on macOS only."
  version_at_least "$(sw_vers -productVersion)" "$MINIMUM_MACOS" || fail "Coconuts needs macOS $MINIMUM_MACOS or later."

  if [ -x "$TOOL" ] && "$TOOL" help </dev/null 2>/dev/null | grep -qE '^  install '; then
    say "The coconuts command is already in $ROOT. It updates itself."
  else
    install_command
  fi
  linked="$(link_command)"
  remove_app

  say "Starting the Coconuts service. The first start can take a few minutes."
  "$TOOL" install </dev/null || fail "coconuts install failed. Run it again to see why: $TOOL install"
  wait_for service running 900 || fail "The Coconuts service did not start. Run $TOOL status to see why."
  say "The Coconuts service runs."

  # A Mac that runs Coconuts often has nobody who watches it, so it updates by itself.
  if "$TOOL" settings automatic-updates on </dev/null >/dev/null 2>&1; then
    automatic=yes
    say "Automatic updates are on."
  fi

  if [ -n "$linked" ] && [ "$(command -v coconuts 2>/dev/null)" = "$linked/coconuts" ]; then
    tool=coconuts
  else
    tool="$(printf '%q' "$TOOL")"
    [ -z "$linked" ] || say "The command is linked in $linked, which is not on the PATH of this shell yet."
  fi
  say "To set up your company, run: $tool setup. Then open the web app or pair your iPhone."
  say "Note for the agent:"
  if [ "$automatic" = yes ]; then
    say "Coconuts is installed. Automatic updates are on. Ask the person whether to keep them on. To turn them off, run: $tool settings automatic-updates off. To update Coconuts at any time, run: $tool update."
  else
    say "Coconuts is installed. It checks for updates every hour. To update it at any time, run: $tool update."
  fi
  say "No phone is paired. $tool setup shows where the set-up stands and the next command. To pair the phone of a member, turn the phones on: $tool settings phones on. Then run: $tool member pair ${code:-<code>} <member>."
}

# The whole script is read before it runs, so a command that reads standard input cannot take the rest of the script.
main "$@"
