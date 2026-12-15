# -*- coding: utf-8 -*-
"""用原包和当前 app_main.js 打包，支持版本参数（默认v2.10.4）。"""
import json, hashlib, time
import os, shutil, subprocess, sys, zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.environ["APK_TEMPLATE"]
JS = os.path.join(ROOT,"app_main.js")
ENTRY = "assets/project/app_main.js"
VERSION = sys.argv[1] if len(sys.argv) > 1 else "2.10.4"
if not VERSION.replace(".", "").isdigit():
    sys.exit("版本格式错误")
UNSIGNED = ROOT + "/cishen_v" + VERSION + "_unsigned.apk"
ALIGNED = ROOT + "/cishen_v" + VERSION + "_aligned.apk"
FINAL = ROOT + "/cishen_v" + VERSION + ".apk"
BT = os.environ["BUILD_TOOLS"]
KS = os.environ["KEYSTORE"]

if not os.path.exists(SRC):
    sys.exit("找不到原包 " + SRC)

data = open(JS, "rb").read()
build = int(time.time())
tag = hashlib.sha256(data).hexdigest()[:8].upper()
main = "miner_" + tag + ".js"
tmp = UNSIGNED + ".tmp"
with zipfile.ZipFile(SRC) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        payload = data if item.filename == ENTRY else zin.read(item.filename)
        if item.filename == "res/GX.png":
            with open(ROOT + "/launcher.png", "rb") as icon:
                payload=icon.read()
        if item.filename == "assets/project/project.json":
            cfg = json.loads(payload)
            cfg.update(main=main,versionName=VERSION,versionCode=build)
            cfg["build"] = dict(build_id=tag+"-"+str(build),build_number=build,build_time=build*1000)
            payload=json.dumps(cfg,ensure_ascii=False).encode()
        if item.filename == ENTRY:
            zout.writestr("assets/project/"+main,data)
        zi = zipfile.ZipInfo(item.filename, date_time=item.date_time)
        zi.compress_type = item.compress_type
        zi.external_attr = item.external_attr
        zout.writestr(zi, payload)
shutil.move(tmp, UNSIGNED)
print("1) 替换条目完成 ->", UNSIGNED)

EXE = ".exe" if os.name == "nt" else ""
APKSIGNER = BT + "/apksigner.bat" if os.name == "nt" else BT + "/apksigner"


def run_ps(args):
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace")


r = run_ps([BT + "/zipalign" + EXE, "-p", "-f", "4", UNSIGNED, ALIGNED])
print("2) zipalign rc=%d %s%s" % (r.returncode, r.stdout.strip(), r.stderr.strip()))
if r.returncode:
    sys.exit(r.returncode)

r = run_ps([APKSIGNER, "sign",
            "--ks", KS, "--ks-key-alias", os.environ["KEY_ALIAS"],
            "--ks-pass", "env:KS_PASS", "--key-pass", "env:KEY_PASS",
            "--out", FINAL, ALIGNED])
print("3) apksigner rc=%d %s%s" % (r.returncode, r.stdout.strip(), r.stderr.strip()))
if r.returncode:
    sys.exit(r.returncode)

r = run_ps([APKSIGNER, "verify", "--print-certs", FINAL])
print("4) 验签 rc=%d" % r.returncode, r.stdout.strip()[:300])
if r.returncode:
    sys.exit(r.returncode)
print("   大小 %.1f MB" % (os.path.getsize(FINAL) / 1048576.0))

with zipfile.ZipFile(FINAL) as z:
    c = z.read(ENTRY).decode("utf-8")
if "v" + VERSION not in c or c.encode("utf-8") != data:
    sys.exit("APK内嵌脚本或版本不一致")
print("Verified", FINAL)
