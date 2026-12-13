#!/usr/bin/env python3
"""Website-only Play links. No database or billing migrations."""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import urllib.request

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/"ads"))
from release import (ops, APP, environment_fingerprint, run_compose, prepare_runtime,
                     probe_image, smoke)

ROLLBACK = ops.PRIVATE / "play-link-rollback.json"
URL = "https://play.google.com/store/apps/details?id=eu.markacentrumacademy.app"
BADGES = "https://play.google.com/intl/en_us/badges/static/images/badges/"
HASH = {
    "pl":"1f9bdbc721ff7e50112b9657022150cd608b1cc4dd7782876ef885d823f1c420",
    "nl":"eee155542a2ce35619a7941837d72844beaa8ece34dbf90e958b057004c7e4de",
    "de":"6760aac0db8d24da21f4fd803a06c6ef26c8849e0bd623420973a5666fd3a4c4",
    "fr":"57d0e69e021d5d08f1fcacfc44e6dd3c79f5d74627bfbc0f696a88f03fb06c4a",
    "en":"f72611e2df8e88204009fd896d05d5e8e83c77009c63943bbffa169559934849",
}

def badge_data(lang):
    with urllib.request.urlopen(BADGES + lang + "_badge_web_generic.png", timeout=20) as res:
        data = res.read(100000)
    ops.require(data.startswith(b"\x89PNG\r\n\x1a\n") and hashlib.sha256(data).hexdigest()==HASH[lang],
                "Check official Play badge " + lang + " " + hashlib.sha256(data).hexdigest())
    return data

def install(root):
    root = Path(root).resolve()
    page = root/"src/routes/index.tsx"
    section = root/"src/components/MobileAppSection.tsx"
    assets = root/"public/mca-play"
    for path in (page,section,assets):
        ops.require(path.resolve()==path, "Unexpected source symlink")
    content = page.read_text()
    ops.require("Wkrótce w Google Play" in section.read_text() and "PlayLogoLink" not in content,
                "Review existing mobile section")
    images = list(re.finditer(r'<img\b[^>]*?alt=["\x27]Logo Marka Centrum Academy["\x27][^>]*?/>',content,re.S))
    ops.require(len(images)==1, "Expected one Academy logo on home page")
    image = images[0]
    ops.require(content[:image.start()].rfind("<a ") <= content[:image.start()].rfind("</a>"),
                "Logo may already be linked")
    content = (content[:image.start()] + "<PlayLogoLink>" + image.group() +
               "</PlayLogoLink>" + content[image.end():])
    assets.mkdir(parents=True,exist_ok=False)
    for lang in HASH:
        (assets / (lang+".png")).write_bytes(badge_data(lang))
    page.write_text('import { PlayLogoLink } from "@/components/MobileAppSection";\n' + content)
    shutil.copyfile(HERE/"MobileAppSection.tsx",section)

def check_live():
    smoke(True)
    for host in ("https://markacentrumacademy.eu","https://www.markacentrumacademy.eu"):
        with urllib.request.urlopen(host + "/",timeout=20) as res:
            html = res.read().decode()
        ops.require(html.count('href="'+URL+'"')>=2 and "/mca-play/" in html
                    and "Wkrótce w Google Play" not in html, "Play links missing on live homepage")
        for lang,digest in HASH.items():
            with urllib.request.urlopen(host + "/mca-play/" + lang + ".png",timeout=20) as res:
                ops.require(hashlib.sha256(res.read(100000)).hexdigest()==digest, "Play asset mismatch")

