package io.github.machuthram.deskroom;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Deskroom for Android: your own Deskroom full screen, with the phone's Back key working inside it. It asks for the
 * address once and keeps only that. Pages get no bridge into the app, so a page can't change the address or reach the phone.
 */
public class MainActivity extends Activity {
    static final int PICK_FILES = 1;
    WebView web;
    SharedPreferences prefs;
    ValueCallback<Uri[]> fileCallback;
    String home;       // the address, like https://myserver:8443/
    AlertDialog shown; // one question on screen at a time

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = getSharedPreferences("deskroom", MODE_PRIVATE);
        web = new WebView(this);
        web.setBackgroundColor(0xff1b1b2b); // Deskroom's own colour while a page loads, not a white flash
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setUserAgentString(s.getUserAgentString() + " DeskroomApp/1"); // Deskroom's phone layout moves its home bar for the app
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true); // other servers' pages in Deskroom's windows keep their sign-in
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener(new Downloads());
        setContentView(web);
        hideStatusBar(); // only once the screen exists: asking earlier crashes on some Android versions
        home = prefs.getString("address", null);
        if (home == null) askAddress(); else web.loadUrl(home); // opened by the app, so the browser's sign-in cookie goes along
    }

    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); } // stay signed in when Android stops the app

    // ----- the address: asked once; changed from the Back question, or when Deskroom can't be opened -----
    void askAddress() {
        final EditText field = new EditText(this);
        field.setHint("https://myserver:8443");
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        field.setSingleLine(true);
        if (home != null) field.setText(home);
        final TextView note = new TextView(this);
        note.setText("The address you open Deskroom at in a browser. Use https:// if you can: over http://, others on the same network can read what you send.");
        note.setPadding(0, 24, 0, 0);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(60, 20, 60, 0);
        box.addView(field, new LinearLayout.LayoutParams(-1, -2));
        box.addView(note, new LinearLayout.LayoutParams(-1, -2));
        final AlertDialog d = new AlertDialog.Builder(this).setTitle("Your Deskroom's address").setView(box).setCancelable(false)
            .setPositiveButton("Open", null) // its click is set below, so a wrong address keeps the box open
            .setNegativeButton(home == null ? "Close" : "Cancel", new DialogInterface.OnClickListener() {
                public void onClick(DialogInterface x, int w) { if (home == null) finish(); } })
            .create();
        d.setOnShowListener(new DialogInterface.OnShowListener() { public void onShow(DialogInterface x) {
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(new View.OnClickListener() { public void onClick(View v) {
                try { open(Address.parse(field.getText().toString())); d.dismiss(); }
                catch (IllegalArgumentException e) { note.setText(e.getMessage()); }
            } });
        } });
        show(d);
    }

    void open(String address) {
        home = address;
        prefs.edit().putString("address", address).apply();
        web.loadUrl(address);
    }

    void show(AlertDialog d) {
        if (isFinishing()) return; // a page error arriving after Close: a dialog now would crash the app
        if (shown != null && shown.isShowing()) shown.dismiss();
        shown = d;
        d.show();
    }

    void problem(String what) {
        show(new AlertDialog.Builder(this).setTitle("Can't open Deskroom").setMessage(what + "\n\n" + home).setCancelable(false)
            .setPositiveButton("Try Again", new DialogInterface.OnClickListener() { public void onClick(DialogInterface d, int w) { web.loadUrl(home); } })
            .setNeutralButton("Change Address", new DialogInterface.OnClickListener() { public void onClick(DialogInterface d, int w) { askAddress(); } })
            .setNegativeButton("Close", new DialogInterface.OnClickListener() { public void onClick(DialogInterface d, int w) { finish(); } })
            .create());
    }

    void askClose() {
        show(new AlertDialog.Builder(this).setTitle("Close Deskroom?")
            .setPositiveButton("Close", new DialogInterface.OnClickListener() { public void onClick(DialogInterface d, int w) { finish(); } })
            .setNegativeButton("Stay", null)
            .setNeutralButton("Change Address", new DialogInterface.OnClickListener() { public void onClick(DialogInterface d, int w) { askAddress(); } })
            .create());
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.deskroomBack ? deskroomBack() : null", new ValueCallback<String>() {
            @Override public void onReceiveValue(String r) {
                if ("true".equals(r)) return;                                         // Deskroom went back a step
                if (!"false".equals(r) && web.canGoBack()) { web.goBack(); return; } // a page that isn't Deskroom's
                askClose();                                                           // Deskroom's home screen
            }
        });
    }

    void hideStatusBar() { // Deskroom draws its own status bar; the phone's navigation stays, so Back and Home work
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getDecorView().getWindowInsetsController();
            if (c != null) { c.hide(WindowInsets.Type.statusBars()); c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); }
        } else getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
    }
    @Override public void onWindowFocusChanged(boolean focus) { super.onWindowFocusChanged(focus); if (focus) hideStatusBar(); }

    boolean inside(Uri u) { return home != null && u != null && u.getHost() != null && u.getHost().equalsIgnoreCase(Uri.parse(home).getHost()); }

    class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (!r.isForMainFrame() || inside(r.getUrl())) return false;
            try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception e) { /* nothing on the phone opens it */ }
            return true; // other sites open in the phone's browser
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) problem("Deskroom didn't answer (" + e.getDescription() + "). Is the server on, and can this phone reach it, for example over Tailscale?");
        }
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse res) {
            if (r.isForMainFrame() && res.getStatusCode() == 403 && inside(r.getUrl()))
                problem("Deskroom turned this phone away. It only lets in the addresses on its DESKROOM_ALLOW list: this machine and private networks, unless that was changed.");
        }
        @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) {
            h.cancel(); // never open a page whose certificate fails
            if (inside(Uri.parse(e.getUrl())))
                problem("This phone doesn't trust the server's certificate, so the app won't open it. Self-signed certificates don't work here; Tailscale or a certificate from Let's Encrypt does.");
        }
    }

    class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            Intent pick = p.createIntent();
            if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try { startActivityForResult(pick, PICK_FILES); } catch (Exception e) { fileCallback = null; return false; }
            return true;
        }
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != PICK_FILES || fileCallback == null) return;
        Uri[] picked = WebChromeClient.FileChooserParams.parseResult(res, data);
        ClipData several = res == RESULT_OK && data != null ? data.getClipData() : null;
        if (several != null) { // more than one file: Android lists them here instead
            picked = new Uri[several.getItemCount()];
            for (int i = 0; i < picked.length; i++) picked[i] = several.getItemAt(i).getUri();
        }
        fileCallback.onReceiveValue(picked);
        fileCallback = null;
    }

    class Downloads implements DownloadListener { // files go to the phone's Downloads folder, fetched with the app's sign-in
        @Override public void onDownloadStart(String url, String ua, String disposition, String mime, long length) {
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) r.addRequestHeader("Cookie", cookie);
                r.addRequestHeader("User-Agent", ua);
                String name = URLUtil.guessFileName(url, disposition, mime);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
                Toast.makeText(MainActivity.this, "Downloading " + name, Toast.LENGTH_SHORT).show();
            } catch (Exception e) { Toast.makeText(MainActivity.this, "Couldn't download it: " + e.getMessage(), Toast.LENGTH_LONG).show(); }
        }
    }
}
