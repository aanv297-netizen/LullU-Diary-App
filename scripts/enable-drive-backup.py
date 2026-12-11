from pathlib import Path
import re

# Add the Google Identity Services authorization dependency to the generated Capacitor Android app.
gradle = Path("android/app/build.gradle")
if not gradle.exists():
    raise SystemExit("android/app/build.gradle not found")
g = gradle.read_text(encoding="utf-8")
dep = "implementation 'com.google.android.gms:play-services-auth:21.3.0'"
if dep not in g:
    m = re.search(r"dependencies\s*\{", g)
    if not m:
        raise SystemExit("Could not find dependencies block in app/build.gradle")
    pos = m.end()
    g = g[:pos] + "\n    " + dep + g[pos:]
    gradle.write_text(g, encoding="utf-8")

# Create a Capacitor 6 native plugin using Google's AuthorizationClient.
activity = next(Path("android/app/src/main/java").rglob("MainActivity.java"), None)
if activity is None:
    raise SystemExit("MainActivity.java not found")
m = re.search(r"^package\s+([^;]+);", activity.read_text(encoding="utf-8"), re.M)
if not m:
    raise SystemExit("Could not determine Android package")
package = m.group(1).strip()
folder = Path("android/app/src/main/java") / Path(*package.split(".")) / "plugins"
folder.mkdir(parents=True, exist_ok=True)
source = r"""package __PACKAGE__.plugins;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

@CapacitorPlugin(name = "LulluDriveAuth", requestCodes = {10092})
public class LulluDriveAuthPlugin extends Plugin {
    private static final int DRIVE_AUTH_REQUEST = 10092;
    private static final String DRIVE_APPDATA = "https://www.googleapis.com/auth/drive.appdata";
    private String pendingCallbackId;

    @PluginMethod
    public void getAccessToken(PluginCall call) {
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(DRIVE_APPDATA)))
            .build();

        Identity.getAuthorizationClient(getActivity()).authorize(request)
            .addOnSuccessListener(result -> {
                if (result.hasResolution()) {
                    if (Boolean.TRUE.equals(call.getBoolean("silent", false))) {
                        call.reject("Google Drive permission needs the user.");
                        return;
                    }
                    pendingCallbackId = call.getCallbackId();
                    saveCall(call);
                    try {
                        getActivity().startIntentSenderForResult(
                            result.getPendingIntent().getIntentSender(),
                            DRIVE_AUTH_REQUEST, null, 0, 0, 0
                        );
                    } catch (Exception e) {
                        call.reject("Could not open Google Drive permission screen: " + e.getMessage());
                    }
                } else {
                    resolveToken(call, result);
                }
            })
            .addOnFailureListener(e -> call.reject("Google Drive authorization failed: " + e.getMessage()));
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        super.handleOnActivityResult(requestCode, resultCode, data);
        if (requestCode != DRIVE_AUTH_REQUEST) return;
        PluginCall call = pendingCallbackId == null ? null : bridge.getSavedCall(pendingCallbackId);
        pendingCallbackId = null;
        if (call == null) return;
        if (data == null) {
            call.reject("Google Drive permission was cancelled.");
            return;
        }
        try {
            AuthorizationResult result = Identity.getAuthorizationClient(getContext())
                .getAuthorizationResultFromIntent(data);
            resolveToken(call, result);
        } catch (Exception e) {
            call.reject("Google Drive authorization did not complete: " + e.getMessage());
        }
    }

    private void resolveToken(PluginCall call, AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null || token.isEmpty()) {
            call.reject("Google did not return a Drive access token.");
            return;
        }
        JSObject out = new JSObject();
        out.put("accessToken", token);
        call.resolve(out);
    }
}
""".replace("__PACKAGE__", package)
(folder / "LulluDriveAuthPlugin.java").write_text(source, encoding="utf-8")

# Register the custom plugin before Capacitor initializes its bridge.
text = activity.read_text(encoding="utf-8")
import_line = f"import {package}.plugins.LulluDriveAuthPlugin;"
if import_line not in text:
    text = text.replace(f"package {package};", f"package {package};\n\n{import_line}", 1)
if "registerPlugin(LulluDriveAuthPlugin.class);" not in text:
    marker = "        super.onCreate(savedInstanceState);"
    if marker not in text:
        raise SystemExit("Could not find super.onCreate in MainActivity")
    text = text.replace(marker, "        registerPlugin(LulluDriveAuthPlugin.class);\n" + marker, 1)
activity.write_text(text, encoding="utf-8")
print("Google Drive native authorization plugin, dependency, and registration installed.")
