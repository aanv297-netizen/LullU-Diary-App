LULLU DIARY - BUILD FILES (upload to the GitHub repository)

Upload these files so the repository looks like this:

  www/index.html                      <- the app
  package.json                        <- Capacitor + speech plugin
  capacitor.config.json               <- app id com.lullu.diary
  resources/icon.png                  <- app icon
  scripts/enable-microphone.py        <- adds microphone permission
  .github/workflows/build-apk.yml     <- GitHub build

Steps:
1. In the GitHub repository, upload or replace each file above (keep the folders).
2. Go to Actions > Build APK > it runs automatically (or Run workflow).
3. When it is green, open the run and download the artifact LullU-Diary-APK.
4. Uninstall the old LULLU DIARY app, then install the new APK.

Do not upload any private key or secret file.
