from pathlib import Path
import re

MANIFEST = Path('android/app/src/main/AndroidManifest.xml')
PERMISSION = '<uses-permission android:name="android.permission.RECORD_AUDIO" />'

if not MANIFEST.exists():
    raise SystemExit(f'Android manifest not found: {MANIFEST}')

# 1. Declare the microphone permission in the manifest.
xml = MANIFEST.read_text(encoding='utf-8')
if 'android.permission.RECORD_AUDIO' not in xml:
    xml = re.sub(r'(<manifest\b[^>]*>)', r'\1\n    ' + PERMISSION, xml, count=1)
    MANIFEST.write_text(xml, encoding='utf-8')

# 2. Write MainActivity: ask for the microphone at launch, and when it is granted,
#    tell the page to retry the microphone so the user does not have to restart the app.
activities = list(Path('android/app/src/main/java').rglob('MainActivity.java'))
if not activities:
    raise SystemExit('MainActivity.java not found in generated Android project')
activity = activities[0]

old = activity.read_text(encoding='utf-8')
m = re.search(r'^package\s+([^;]+);', old, flags=re.M)
if not m:
    raise SystemExit('Could not read package name from MainActivity.java')
package = m.group(1).strip()

MAIN_ACTIVITY = f'''package {package};

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {{
    private static final int MIC_REQUEST_CODE = 1001;

    @Override
    public void onCreate(Bundle savedInstanceState) {{
        super.onCreate(savedInstanceState);
        if (getBridge() != null) {{
            // Keep Capacitor's normal WebView behaviour, but grant the page's microphone request
            // when Android has allowed the microphone for this app.
            getBridge().getWebView().setWebChromeClient(new MicChromeClient(getBridge(), this));
        }}
        askForMicrophone();
    }}

    private void askForMicrophone() {{
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {{
            ActivityCompat.requestPermissions(this,
                    new String[]{{Manifest.permission.RECORD_AUDIO}}, MIC_REQUEST_CODE);
        }}
    }}

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {{
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == MIC_REQUEST_CODE && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED && getBridge() != null) {{
            getBridge().getWebView().evaluateJavascript(
                    "var b=document.getElementById('vRetry'); if(b){{b.click();}}", null);
        }}
    }}

    static class MicChromeClient extends BridgeWebChromeClient {{
        private final MainActivity activity;

        MicChromeClient(Bridge bridge, MainActivity activity) {{
            super(bridge);
            this.activity = activity;
        }}

        @Override
        public void onPermissionRequest(final PermissionRequest request) {{
            boolean wantsMic = false;
            for (String r : request.getResources()) {{
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsMic = true;
            }}
            boolean androidAllowsMic = ContextCompat.checkSelfPermission(activity,
                    Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (wantsMic && androidAllowsMic) {{
                request.grant(request.getResources());
            }} else if (wantsMic) {{
                request.deny();
            }} else {{
                super.onPermissionRequest(request);
            }}
        }}
    }}
}}
'''
activity.write_text(MAIN_ACTIVITY, encoding='utf-8')
print(f'Microphone permission declared in manifest; MainActivity written for package {package}.')
