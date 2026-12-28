package com.sma.retail.phone;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.sma.retail.phone.core.Server;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The till or the office of the web app as an app of its own. The pages do all the work; this finds the computer, checks that it is the right one, prints and saves files. */
public final class MainActivity extends Activity {
    /** The pages use what browsers know from this version of Chrome on. */
    private static final int OLDEST = 111;
    private static final String AT = "at", WHAT = "what", TILL = "till", OFFICE = "office";
    private static final int OPEN = 1, SAVE = 2;

    private final Handler later = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private SharedPreferences kept;
    private FrameLayout frame;
    private WebView web;
    private String at = "", page = "";
    private boolean till = true;
    private ValueCallback<Uri[]> chosen;
    private byte[] file;
    /** Counts the attempts, so that the answer of an older one is not listened to. */
    private int turn;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        kept = getSharedPreferences("app", MODE_PRIVATE);
        page = asset("page.js");
        frame = new FrameLayout(this);
        setContentView(frame);
        begin();
    }

    /** The till belongs to one address: its cart and unsent sales are kept under it. So once it has worked somewhere, only that address is tried. */
    private void begin() {
        String last = kept.getString(AT, "");
        List<String> all = last.isEmpty() ? Server.addresses(BuildConfig.URLS) : Collections.singletonList(last);
        if (all.isEmpty()) ask(""); else open(all, false);
    }

    private void open(List<String> addresses, boolean quiet) {
        int mine = ++turn;
        later.removeCallbacksAndMessages(null);
        if (!quiet) screen("Connecting…", addresses.get(0));
        work.execute(() -> {
            String why = "";
            for (String a : addresses) {
                try { Server.knock(a, BuildConfig.CODE); runOnUiThread(() -> { if (mine == turn && !isDestroyed()) show(a); }); return; }
                catch (Server.No e) { if (why.isEmpty()) why = e.getMessage(); }
            }
            String said = why;
            runOnUiThread(() -> { if (mine == turn && !isDestroyed()) trouble(said); });
        });
    }

    // ---------- the till itself ----------

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void show(String address) {
        PackageInfo made = WebView.getCurrentWebViewPackage();
        int version = made == null || made.versionName == null ? 0 : whole(made.versionName);
        if (version > 0 && version < OLDEST) { screen("This phone needs an update", "Open the Play Store, search for “Android System WebView” and update it. Then open this app again.", button("Try again", true, v -> begin())); return; }
        turn++;
        at = address;
        kept.edit().putString(AT, address).apply();
        String what = kept.getString(WHAT, "");
        if (what.isEmpty()) { choose(); return; }
        till = what.equals(TILL);
        if (till) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        close();
        try { web = new WebView(this); } catch (RuntimeException e) { screen("This phone cannot show SMA Retail", "“Android System WebView” is missing or switched off. Install it from the Play Store.", button("Try again", true, v -> begin())); return; }
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false); // the alarm at the door sounds here too
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        // Only pages of this shop's computer are ever shown here, so nobody else can reach this.
        web.addJavascriptInterface(new FromPage(), "SmaApp");
        web.setWebChromeClient(new Files());
        web.setWebViewClient(new Client());
        put(web);
        web.loadUrl(address + (till ? "/till" : "/"));
        web.requestFocus();
    }

    private void choose() {
        screen("What is this phone for?", "You can change it later with the Back key.",
            button("Till: sell to customers", true, v -> use(TILL)), button("Office: stock, reports, admin", false, v -> use(OFFICE)));
    }
    private void use(String what) { kept.edit().putString(WHAT, what).apply(); show(at); }

    /** What the pages may ask of the phone. It is called on another thread. */
    private final class FromPage {
        @JavascriptInterface public void print() { runOnUiThread(MainActivity.this::print); }
        @JavascriptInterface public void save(String name, String content) { runOnUiThread(() -> MainActivity.this.save(name, content)); }
        @JavascriptInterface public void failed() { runOnUiThread(() -> say("The file could not be fetched. Try again.")); }
    }

    /** Android asks where to put the file. So the app needs no permission for the files of the phone. */
    private void save(String name, String content) {
        try {
            file = Base64.decode(content, Base64.DEFAULT);
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(name.endsWith(".pdf") ? "application/pdf" : "text/csv").putExtra(Intent.EXTRA_TITLE, name.replaceAll("[^A-Za-z0-9 ._-]", "_")), SAVE);
        } catch (IllegalArgumentException | ActivityNotFoundException e) { file = null; say("This phone cannot save the file."); }
    }

    private final class Files extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> answer, FileChooserParams ask) {
            if (chosen != null) chosen.onReceiveValue(null);
            chosen = answer;
            boolean pictures = ask.getAcceptTypes().length > 0;
            for (String t : ask.getAcceptTypes()) pictures &= t.trim().startsWith("image/");
            // Phones call a CSV file by many names, so every file is offered for a list. The page checks what it gets.
            Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(pictures ? "image/*" : "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, ask.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try { startActivityForResult(i, OPEN); } catch (ActivityNotFoundException e) { chosen = null; say("There is no app for files on this phone."); return false; }
            return true;
        }
    }

    @Override protected void onActivityResult(int what, int result, Intent data) {
        super.onActivityResult(what, result, data);
        boolean ok = result == RESULT_OK && data != null;
        if (what == OPEN && chosen != null) {
            ClipData many = ok ? data.getClipData() : null;
            Uri[] all = null;
            if (many != null) { all = new Uri[many.getItemCount()]; for (int i = 0; i < all.length; i++) all[i] = many.getItemAt(i).getUri(); }
            else if (ok && data.getData() != null) all = new Uri[]{data.getData()};
            chosen.onReceiveValue(all);
            chosen = null;
        } else if (what == SAVE && file != null) {
            byte[] bytes = file;
            file = null;
            if (ok && data.getData() != null)
                try (OutputStream out = getContentResolver().openOutputStream(data.getData())) { out.write(bytes); say("Saved."); }
                catch (IOException | RuntimeException e) { say("The file could not be saved."); }
        }
    }

    private String asset(String name) {
        try (InputStream in = getAssets().open(name)) { ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] part = new byte[4096]; for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n); return new String(out.toByteArray(), StandardCharsets.UTF_8); }
        catch (IOException e) { throw new IllegalStateException(e); }
    }

    private void print() {
        WebView now = web;
        PrintManager printer = getSystemService(PrintManager.class);
        if (now == null) return;
        // What a browser tells the page after printing. The page then puts its own screen back.
        Runnable done = () -> { if (now == web) now.evaluateJavascript("window.dispatchEvent(new Event('afterprint'))", null); };
        if (printer == null) { say("This phone cannot print."); done.run(); return; }
        try { printer.print("SMA Retail", new Paper(now.createPrintDocumentAdapter("SMA Retail"), done), new PrintAttributes.Builder().setMinMargins(PrintAttributes.Margins.NO_MARGINS).build()); }
        catch (RuntimeException e) { say("This phone cannot print."); done.run(); }
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (Server.inside(at, url, till)) return false;
            if (Server.here(at, url)) { menu(); return true; }
            String kind = request.getUrl().getScheme();
            if (request.hasGesture() && ("https".equals(kind) || "http".equals(kind) || "mailto".equals(kind) || "tel".equals(kind)))
                try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException e) { say("No app here can open that."); }
            return true;
        }

        /** Android does not know the shop's own certificate. It is let through only when it is exactly the one this app was made for. */
        @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            if (Server.here(at, error.getUrl()) && Server.known(certificate(error.getCertificate()), BuildConfig.CODE)) { handler.proceed(); return; }
            handler.cancel();
            stop(view, "The computer at " + at + " is not the one this app was made for. Ask for a new app from that computer.");
        }

        @Override public void onPageStarted(WebView view, String url, Bitmap icon) { view.evaluateJavascript(page, null); }
        @Override public void onPageFinished(WebView view, String url) { view.evaluateJavascript(page, null); }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) stop(view, "Nothing answers at " + at + ". SMA Retail must be running there, and this device must be on the same Wi-Fi.");
        }
        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse answer) {
            if (request.isForMainFrame()) stop(view, answer.getStatusCode() == 400 ? "The computer answers, but does not know this address yet. Start SMA Retail there again." : "The computer answers with an error (" + answer.getStatusCode() + ").");
        }

        /** After the page has finished telling: it must not be thrown away while it is still speaking. */
        private void stop(WebView view, String why) { view.post(() -> { if (view == web) trouble(why); }); }

        /** Android took the memory of the page away. The cart is kept by the page itself, so loading it again is enough. */
        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == web) { close(); begin(); } else view.destroy();
            return true;
        }
    }

    private static X509Certificate certificate(SslCertificate c) {
        Bundle b = c == null ? null : SslCertificate.saveState(c);
        byte[] bytes = b == null ? null : b.getByteArray("x509-certificate");
        if (bytes == null) return null;
        try { return (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(bytes)); } catch (CertificateException e) { return null; }
    }

    private static int whole(String version) {
        int n = 0;
        for (int i = 0; i < version.length() && i < 6 && Character.isDigit(version.charAt(i)); i++) n = n * 10 + version.charAt(i) - '0';
        return n;
    }

    // ---------- the screens around it ----------

    /** Tries again by itself, so the till comes back when the Wi-Fi or the computer does. */
    private void trouble(String why) {
        turn++;
        close();
        String last = kept.getString(AT, at);
        screen("SMA Retail cannot be opened", why, button("Try again", true, v -> begin()), button("Change the address", false, v -> ask("")));
        if (!last.isEmpty()) later.postDelayed(() -> open(Collections.singletonList(last), true), 6000);
    }

    private void ask(String wrong) {
        turn++;
        later.removeCallbacksAndMessages(null);
        String last = kept.getString(AT, "");
        List<String> made = Server.addresses(BuildConfig.URLS);
        EditText box = new EditText(this);
        box.setSingleLine(true);
        box.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        box.setImeOptions(EditorInfo.IME_ACTION_GO);
        box.setHint("https://192.168.1.10:5443");
        box.setText(last.isEmpty() ? made.isEmpty() ? "" : made.get(0) : last);
        box.setTextSize(18);
        Runnable go = () -> {
            String to;
            try { to = Server.address(box.getText().toString()); } catch (IllegalArgumentException e) { say(e.getMessage()); return; }
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(box.getWindowToken(), 0);
            open(Collections.singletonList(to), false);
        };
        box.setOnEditorActionListener((v, action, key) -> { go.run(); return true; });
        String text = "It is in the office, in Admin, Tills: press the till, then Set up."
            + (last.isEmpty() ? "" : "\n\nAt a new address this till has to be set up again with a code. Sales that were not sent yet stay under the old address: " + last + ".") + (wrong.isEmpty() ? "" : "\n\n" + wrong);
        screen("Address of the computer", text, box, button("Connect", true, v -> go.run()));
    }

    private void screen(String title, String text, View... more) {
        close();
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(dp(24), dp(48), dp(24), dp(24));
        TextView head = new TextView(this), body = new TextView(this);
        head.setText(title); head.setTextSize(24); head.setTypeface(Typeface.DEFAULT_BOLD); head.setTextColor(getColor(R.color.ink));
        body.setText(text); body.setTextSize(16); body.setTextColor(getColor(R.color.ink2)); body.setPadding(0, dp(10), 0, dp(18));
        list.addView(head); list.addView(body);
        for (View v : more) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT); p.bottomMargin = dp(12); list.addView(v, p); }
        ScrollView all = new ScrollView(this);
        FrameLayout middle = new FrameLayout(this);
        middle.addView(list, new FrameLayout.LayoutParams(Math.min(dp(480), getResources().getDisplayMetrics().widthPixels), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL));
        all.addView(middle);
        put(all);
    }

    private Button button(String text, boolean main, View.OnClickListener act) {
        Button b = new Button(this);
        GradientDrawable back = new GradientDrawable();
        back.setCornerRadius(dp(8));
        back.setColor(main ? getColor(R.color.blue) : 0xFFFFFFFF);
        if (!main) back.setStroke(dp(1), 0xFFD6D6DB);
        b.setBackground(back);
        b.setStateListAnimator(null);
        b.setAllCaps(false);
        b.setText(text); b.setTextSize(17);
        b.setTextColor(main ? 0xFFFFFFFF : getColor(R.color.ink));
        b.setMinHeight(dp(52));
        b.setOnClickListener(act);
        return b;
    }

    private void put(View v) { frame.removeAllViews(); frame.addView(v, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)); }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private void say(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }
    private void close() { WebView old = web; web = null; if (old != null) { frame.removeView(old); old.destroy(); } }

    // ---------- Android ----------

    @Override public void onBackPressed() {
        if (web == null) moveTaskToBack(true); else if (web.canGoBack()) web.goBack(); else menu();
    }

    private void menu() {
        new AlertDialog.Builder(this).setTitle(R.string.app_name).setItems(new String[]{till ? "Open the office" : "Open the till", "Change the address", "Leave the app"}, (d, i) -> {
            if (i == 0) use(till ? OFFICE : TILL); else if (i == 1) ask(""); else moveTaskToBack(true);
        }).setNegativeButton("Cancel", null).show();
    }

    /** The key of a till is a cookie. It is written down at once, so a flat battery does not lose it. */
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { turn++; later.removeCallbacksAndMessages(null); work.shutdownNow(); close(); super.onDestroy(); }
}
