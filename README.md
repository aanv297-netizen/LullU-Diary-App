# LullU Diary — APK build project

Files:
- www/index.html — the app (name changed to LullU Diary)
- capacitor.config.json — app name and id
- package.json — Capacitor packages
- .github/workflows/build-apk.yml — GitHub Actions builds the APK
- resources/icon.png — app icon (1024x1024). Replace this with your own design.
- scripts/enable-microphone.py — adds Android microphone permission and requests it at app launch during the GitHub build.

## How to build (GitHub website only)
1. Create a new repository named LullU-Diary (Public or Private).
2. Upload: www/index.html, capacitor.config.json, package.json, resources/icon.png.
3. Create the workflow file: "Add file" > "Create new file", type the name
   .github/workflows/build-apk.yml (slashes make the folders), paste the workflow text, and commit.
4. Open the Actions tab > Build APK > Run workflow.
5. When it finishes (about 5-10 minutes), open the run and download LullU-Diary-APK from Artifacts.
6. Unzip it and send app-debug.apk to the family phones.

## On each phone
- Uninstall the old One Click / LullUPOS app first (its data will be removed).
- Allow installing from unknown sources when asked, then install.
