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
parser.add_argument("--homepage", action="store_true", help="Publish JACKCITY at the root and archive the portfolio")
args = parser.parse_args()
if args.homepage and not args.player_url:
    parser.error("The JACKCITY homepage requires the Sydney player.")
player_dir = "jackcity-player" if args.homepage else "GTA"
cover_path = "/" if args.homepage else "/gta/"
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
    player_url = f"/{player_dir}/player.html?{urlencode(parameters)}"
else:
    parser.error("An Arcware share ID or external HTTPS endpoint is required.")

original_home = args.publish / "index.html"
home = original_home if args.homepage else args.publish / (
    "jackcity-preview.html" if args.arcware_preview else "GTA/index.html"
)
assets = args.publish / "jackcity-assets"
files = ("landing.css", "landing.js", "title.png", "cover.webp", "opening.m4a")
if not original_home.is_file():
    parser.error("The existing portfolio index.html is required.")
if (not args.homepage and home.exists()) or assets.exists():
    parser.error("The destination already has a JACKCITY page or assets. Use a clean copy.")
for name in files:
    if not (args.jackcity_web / name).is_file():
        parser.error(f"Prepared web asset missing: {name}")

selector_files = (
    "launch.js",
    "jackcity-panel-waterfront.jpg",
    "portfolio-panel-mcpickle-retouch.jpg",
    "press-adnews.png",
    "press-campaign-brief.jpg",
)
selector = args.jackcity_web / "selector"
landing_path = selector / "index.html" if args.homepage else args.jackcity_web / "index.html"
landing = landing_path.read_text()
if 'href="./player.html"' not in landing:
    parser.error("Supply the default web build. The stream URL is set by this script.")
wake_url = os.environ.get("JACKCITY_WAKE_URL", "")
overflow_url = os.environ.get("JACKCITY_OVERFLOW_WAKE_URL", "")
for variable, value in (("JACKCITY_WAKE_URL", wake_url), ("JACKCITY_OVERFLOW_WAKE_URL", overflow_url)):
    if value and not re.fullmatch(r"https://[a-z0-9]+\.lambda-url\.ap-southeast-2\.on\.aws/?", value):
        parser.error(f"{variable} must be a Sydney Lambda function URL.")
landing = landing.replace('href="./player.html"', f'href="{escape(player_url, quote=True)}"')
landing = landing.replace('data-wake-url=""', f'data-wake-url="{escape(wake_url, quote=True)}"')
for name in files:
    landing = landing.replace(f'"./{name}"', f'"/jackcity-assets/{name}"')
    landing = landing.replace(f'"./{name}?', f'"/jackcity-assets/{name}?')
if args.homepage:
    for name in (*selector_files, "cover.webp", "opening.m4a"):
        landing = landing.replace(f'"{name}"', f'"/jackcity-assets/{name}"')
    portfolio = args.publish / "portfolio"
    portfolio.mkdir()
    routes = []
    for old_path in ("/gta", "/GTA"):
        routes.extend(f"{old_path}{suffix} / 302" for suffix in ("", "/", "/index.html"))
        routes.append(f"{old_path}/* /jackcity-player/:splat 302")
    for page in sorted(args.publish.glob("*.html")):
        content = page.read_text()
        content = re.sub(r'(https://creativejack\.xyz)(/(?:case-[a-z0-9-]+|about)?)(?=[\x22\x27])',
                         r"\1/portfolio\2", content)
        (portfolio / page.name).write_text(content)
        page.unlink()
        if page.stem != "index":
            routes.extend(f"/{route} /portfolio/{page.stem} 302" for route in (page.stem, page.name))
    (args.publish / "assets").replace(portfolio / "assets")
    routes.append("/assets/* /portfolio/assets/:splat 302")
    (args.publish / "_redirects").write_text("\n".join(routes) + "\n")
    landing = landing.replace("<title>", '<link rel="canonical" href="https://creativejack.xyz/">\n  <title>')
    sitemap = args.publish / "sitemap.xml"
    sitemap.write_text(re.sub(r"^.*<loc>https://creativejack\.xyz/[^<]+</loc>.*\n", "",
                              sitemap.read_text(), flags=re.MULTILINE))

assets.mkdir()
for name in files:
    copy2(args.jackcity_web / name, assets / name)
if args.homepage:
    for name in selector_files:
        copy2(selector / name, assets / name)
home.parent.mkdir(parents=True, exist_ok=True)
if args.player_url:
    player_root = args.publish / player_dir
    copytree(args.jackcity_web / "sydney-player", player_root, dirs_exist_ok=True)
    copy2(player_root / "choose-player-portrait.webp", assets / "choose-player-portrait.webp")
    player = player_root / "player.html"
    player.write_text(player.read_text()
        .replace('"__JACKCITY_SIGNALLING_HOST__"', json.dumps(url.hostname))
        .replace('"__JACKCITY_WAKE_URL__"', json.dumps(wake_url))
        .replace('"__JACKCITY_OVERFLOW_WAKE_URL__"', json.dumps(overflow_url))
        .replace('"__JACKCITY_COVER_PATH__"', json.dumps(cover_path)))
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
