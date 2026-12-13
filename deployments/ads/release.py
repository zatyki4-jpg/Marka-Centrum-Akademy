#!/usr/bin/env python3
"""Deploy consent-based Google Ads measurement on the current MCA release."""
import datetime
import fcntl
import hashlib
import importlib.util
import json
import os
import subprocess
import urllib.error
from install import install
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.request

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("checkout_ops", HERE.parent / "checkout-120/release.py")
ops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ops)
APP = "mca-course-test"


def environment_fingerprint():
    info = json.loads(ops.run("docker", "inspect", APP, capture=True))[0]
    return hashlib.sha256(json.dumps(sorted(info["Config"]["Env"])).encode()).hexdigest()

ORIGIN = "https://markacentrumacademy.eu"
ROLLBACK = ops.PRIVATE / "ads-rollback.json"


def run_compose(args, phase):
    # Compose v5 fails with a pipe for stdout and a TTY on stderr.
    # Keep build logs outside the source tree and out of the web console.
    env = dict(os.environ, BUILDKIT_PROGRESS="plain", COMPOSE_PROGRESS="plain")
    print("MCA_ADS_" + phase + "_START", flush=True)
    with tempfile.NamedTemporaryFile(dir=ops.PRIVATE, prefix="ads-" + phase + "-",
                                     suffix=".log", delete=False) as log:
        try:
            subprocess.run(args, env=env, stdin=subprocess.DEVNULL,
                           stdout=log, stderr=subprocess.STDOUT, check=True)
        except subprocess.CalledProcessError:
            print("MCA_ADS_" + phase + "_FAILED", Path(log.name).name, flush=True)
            raise
    Path(log.name).unlink()
    print("MCA_ADS_" + phase + "_OK", flush=True)


def migrate(apply=False):
    sql = (HERE / "receipt.sql").read_text().strip()
    ops.require(sql.startswith("BEGIN;") and sql.endswith("COMMIT;"), "Expected transactional RPC")
    if not apply:
        sql = sql[:-7] + "ROLLBACK;"
    subprocess.run(["docker", "exec", "-i", ops.DB, "psql", "-X", "-v", "ON_ERROR_STOP=1",
                    "-U", "postgres", "-d", "postgres"], text=True, input=sql, check=True)


def smoke(active):
    for host in [ORIGIN, "https://www.markacentrumacademy.eu"]:
        for path in ["/", "/katalog", "/kurs/bitumiczne-dachy-plaskie",
                     "/kurs/renowacja-dachow-plaskich", "/privacy"]:
            with urllib.request.urlopen(host + path, timeout=20) as res:
                ops.require(res.status == 200 and res.geturl().startswith((ORIGIN + "/", host + "/")),
                            "Check canonical host or HTTP response")
                csp = res.headers.get("Content-Security-Policy", "")
                ops.require(not csp or "googletagmanager.com" in csp or
                            all(d not in csp for d in ("default-src", "script-src")),
                            "Check the website script policy before deploying")
        if active:
            verify_endpoint(host)


def verify_endpoint(host):
    req = urllib.request.Request(host + "/api/academy/checkout", data=b"{}",
        headers={"Origin": host, "Content-Type": "application/json",
                 "X-MCA-Receipt": "00000000-0000-4000-8000-000000000000"})
    try:
        urllib.request.urlopen(req, timeout=20).close()
    except urllib.error.HTTPError as e:
        if e.code == 401 and json.load(e).get("error") == "sign_in_required":
            return
    raise ValueError("Receipt authentication check failed")


def deploy(mode):
    root, project, service, directory, files, envfiles, previous = ops.inspect_current(APP)
    if mode == "rollback":
        saved = json.loads(ROLLBACK.read_text())
        ops.require(saved["target"] == str(root), "Refuse rollback over another deployment")
        run_compose(saved["command"], "RESTORE")
        ops.require(environment_fingerprint() == saved["fingerprint"], "Check rollback configuration")
        print("MCA_ADS_APP_RESTORED")
        return
    info = json.loads(ops.run("docker", "inspect", APP, capture=True))[0]
    ops.validate_runtime(dict(v.split("=", 1) for v in info["Config"]["Env"]))
    ops.require(directory.is_relative_to(root), "Unexpected Compose directory")
    existing = root / "src/lib/mca-ads.ts"
    if existing.exists():
        ops.require(existing.read_bytes() == (HERE / "ads.ts").read_bytes() and
                    (root / "src/components/AdsConsent.tsx").read_bytes() == (HERE / "AdsConsent.tsx").read_bytes()
                    and (root / "src/lib/mca-checkout.server.ts").read_text().endswith((HERE / "receipt.ts").read_text()),
                    "Ads overlay version differs")
        smoke(True)
        print("MCA_ADS_ALREADY_INSTALLED")
        return
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = Path(tempfile.mkdtemp(prefix="ads-" + stamp + "-", dir=ops.RELEASES))
    try:
        shutil.copytree(root, target, dirs_exist_ok=True, symlinks=True,
                        ignore=shutil.ignore_patterns("node_modules", ".git", ".output", ".tanstack", ".vinxi", "dist"))
        install(target)
        target_dir = ops.local_copy(root, target, directory)
        next_files = [ops.local_copy(root, target, p) for p in files]
        next_envs = [ops.local_copy(root, target, p) for p in envfiles]
        override = target_dir / "ads.compose.json"
        ops.require(not override.exists() and not override.is_symlink(), "Existing Ads override")
        override.write_text(json.dumps({"services": {service: {
            "build": {"context": str(target)}, "image": "mca-ads:" + target.name,
        }}}))
        command = ops.compose(project, target_dir, [*next_files, override], next_envs)
        old = json.loads(ops.run(*previous, "config", "--format", "json", capture=True))
        new = json.loads(ops.run(*command, "config", "--format", "json", capture=True))
        ops.require(old["services"][service].get("environment") == new["services"][service].get("environment"),
                    "Runtime configuration changed")
        migrate()
        smoke(False)
        print("MCA_ADS_PREFLIGHT_OK", flush=True)
        if mode == "check":
            return
        fingerprint = environment_fingerprint()
        up = ["up", "-d", "--no-build", "--no-deps", "--wait", service]
        rollback = previous + up
        run_compose([*command, "build", service], "BUILD")
        ops.require(ops.inspect_current(APP)[0] == root and environment_fingerprint() == fingerprint,
                    "Active release changed during build")
        migrate(True)
        ROLLBACK.write_text(json.dumps({"target": str(target), "command": rollback, "fingerprint": fingerprint}))
        try:
            run_compose([*command, *up], "SWITCH")
            ops.require(environment_fingerprint() == fingerprint, "Running environment changed")
            smoke(True)
            print("MCA_ADS_INSTALLED HTTP_OK RECEIPT_AUTH_OK")
        except BaseException:
            run_compose(rollback, "RESTORE")
            raise
    finally:
        if mode == "check":
            shutil.rmtree(target)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        ops.require(os.geteuid() == 0, "Use the Academy server root session")
        ops.require(len(sys.argv) == 2 and sys.argv[1] in ("check", "apply", "rollback"), "Select check, apply or rollback")
        with (ops.PRIVATE / "checkout-release.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            deploy(sys.argv[1])
    except Exception as error:
        if isinstance(error, ValueError):
            print(str(error), file=sys.stderr)
        print("MCA_ADS_STOPPED", type(error).__name__, file=sys.stderr)
        sys.exit(1)
