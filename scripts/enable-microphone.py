from pathlib import Path
import re

manifest = Path('android/app/src/main/AndroidManifest.xml')
if not manifest.exists():
    raise SystemExit(f'Android manifest not found: {manifest}')
xml = manifest.read_text(encoding='utf-8')
permission = '<uses-permission android:name="android.permission.RECORD_AUDIO" />'
if 'android.permission.RECORD_AUDIO' not in xml:
    xml = re.sub(r'(<manifest\b[^>]*>)', r'\1\n    ' + permission, xml, count=1)
manifest.write_text(xml, encoding='utf-8')

activities = list(Path('android/app/src/main/java').rglob('MainActivity.java'))
if not activities:
    raise SystemExit('MainActivity.java not found in generated Android project')
activity = activities[0]
java = activity.read_text(encoding='utf-8')
if 'android.permission.RECORD_AUDIO' not in java:
    imports = '''\nimport android.Manifest;\nimport android.content.pm.PackageManager;\nimport android.os.Bundle;\nimport androidx.core.app.ActivityCompat;\nimport androidx.core.content.ContextCompat;\n'''
    # Insert imports after package declaration.
    if re.search(r'^package\s+[^;]+;', java, flags=re.M):
        java = re.sub(r'(^package\s+[^;]+;)', r'\1' + imports, java, count=1, flags=re.M)
    else:
        java = imports + java
    method = '''\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        super.onCreate(savedInstanceState);\n        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)\n                != PackageManager.PERMISSION_GRANTED) {\n            ActivityCompat.requestPermissions(this,\n                    new String[]{Manifest.permission.RECORD_AUDIO}, 1001);\n        }\n    }\n'''
    if 'void onCreate(' not in java:
        pos = java.rfind('}')
        if pos < 0:
            raise SystemExit('Could not find end of MainActivity class')
        java = java[:pos] + method + java[pos:]
    activity.write_text(java, encoding='utf-8')

print('Microphone permission added to AndroidManifest and runtime permission request added to MainActivity.')