def deploy(mode):
    root, project, service, directory, files, envfiles, previous = ops.inspect_current(APP)
    if mode == "rollback":
        saved = json.loads(ROLLBACK.read_text())
        ops.require(saved["target"] == str(root), "Refuse rollback over another deployment")
        run_compose(saved["command"], "RESTORE")
        ops.require(environment_fingerprint() == saved["fingerprint"], "Check rollback configuration")
        print("PLAY_LINK_APP_RESTORED")
        return
    info = json.loads(ops.run("docker", "inspect", APP, capture=True))[0]
    ops.validate_runtime(dict(v.split("=", 1) for v in info["Config"]["Env"]))
    ops.require(directory.is_relative_to(root), "Unexpected Compose directory")
    component = root / "src/components/MobileAppSection.tsx"
    if component.is_file() and component.read_bytes() == (HERE / "MobileAppSection.tsx").read_bytes():
        check_live()
        print("PLAY_LINK_ALREADY_ACTIVE")
        return
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = Path(tempfile.mkdtemp(prefix="ads-play-" + stamp + "-", dir=ops.RELEASES))
    try:
        shutil.copytree(root, target, dirs_exist_ok=True, symlinks=True,
                        ignore=shutil.ignore_patterns("node_modules", ".git", ".output", ".tanstack", ".vinxi", "dist"))
        install(target)
        target_dir = ops.local_copy(root, target, directory)
        next_files = [ops.local_copy(root, target, p) for p in files]
        next_envs = [ops.local_copy(root, target, p) for p in envfiles]
        override = target_dir / "play-link.compose.json"
        ops.require(not override.exists() and not override.is_symlink(), "Existing Ads override")
        override.write_text(json.dumps({"services": {service: {
            "build": {"context": str(target)}, "image": "mca-ads:" + target.name,
        }}}))
        command = ops.compose(project, target_dir, [*next_files, override], next_envs)
        old = json.loads(ops.run(*previous, "config", "--format", "json", capture=True))
        new = json.loads(ops.run(*command, "config", "--format", "json", capture=True))
        ops.require(old["services"][service].get("environment") == new["services"][service].get("environment"),
                    "Runtime configuration changed")
        smoke(False)
        print("PLAY_LINK_PREFLIGHT_OK", flush=True)
        if mode == "check":
            return
        fingerprint = environment_fingerprint()
        up = ["up", "-d", "--no-build", "--no-deps", "--wait", service]
        rollback = previous + up
        run_compose([*command, "build", service], "BUILD")
        compiled = "mca-ads:" + target.name
        runtime = compiled + "-runtime"
        verified = prepare_runtime(compiled, runtime)
        probe_image(verified)
        updated = json.loads(override.read_text())
        updated["services"][service]["image"] = runtime
        override.write_text(json.dumps(updated))
        ops.require(ops.inspect_current(APP)[0] == root and environment_fingerprint() == fingerprint,
                    "Active release changed during build")
        ROLLBACK.write_text(json.dumps({"target": str(target), "command": rollback, "fingerprint": fingerprint}))
        try:
            run_compose([*command, *up], "SWITCH")
            ops.require(ops.run("docker", "inspect", "-f", "{{.Image}}", APP, capture=True).strip()
                        == verified, "Unexpected running image")
            ops.require(environment_fingerprint() == fingerprint, "Running environment changed")
            check_live()
            print("PLAY_LINK_INSTALLED BADGES_OK BOTH_ORIGINS_OK")
        except BaseException:
            run_compose(rollback, "RESTORE")
            raise
    finally:
        if mode == "check":
            shutil.rmtree(target)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if sys.argv[1:] == ["assets"]:
            for lang in HASH:
                print(lang, len(badge_data(lang)), "OK")
            sys.exit(0)
        ops.require(os.geteuid() == 0, "Use the Academy server root session")
        ops.require(len(sys.argv) == 2 and sys.argv[1] in ("check", "apply", "rollback"), "Select check, apply or rollback")
        with (ops.PRIVATE / "checkout-release.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            deploy(sys.argv[1])
    except Exception as error:
        if isinstance(error, ValueError):
            print(str(error), file=sys.stderr)
        print("PLAY_LINK_STOPPED", type(error).__name__, file=sys.stderr)
        sys.exit(1)
