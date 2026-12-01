"""Add JACKCITY to the static Netlify publish directory."""
import argparse
import json
import os
import re
from html import escape
from pathlib import Path
from shutil import copy2, copytree
from urllib.parse import parse_qsl, urlencode, urlsplit

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("publish", type=Path, help="Copy of the existing Netlify publish directory")
parser.add_argument("jackcity_web", type=Path, help="Directory made by prepare-web-player.sh")
parser.add_argument("player_url", nargs="?", help="HTTPS player endpoint from the streaming host")
parser.add_argument("--arcware-share-id", help="Arcware identifier for the embedded player")
parser.add_argument("--arcware-preview", action="store_true", help="Stage a link-only deploy preview")
args = parser.parse_args()
if args.arcware_share_id:
    if args.player_url or not re.fullmatch(
        r"share-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", args.arcware_share_id
    ):
        parser.error("Supply one valid Arcware share ID or an external HTTPS endpoint.")
    player_url = "/play-jackcity.html"
elif args.arcware_preview:
    if args.player_url:
        parser.error("The deploy preview takes its share ID from the test link.")
    player_url = "/play-jackcity.html"
elif args.player_url:
    url = urlsplit(args.player_url)
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        parser.error("Player endpoint must be a public HTTPS URL.")
    parameters = dict(parse_qsl(url.query))
    parameters["ss"] = f"wss://{url.netloc}"
    player_url = f"/GTA/player.html?{urlencode(parameters)}"
else:
    parser.error("An Arcware share ID or external HTTPS endpoint is required.")

original_home = args.publish / "index.html"
home = args.publish / ("jackcity-preview.html" if args.arcware_preview else "GTA/index.html")
assets = args.publish / "jackcity-assets"
files = ("landing.css", "landing.js", "title.png", "cover.webp", "opening.m4a")
if not original_home.is_file():
    parser.error("The existing portfolio index.html is required.")
if home.exists() or assets.exists():
    parser.error("The destination already has a JACKCITY page or assets. Use a clean copy.")
for name in files:
    if not (args.jackcity_web / name).is_file():
        parser.error(f"Prepared web asset missing: {name}")

landing = (args.jackcity_web / "index.html").read_text()
if 'href="./player.html"' not in landing:
    parser.error("Supply the default web build. The stream URL is set by this script.")
wake_url = os.environ.get("JACKCITY_WAKE_URL", "")
if wake_url and not re.fullmatch(r"https://[a-z0-9]+\.lambda-url\.ap-southeast-2\.on\.aws/?", wake_url):
    parser.error("JACKCITY_WAKE_URL must be a Sydney Lambda function URL.")
landing = landing.replace('href="./player.html"', f'href="{escape(player_url, quote=True)}"')
landing = landing.replace('data-wake-url=""', f'data-wake-url="{escape(wake_url, quote=True)}"')
for name in files:
    landing = landing.replace(f'"./{name}"', f'"/jackcity-assets/{name}"')
assets.mkdir()
for name in files:
    copy2(args.jackcity_web / name, assets / name)
home.parent.mkdir(parents=True, exist_ok=True)
if args.player_url:
    copytree(args.jackcity_web / "sydney-player", home.parent, dirs_exist_ok=True)
    player = home.parent / "player.html"
    player.write_text(player.read_text()
        .replace('"__JACKCITY_SIGNALLING_HOST__"', json.dumps(url.hostname))
        .replace('"__JACKCITY_WAKE_URL__"', json.dumps(wake_url)))
new_home = assets / "index.pending"
new_home.write_text(landing)
new_home.replace(home)
print(f"Prepared {home}.")

if args.arcware_share_id or args.arcware_preview:
    for name in ("arcware-player.css", "jackcity-touch.css"):
        copy2(args.jackcity_web / name, assets / name)
    player = (args.jackcity_web / "arcware-player.html").read_text()
    (args.publish / "play-jackcity.html").write_text(
        player.replace("__ARCWARE_SHARE_ID__", args.arcware_share_id or "")
    )
