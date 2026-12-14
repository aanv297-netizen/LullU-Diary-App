(function () {
  "use strict";
  if (window.__lulluDriveBackupLoaded) return;
  window.__lulluDriveBackupLoaded = true;

  var WEB_CLIENT_ID = "790336556610-j9hc5mp5ss7asmksd4lhghqucr1n04s7.apps.googleusercontent.com";
  var DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
  var BACKUP_NAME = "LULLU_DIARY_BACKUP.enc";
  var DB_NAME = "luluDocFiles"; // must match the app's own document database name
  var STORE_NAME = "files";
  var KEY_DB = "lulluBackupSecurity";
  var KEY_STORE = "settings";
  var KDF_ROUNDS = 310000;
  var token = null, tokenExpires = 0, nativeToken = null, nativeTokenExpires = 0, gisClient = null, busy = false, rerun = false, restoring = false, dirtyTimer = null;
  var lastBackup = localStorage.getItem("__lulluBackupLastAt") || "";
  var connected = false;

  function ml() { return localStorage.getItem("luluShoppingDiaryLang") === "ml"; }
  function tr(en, mm) { return ml() ? mm : en; }
  function b64(bytes) {
    var bin = "", a = new Uint8Array(bytes);
    for (var i = 0; i < a.length; i += 0x8000) bin += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function decodeB64(s) {
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function openKeyDb() {
    return new Promise(function (resolve, reject) {
      var r = indexedDB.open(KEY_DB, 1);
      r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains(KEY_STORE)) r.result.createObjectStore(KEY_STORE); };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }
  function keyGet(k) {
    return openKeyDb().then(function (d) { return new Promise(function (resolve, reject) {
      var r = d.transaction(KEY_STORE, "readonly").objectStore(KEY_STORE).get(k);
      r.onsuccess = function () { d.close(); resolve(r.result); };
      r.onerror = function () { d.close(); reject(r.error); };
    }); });
  }
  function keySet(k, v) {
    return openKeyDb().then(function (d) { return new Promise(function (resolve, reject) {
      var t = d.transaction(KEY_STORE, "readwrite"); t.objectStore(KEY_STORE).put(v, k);
      t.oncomplete = function () { d.close(); resolve(); };
      t.onerror = function () { d.close(); reject(t.error); };
    }); });
  }
  function deriveKey(password, salt) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]).then(function (base) {
      return crypto.subtle.deriveKey({name:"PBKDF2", salt:salt, iterations:KDF_ROUNDS, hash:"SHA-256"},
        base, {name:"AES-GCM", length:256}, false, ["encrypt","decrypt"]);
    });
  }
  function savePassword(password) {
    if (!password || password.length < 8) return Promise.reject(new Error(tr("Use at least 8 characters for the backup password.","Backup password കുറഞ്ഞത് 8 അക്ഷരമെങ്കിലും വേണം.")));
    var salt = crypto.getRandomValues(new Uint8Array(16));
    return deriveKey(password, salt).then(function (key) {
      return Promise.all([keySet("cryptoKey", key), keySet("salt", b64(salt))]);
    });
  }
  function getStoredKey() {
    return Promise.all([keyGet("cryptoKey"), keyGet("salt")]).then(function (a) {
      return a[0] && a[1] ? {key:a[0], salt:a[1]} : null;
    });
  }
  function idbSnapshot() {
    return new Promise(function (resolve) {
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains(STORE_NAME)) r.result.createObjectStore(STORE_NAME); };
      r.onerror = function () { resolve({}); };
      r.onsuccess = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains(STORE_NAME)) { d.close(); resolve({}); return; }
        var t = d.transaction(STORE_NAME, "readonly"), st = t.objectStore(STORE_NAME);
        var kr = st.getAllKeys(), vr = st.getAll();
        t.oncomplete = function () { var o = {}; (kr.result || []).forEach(function (k, i) { o[String(k)] = vr.result[i]; }); d.close(); resolve(o); };
        t.onerror = function () { d.close(); resolve({}); };
      };
    });
  }
  function blobToData(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve({__lulluBlob: String(fr.result).split(",")[1] || "", type:blob.type || "application/octet-stream"}); };
      fr.onerror = function () { reject(fr.error || new Error("File read failed")); };
      fr.readAsDataURL(blob);
    });
  }
  function pack(v) {
    if (v instanceof Blob) return blobToData(v);
    if (Array.isArray(v)) return Promise.all(v.map(pack));
    if (v && typeof v === "object") {
      var keys = Object.keys(v), out = {};
      return Promise.all(keys.map(function (k) { return pack(v[k]).then(function (x) { out[k] = x; }); })).then(function () { return out; });
    }
    return Promise.resolve(v);
  }
  function unpack(v) {
    if (Array.isArray(v)) return Promise.all(v.map(unpack));
    if (v && typeof v === "object") {
      if (Object.prototype.hasOwnProperty.call(v, "__lulluBlob")) return Promise.resolve(new Blob([decodeB64(v.__lulluBlob)], {type:v.type || "application/octet-stream"}));
      var keys = Object.keys(v), out = {};
      return Promise.all(keys.map(function (k) { return unpack(v[k]).then(function (x) { out[k] = x; }); })).then(function () { return out; });
    }
    return Promise.resolve(v);
  }
  function snapshot() {
    var ls = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf("__lulluBackup") !== 0) ls[k] = localStorage.getItem(k);
    }
    return idbSnapshot().then(function (files) { return pack(files).then(function (packedFiles) {
      return {format:"LULLU-DIARY", version:1, createdAt:new Date().toISOString(), localStorage:ls, documents:packedFiles};
    }); });
  }
  function encryptPayload(payload, keyInfo) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var bytes = new TextEncoder().encode(JSON.stringify(payload));
    return crypto.subtle.encrypt({name:"AES-GCM", iv:iv}, keyInfo.key, bytes).then(function (cipher) {
      return JSON.stringify({format:"LULLU-DIARY-ENCRYPTED",version:1,kdf:"PBKDF2-SHA256",iterations:KDF_ROUNDS,
        salt:keyInfo.salt,iv:b64(iv),data:b64(cipher)});
    });
  }
  function decryptPayload(text, password) {
    var env = JSON.parse(text);
    if (env.format !== "LULLU-DIARY-ENCRYPTED" || env.version !== 1) throw new Error(tr("Unsupported backup file.","ഈ backup version പിന്തുണയ്ക്കുന്നില്ല."));
    var key;
    return deriveKey(password, decodeB64(env.salt)).then(function (k) {
      key = k;
      return crypto.subtle.decrypt({name:"AES-GCM",iv:decodeB64(env.iv)},key,decodeB64(env.data));
    }, function (e) { throw e; }).catch(function (e) {
      if (e && e.name === "OperationError") throw new Error(tr("Wrong LULLU Backup Password, or the backup is damaged. Your data on this phone was not changed.","LULLU Backup Password തെറ്റാണ്, അല്ലെങ്കിൽ backup കേടായി. ഈ ഫോണിലെ data മാറ്റിയിട്ടില്ല."));
      throw e;
    }).then(function (plain) {
      var data = JSON.parse(new TextDecoder().decode(plain));
      if (data.format !== "LULLU-DIARY" || data.version !== 1 || !data.localStorage) throw new Error("Invalid LULLU backup contents.");
      return {data:data, key:key, salt:env.salt};
    });
  }
  function restoreLocal(data) {
    return unpack(data.documents || {}).then(function (files) {
      var previous = {};
      for (var i = 0; i < localStorage.length; i++) { var pk = localStorage.key(i); if (pk && pk.indexOf("__lulluBackup") !== 0) previous[pk] = localStorage.getItem(pk); }
      function rollback() {
        try {
          Object.keys(localStorage).forEach(function (k) { if (k.indexOf("__lulluBackup") !== 0) localStorage.removeItem(k); });
          Object.keys(previous).forEach(function (k) { localStorage.setItem(k, previous[k]); });
        } catch (e) {}
      }
      restoring = true;
      clearTimeout(dirtyTimer);
      // 1) Write the documents first in ONE transaction: if it fails nothing changes.
      return new Promise(function (resolve, reject) {
        var r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains(STORE_NAME)) r.result.createObjectStore(STORE_NAME); };
        r.onerror = function () { reject(r.error); };
        r.onsuccess = function () {
          var d = r.result, t = d.transaction(STORE_NAME, "readwrite"), st = t.objectStore(STORE_NAME), names = Object.keys(files);
          st.clear();
          names.forEach(function (k) { st.put(files[k], k); });
          t.oncomplete = function () {
            var c = d.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).count();
            c.onsuccess = function () { d.close(); c.result === names.length ? resolve() : reject(new Error("Document check failed after restore.")); };
            c.onerror = function () { d.close(); reject(c.error); };
          };
          t.onerror = function () { d.close(); reject(t.error); };
          t.onabort = function () { d.close(); reject(t.error || new Error("Document restore was aborted.")); };
        };
      }).then(function () {
        // 2) Then replace the records; if that fails put the previous records back.
        try {
          Object.keys(localStorage).forEach(function (k) { if (k.indexOf("__lulluBackup") !== 0) localStorage.removeItem(k); });
          Object.keys(data.localStorage).forEach(function (k) { localStorage.setItem(k, data.localStorage[k]); });
        } catch (e) { rollback(); throw e; }
      }).then(function () { restoring = false; }, function (e) { restoring = false; throw e; });
    });
  }
  function withTimeout(promise, ms, msg) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error(msg)); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }
  function nativeAvailable() { return !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LulluDriveAuth); }
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.defer = true;
      s.onload = resolve; s.onerror = function () { reject(new Error("Google sign-in library could not load.")); };
      document.head.appendChild(s);
    });
  }
  function getToken(fromClick) {
    if (nativeAvailable()) {
      if (nativeToken && Date.now() < nativeTokenExpires - 60000) return Promise.resolve(nativeToken);
      if (!fromClick && !localStorage.getItem("__lulluBackupConnected")) return Promise.reject(new Error(tr("Tap Connect Google Drive to renew access.","Drive access പുതുക്കാൻ Connect Google Drive അമർത്തുക.")));
      return withTimeout(window.Capacitor.Plugins.LulluDriveAuth.getAccessToken({silent: !fromClick}), fromClick ? 90000 : 15000, tr("Google sign-in did not respond. Check the Google OAuth Android client (package com.lullu.diary and this APK's SHA-1), then try Connect Google Drive again.","Google sign-in പ്രതികരിച്ചില്ല. Google OAuth Android client (com.lullu.diary, ഈ APK-യുടെ SHA-1) പരിശോധിച്ച് വീണ്ടും Connect Google Drive അമർത്തുക.")).then(function (r) {
        nativeToken = r.accessToken; nativeTokenExpires = Date.now() + 50 * 60 * 1000; connected = true;
        localStorage.setItem("__lulluBackupConnected","1"); return nativeToken;
      }, function (e) {
        throw new Error(!fromClick ? tr("Tap Connect Google Drive to renew access.","Drive access പുതുക്കാൻ Connect Google Drive അമർത്തുക.") : ((e && e.message) || "Google authorization failed."));
      });
    }
    if (token && Date.now() < tokenExpires - 60000) return Promise.resolve(token);
    var renewMsg = tr("Tap Connect Google Drive to renew access.","Drive access പുതുക്കാൻ Connect Google Drive അമർത്തുക.");
    if (!fromClick) {
      // Web/PWA: a token lasts ~1 hour and can only be renewed from a user tap. Remember that a backup is owed
      // and renew automatically on the next tap anywhere in the app (no extra button press needed).
      if (localStorage.getItem("__lulluBackupConnected")) armGestureRenew();
      return Promise.reject(new Error(renewMsg));
    }
    return webToken(localStorage.getItem("__lulluBackupConnected") ? "" : "consent");
  }
  // Web (Safari/iPad): full-page sign-in instead of a popup, which Safari often blocks (blank page).
  function webTokenRedirect(prompt) {
    try {
      var saved = JSON.parse(localStorage.getItem("__lulluWebToken") || "null");
      if (saved && saved.t && Date.now() < saved.e - 60000) {
        token = saved.t; tokenExpires = saved.e; connected = true;
        localStorage.setItem("__lulluBackupConnected", "1");
        return Promise.resolve(token);
      }
    } catch (e) {}
    var url = "https://accounts.google.com/o/oauth2/v2/auth"
      + "?client_id=" + encodeURIComponent(WEB_CLIENT_ID)
      + "&redirect_uri=" + encodeURIComponent(location.origin + location.pathname)
      + "&response_type=token"
      + "&scope=" + encodeURIComponent(DRIVE_SCOPE)
      + "&prompt=" + encodeURIComponent(prompt === "" ? "none" : (prompt || "select_account"));
    location.href = url;
    return new Promise(function () {}); // the page leaves for Google and comes back
  }
  function webToken(prompt) {
    if (window.__lulluRedirectSignIn !== false) return webTokenRedirect(prompt);
    return withTimeout(loadGis().then(function () { return new Promise(function (resolve, reject) {
      gisClient = google.accounts.oauth2.initTokenClient({client_id:WEB_CLIENT_ID,scope:DRIVE_SCOPE,callback:function (r) {
        if (r && r.access_token) { token = r.access_token; tokenExpires = Date.now() + Number(r.expires_in || 3600) * 1000; connected = true; localStorage.setItem("__lulluBackupConnected","1"); resolve(token); }
        else reject(new Error((r && r.error_description) || "Google authorization failed."));
      },error_callback:function (e) { reject(new Error(e.message || "Google authorization cancelled.")); }});
      gisClient.requestAccessToken({prompt:prompt});
    }); }), 90000, tr("Google sign-in did not respond. Try Connect Google Drive again.","Google sign-in പ്രതികരിച്ചില്ല. Connect Google Drive വീണ്ടും അമർത്തുക."));
  }
  var gestureArmed = false;
  function armGestureRenew() {
    if (gestureArmed || nativeAvailable()) return;
    gestureArmed = true;
    loadGis().catch(function () {}); // make sure the library is ready before the tap
    var types = ["pointerup", "touchend", "click"];
    function onTap() {
      types.forEach(function (t) { document.removeEventListener(t, onTap, true); });
      gestureArmed = false;
      if (!(window.google && google.accounts && google.accounts.oauth2)) return; // library not ready; try again on the next backup
      // Called inside the tap so the browser allows Google's small sign-in window. No consent screen: it was granted before.
      webToken("").then(function () { backup(false); }).catch(function () {});
    }
    types.forEach(function (t) { document.addEventListener(t, onTap, true); });
  }
  function driveFetch(url, options, access) {
    options = options || {}; options.headers = Object.assign({}, options.headers || {}, {Authorization:"Bearer "+access});
    return fetch(url, options).then(function (r) { if (!r.ok) return r.text().then(function (t) { throw new Error("Drive error "+r.status+": "+t.slice(0,250)); }); return r; });
  }
  function findBackup(access) {
    var q = encodeURIComponent("name='"+BACKUP_NAME+"' and trashed=false");
    return driveFetch("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q="+q+"&fields=files(id,name,modifiedTime)",{},access)
      .then(function (r) { return r.json(); }).then(function (j) { return j.files && j.files[0] ? j.files[0] : null; });
  }
  function uploadBackup(text, access) {
    return findBackup(access).then(function (file) {
      if (file) return driveFetch("https://www.googleapis.com/upload/drive/v3/files/"+encodeURIComponent(file.id)+"?uploadType=media",
        {method:"PATCH",headers:{"Content-Type":"application/json"},body:text},access).then(function (r) { return r.json(); });
      var boundary = "lullu_"+Date.now()+"_"+Math.random().toString(16).slice(2);
      var meta = JSON.stringify({name:BACKUP_NAME,parents:["appDataFolder"],mimeType:"application/json"});
      var body = "--"+boundary+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"+meta+
        "\r\n--"+boundary+"\r\nContent-Type: application/json\r\n\r\n"+text+"\r\n--"+boundary+"--";
      return driveFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime",
        {method:"POST",headers:{"Content-Type":"multipart/related; boundary="+boundary},body:body},access).then(function (r) { return r.json(); });
    });
  }
  function sha256Hex(text) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (h) {
      return Array.prototype.map.call(new Uint8Array(h), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    });
  }
  function backup(fromClick) {
    if (restoring) return Promise.resolve();
    if (busy) { rerun = true; return Promise.resolve(); }
    busy = true; rerun = false;
    var skipped = false;
    setStatus(tr("Preparing encrypted backup…","Encrypted backup തയ്യാറാക്കുന്നു…"));
    return getStoredKey().then(function (keyInfo) {
      if (!keyInfo) throw new Error(tr("Set your LULLU Backup Password first.","ആദ്യം LULLU Backup Password സജ്ജമാക്കുക."));
      if (!navigator.onLine) { var oe = new Error(tr("No internet.","ഇന്റർനെറ്റ് ഇല്ല.")); oe.offline = true; throw oe; }
      return getToken(!!fromClick).then(function (access) {
        // Never let a fresh/empty phone silently overwrite an existing cloud backup.
        if (localStorage.getItem("__lulluBackupLastAt")) return access;
        return findBackup(access).then(function (existing) {
          if (!existing) return access;
          if (!fromClick) { var ge = new Error(tr("A backup already exists in this Google account. Use Restore Backup, or tap Back Up Now to replace it.","ഈ Google അക്കൗണ്ടിൽ backup ഇതിനകം ഉണ്ട്. Restore ചെയ്യുക, അല്ലെങ്കിൽ മാറ്റിസ്ഥാപിക്കാൻ Back Up Now അമർത്തുക.")); ge.guard = true; throw ge; }
          if (!confirm(tr("A backup already exists in this Google account. Replace it with this phone's data?","ഈ Google അക്കൗണ്ടിൽ backup ഇതിനകം ഉണ്ട്. ഈ ഫോണിലെ data ഉപയോഗിച്ച് മാറ്റിസ്ഥാപിക്കണോ?"))) { var ce = new Error(tr("Backup cancelled.","Backup റദ്ദാക്കി.")); ce.guard = true; throw ce; }
          return access;
        });
      }).then(function (access) { return snapshot().then(function (data) {
        var stable = JSON.stringify({l:data.localStorage,d:data.documents});
        return sha256Hex(stable).then(function (hash) {
          if (!fromClick && hash === localStorage.getItem("__lulluBackupLastHash") && !localStorage.getItem("__lulluBackupPending")) { skipped = true; return null; }
          return encryptPayload(data,keyInfo).then(function (encrypted) { return uploadBackup(encrypted,access); }).then(function () {
            localStorage.setItem("__lulluBackupLastHash", hash);
          });
        });
      }); });
    }).then(function () {
      if (skipped) { setStatus(lastBackup ? tr("Backup up to date: ","Backup പുതിയതാണ്: ")+new Date(lastBackup).toLocaleString() : ""); return; }
      lastBackup = new Date().toISOString(); localStorage.setItem("__lulluBackupLastAt",lastBackup);
      localStorage.removeItem("__lulluBackupPending");
      setStatus(tr("Backup complete: ","Backup പൂർത്തിയായി: ")+new Date(lastBackup).toLocaleString());
    }).catch(function (e) {
      // Local data is never touched by a failed backup. Remember that a backup is still owed.
      if (e && (e.offline || e instanceof TypeError || !navigator.onLine)) {
        localStorage.setItem("__lulluBackupPending","1");
        setStatus(tr("Backup pending – will retry when internet returns.","Backup കാത്തിരിക്കുന്നു – ഇന്റർനെറ്റ് വരുമ്പോൾ വീണ്ടും ശ്രമിക്കും."));
      } else {
        if (!e.guard && /password|Connect Google Drive|Drive access/i.test(e.message) === false) localStorage.setItem("__lulluBackupPending","1");
        setStatus(tr("Backup not completed: ","Backup പൂർത്തിയായില്ല: ")+e.message);
      }
    }).then(function () { busy = false; if (rerun) { rerun = false; scheduleBackup(); } });
  }
  function restore(fromClick) {
    if (busy) return;
    var password = document.getElementById("lulluBackupPassword").value;
    if (!password) { setStatus(tr("Enter your LULLU Backup Password to restore.","Restore ചെയ്യാൻ LULLU Backup Password നൽകുക.")); return; }
    busy = true; setStatus(tr("Looking for your encrypted backup…","Encrypted backup തിരയുന്നു…"));
    getToken(!!fromClick).then(findBackup).then(function (file) {
      if (!file) throw new Error(tr("No LULLU backup found in this Google account.","ഈ Google അക്കൗണ്ടിൽ LULLU backup കണ്ടെത്തിയില്ല."));
      return getToken(!!fromClick).then(function (access) {
        return driveFetch("https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(file.id)+"?alt=media",{},access)
          .then(function (r) { return r.text(); });
      });
    }).then(function (text) { return decryptPayload(text,password); }).then(function (result) {
      if (!confirm(tr("Restore will replace the current diary data on this phone. Continue?","Restore ചെയ്താൽ ഈ ഫോണിലെ നിലവിലെ diary data മാറ്റിസ്ഥാപിക്കും. തുടരണോ?"))) throw new Error(tr("Restore cancelled.","Restore റദ്ദാക്കി."));
      return restoreLocal(result.data).then(function () {
        return Promise.all([keySet("cryptoKey",result.key),keySet("salt",result.salt)]);
      });
    }).then(function () {
      localStorage.setItem("__lulluBackupLastAt", new Date().toISOString());
      setStatus(tr("Restore complete. Reloading the diary…","Restore പൂർത്തിയായി. Diary വീണ്ടും തുറക്കുന്നു…"));
      setTimeout(function () { location.reload(); },800);
    }).catch(function (e) { setStatus(tr("Restore failed: ","Restore പരാജയപ്പെട്ടു: ")+e.message); })
      .finally(function () { busy = false; });
  }
  function setStatus(s) { var el=document.getElementById("lulluBackupStatus"); if(el) el.textContent=s; }
  function createUi() {
    var css = document.createElement("style");
    css.textContent = "#lulluBackupFab{position:fixed;right:14px;bottom:16px;z-index:99990;background:#6d1d38;color:#fff;border:2px solid #c99a35;border-radius:24px;padding:11px 15px;font-weight:800;box-shadow:0 4px 16px #0003}#lulluBackupModal{display:none;position:fixed;inset:0;z-index:99999;background:#0009;align-items:center;justify-content:center;padding:16px;font-family:Arial,sans-serif}#lulluBackupCard{width:min(420px,100%);background:#fffdfb;border:1px solid #c99a35;border-radius:18px;padding:18px;color:#35101f;box-shadow:0 12px 40px #0005}#lulluBackupCard h3{margin:0 0 8px;color:#6d1d38}#lulluBackupCard p{font-size:13px;line-height:1.45}#lulluBackupCard input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #bba6ad;border-radius:9px;margin:8px 0 12px;font-size:16px}#lulluBackupCard button{border:0;border-radius:9px;padding:10px 12px;margin:4px 3px 4px 0;background:#6d1d38;color:white;font-weight:700}#lulluBackupCard button.alt{background:#f1e6d8;color:#451628;border:1px solid #c99a35}#lulluBackupStatus{font-size:12px;overflow-wrap:anywhere;margin-top:10px;color:#4b3340}";
    document.head.appendChild(css);
    var fab=document.createElement("button");fab.id="lulluBackupFab";fab.textContent="☁ Backup";fab.type="button";
    var modal=document.createElement("div");modal.id="lulluBackupModal";
    modal.innerHTML='<div id="lulluBackupCard"><h3>LULLU DIARY — Backup</h3><p id="lulluBackupIntro"></p><label id="lulluBackupPwLabel" for="lulluBackupPassword"></label><input id="lulluBackupPassword" type="password" autocomplete="new-password"><div><button id="lulluBackupSavePw"></button><button id="lulluBackupConnect" class="alt"></button></div><div><button id="lulluBackupNow"></button><button id="lulluBackupRestore" class="alt"></button></div><button id="lulluBackupClose" class="alt"></button><p id="lulluBackupStatus"></p></div>';
    document.body.appendChild(fab);document.body.appendChild(modal);
    function labels() {
      document.getElementById("lulluBackupIntro").textContent=tr("Encrypted backup goes to this phone’s own Google Drive account. Your diary is not sent to a LULLU server.","Encrypted backup ഈ ഫോണിന്റെ സ്വന്തം Google Drive അക്കൗണ്ടിലേക്കാണ് പോകുന്നത്. Diary data LULLU server-ലേക്ക് അയക്കില്ല.");
      document.getElementById("lulluBackupPwLabel").textContent=tr("LULLU Backup Password (not your Google password)","LULLU Backup Password (Google password അല്ല)");
      document.getElementById("lulluBackupSavePw").textContent=tr("Save Password","Password സേവ് ചെയ്യുക");
      document.getElementById("lulluBackupConnect").textContent=tr("Connect Google Drive","Google Drive ബന്ധിപ്പിക്കുക");
      document.getElementById("lulluBackupNow").textContent=tr("Back Up Now","ഇപ്പോൾ Backup");
      document.getElementById("lulluBackupRestore").textContent=tr("Restore Backup","Backup Restore");
      document.getElementById("lulluBackupClose").textContent=tr("Close","അടയ്ക്കുക");
    }
    labels();
    fab.onclick=function(){modal.style.display="flex";};
    document.getElementById("lulluBackupClose").onclick=function(){modal.style.display="none";};
    modal.onclick=function(e){if(e.target===modal)modal.style.display="none";};
    document.getElementById("lulluBackupSavePw").onclick=function(){
      var p=document.getElementById("lulluBackupPassword").value;
      getStoredKey().then(function(existing){
        if(existing && !confirm(tr("Changing the backup password will make older cloud backups unreadable with the new password. Continue?","Backup password മാറ്റിയാൽ പഴയ cloud backup പുതിയ password ഉപയോഗിച്ച് തുറക്കാൻ കഴിയില്ല. തുടരണോ?"))) return;
        return savePassword(p).then(function(){setStatus(tr("Backup password saved securely on this device.","Backup password ഈ ഉപകരണത്തിൽ സുരക്ഷിതമായി സേവ് ചെയ്തു."));});
      }).catch(function(e){setStatus(e.message);});
    };
    document.getElementById("lulluBackupConnect").onclick=function(){
      getToken(true).then(function(){setStatus(tr("Google Drive connected. This device will use its selected Google account.","Google Drive ബന്ധിപ്പിച്ചു. ഈ ഫോണിലെ തിരഞ്ഞെടുത്ത Google അക്കൗണ്ട് ഉപയോഗിക്കും."));})
        .catch(function(e){setStatus(e.message);});
    };
    document.getElementById("lulluBackupNow").onclick=function(){backup(true);};
    document.getElementById("lulluBackupRestore").onclick=function(){
      if(!confirm(tr("Restore will replace data on this phone. Continue?","Restore ഈ ഫോണിലെ data മാറ്റും. തുടരണോ?")))return;
      restore(true);
    };
    getStoredKey().then(function(k){if(k)setStatus(tr("Backup password is ready on this device.","ഈ ഉപകരണത്തിൽ Backup password തയ്യാറാണ്."));});
  }
  function scheduleBackup() {
    if (restoring) return;
    clearTimeout(dirtyTimer);
    dirtyTimer=setTimeout(function(){backup(false);},3500);
  }
  try {
    var proto=Storage.prototype, oldSet=proto.setItem, oldRemove=proto.removeItem, oldClear=proto.clear;
    proto.setItem=function(k,v){var r=oldSet.call(this,k,v);if(this===localStorage && String(k).indexOf("__lulluBackup")!==0)scheduleBackup();return r;};
    proto.removeItem=function(k){var r=oldRemove.call(this,k);if(this===localStorage)scheduleBackup();return r;};
    proto.clear=function(){var r=oldClear.call(this);if(this===localStorage)scheduleBackup();return r;};
  } catch(e) {}
  try {
    var os = IDBObjectStore.prototype;
    ["put","add","delete","clear"].forEach(function (m) {
      var orig = os[m];
      os[m] = function () {
        var res = orig.apply(this, arguments);
        try { var tx = this.transaction; if (tx && tx.db && tx.db.name === DB_NAME) tx.addEventListener("complete", scheduleBackup); } catch (e) {}
        return res;
      };
    });
  } catch(e) {}
  window.addEventListener("online",function(){backup(false);});
  document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")backup(false);});
  window.addEventListener("load",function(){createUi();setTimeout(function(){backup(false);},2500);});
})();