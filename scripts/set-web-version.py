import os, pathlib, re

# Writes the build number into the iPad / Safari page (root index.html) so it shows the same version as the APK.
run = os.environ.get("GITHUB_RUN_NUMBER", "1")
p = pathlib.Path("index.html")
t = p.read_text(encoding="utf-8")
t2, n = re.subn(r'(<small id="appVersion"[^>]*>)[^<]*(</small>)',
                lambda m: m.group(1) + "v" + run + m.group(2), t, count=1)
p.write_text(t2, encoding="utf-8")
print("web version v" + run, "updated" if n else "NOT FOUND")
