import os, re, pathlib

# The version label is the GitHub Actions run number (the number shown as "Build APK #NNN").
# Each new build gets a higher number, so Android always treats it as an update.
run = int(os.environ.get("GITHUB_RUN_NUMBER", "1"))
label = "v%d" % run

gradle = pathlib.Path("android/app/build.gradle")
t = gradle.read_text(encoding="utf-8")
t = re.sub(r"versionCode\s+\d+", "versionCode %d" % run, t, count=1)
t = re.sub(r'versionName\s+"[^"]*"', 'versionName "%s"' % label, t, count=1)
gradle.write_text(t, encoding="utf-8")

www = pathlib.Path("www/index.html")
www.write_text(www.read_text(encoding="utf-8").replace("__APP_VERSION__", label), encoding="utf-8")
print("version", label, "code", run)
