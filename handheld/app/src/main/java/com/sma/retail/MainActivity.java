package com.sma.retail;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import com.sma.retail.core.Api;
import com.sma.retail.core.Link;
import com.sma.retail.core.Shop;

import java.util.ArrayDeque;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** Holds the reader, the connection to the server, and the pages on top of each other. */
public final class MainActivity extends Activity implements Gun.Listener {
    interface Work<T> { T run() throws Exception; }

    Ui ui;
    Gun gun;
    Shop shop;
    Shop.Me me;
    Shop.Store store;
    SharedPreferences saved;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private final ArrayDeque<Screen> pages = new ArrayDeque<>();
    private volatile Screen front;
    private FrameLayout content;
    private TextView title, status, back;
    private View waiting;
    private TextView waitingText;
    private int busy;
    private boolean started;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(null);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ui = new Ui(this);
        saved = getSharedPreferences("app", MODE_PRIVATE);
        gun = new Gun(this, this);
        gun.power(saved.getInt("range", Gun.MEDIUM));
        build();
        String url = saved.getString("url", "");
        try { if (!url.isEmpty()) shop = new Shop(new Api(Link.of(url, saved.getString("code", "")))); } catch (IllegalArgumentException ignored) { }
        open(new SignInScreen(this));
    }

    private void build() {
        back = ui.text("‹", 30, 0xFFFFFFFF, true);
        back.setGravity(Gravity.CENTER); back.setContentDescription("Back"); back.setOnClickListener(v -> onBackPressed());
        title = ui.text("", 19, 0xFFFFFFFF, true);
        title.setSingleLine(true); title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        status = ui.text("", 13, 0xFFFFFFFF, true);
        status.setPadding(ui.dp(10), ui.dp(5), ui.dp(10), ui.dp(5));
        status.setOnClickListener(v -> { if (!gun.problem().isEmpty()) ask("The RFID reader", gun.problem(), "Try again", () -> { gun.close(); gun.open(this); }); });
        LinearLayout bar = new LinearLayout(this);
        bar.setBackgroundColor(Ui.PETROL); bar.setGravity(Gravity.CENTER_VERTICAL); bar.setMinimumHeight(ui.dp(56)); bar.setPadding(0, 0, ui.dp(12), 0);
        bar.addView(back, ui.dp(48), ui.dp(56));
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        bar.addView(status);

        content = new FrameLayout(this);
        LinearLayout whole = new LinearLayout(this);
        whole.setOrientation(LinearLayout.VERTICAL);
        whole.addView(bar, Ui.wide());
        whole.addView(content, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        waitingText = ui.centred(ui.text("", 17, Ui.INK, true));
        ProgressBar wheel = new ProgressBar(this);
        LinearLayout box = ui.card(wheel, waitingText);
        box.setPadding(ui.dp(28), ui.dp(22), ui.dp(28), ui.dp(22));
        FrameLayout cover = new FrameLayout(this);
        cover.setBackgroundColor(0x59102022); cover.setClickable(true); cover.setVisibility(View.GONE);
        cover.addView(box, new FrameLayout.LayoutParams(ui.dp(240), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        waiting = cover;

        FrameLayout root = new FrameLayout(this);
        root.addView(whole); root.addView(cover);
        setContentView(root);
    }

    @Override protected void onStart() { super.onStart(); started = true; gun.open(this); if (front != null) front.shown(); }
    @Override protected void onStop() { super.onStop(); started = false; if (front != null) front.hidden(); gun.close(); }
    @Override protected void onDestroy() { super.onDestroy(); gun.end(); net.shutdown(); }

    // ---------- pages ----------

    void open(Screen s) {
        if (front != null && started) front.hidden();
        pages.push(s);
        show();
    }
    /** Takes the page away, if it is the one in front. */
    void leave(Screen s) {
        if (front != s || pages.size() < 2) return;
        if (started) s.hidden();
        pages.pop();
        show();
    }
    /** Starts over with one page. */
    void only(Screen s) {
        if (front != null && started) front.hidden();
        pages.clear(); pages.push(s);
        show();
    }
    private void show() {
        keyboard(false);
        front = pages.peek();
        content.removeAllViews();
        content.addView(front.view(), new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        back.setVisibility(pages.size() > 1 ? View.VISIBLE : View.INVISIBLE);
        retitle();
        changed();
        if (started) front.shown();
    }
    void retitle() { title.setText(front.title()); }
    boolean inFront(Screen s) { return front == s; }

    @Override public void onBackPressed() {
        if (busy > 0 || front.stay()) return;
        if (pages.size() > 1) leave(front); else moveTaskToBack(true);
    }

    // ---------- the reader ----------

    @Override public void tag(String epc) { Screen s = front; if (s != null) s.tag(epc); }
    @Override public void barcode(String text) { if (busy == 0) front.barcode(text); }
    @Override public void changed() {
        if (status == null || front == null) return;
        boolean bad = !gun.problem().isEmpty();
        status.setText(bad ? "Reader: press here" : gun.reading() ? "Reading" : gun.ready() ? "Ready" : "Starting");
        status.setTextColor(bad ? Ui.RED : gun.reading() ? Ui.AMBER : 0xFFFFFFFF);
        status.setBackground(ui.box(bad ? Ui.RED_WASH : gun.reading() ? Ui.AMBER_WASH : 0x33FFFFFF, 0, 99));
        front.gunChanged();
    }

    /** The codes Chainway handhelds send for the key in the grip and the ones on the sides. */
    private static boolean scanKey(int code) {
        return switch (code) { case 139, 280, 291, 293, 294, 311, 312, 313, 315, 591, 593, 594, 596 -> true; default -> false; };
    }
    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        if (!scanKey(e.getKeyCode())) return super.dispatchKeyEvent(e);
        if (e.getAction() == KeyEvent.ACTION_DOWN) { if (e.getRepeatCount() == 0 && busy == 0) front.key(true); }
        else if (e.getAction() == KeyEvent.ACTION_UP) front.key(false); // always, so nothing keeps running after the key is let go
        return true;
    }

    /** Under another window the app does not hear the key let go. Then it counts as let go. */
    @Override public void onWindowFocusChanged(boolean has) { super.onWindowFocusChanged(has); if (!has && front != null) front.key(false); }

    // ---------- the server ----------

    void connect(Link link) {
        shop = new Shop(new Api(link));
        me = null; store = null;
        saved.edit().putString("url", link.url).putString("code", link.code).apply();
    }

    /** Asks the server something while the page waits. A "no" is shown in a window, and the page stays as it was. */
    <T> void ask(String text, Work<T> work, Consumer<T> then) {
        busy++;
        waitingText.setText(text); waiting.setVisibility(View.VISIBLE);
        keyboard(false);
        net.execute(() -> {
            T got = null; Exception no = null;
            try { got = work.run(); } catch (Exception e) { no = e; }
            T value = got; Exception why = no;
            main.post(() -> {
                if (--busy == 0) waiting.setVisibility(View.GONE);
                if (isDestroyed()) return;
                if (why == null) then.accept(value); else refused(why);
            });
        });
    }
    /** The same behind what is shown, without stopping anyone. */
    <T> void quiet(Work<T> work, Consumer<T> then, Consumer<Exception> otherwise) {
        net.execute(() -> {
            T got = null; Exception no = null;
            try { got = work.run(); } catch (Exception e) { no = e; }
            T value = got; Exception why = no;
            main.post(() -> { if (isDestroyed()) return; if (why == null) then.accept(value); else otherwise.accept(why); });
        });
    }
    void refused(Exception e) {
        gun.read(false);
        if (e instanceof Api.Refused && ((Api.Refused) e).signedOut() && me != null) {
            // Nothing that was read is lost: the sign-in page goes on top, and the page under it stays as it is.
            if (!(front instanceof SignInScreen)) open(new SignInScreen(this, "You were signed out because nothing was done for half an hour. Sign in again and go on where you were."));
            return;
        }
        gun.wrong();
        tell(e instanceof Api.Offline ? "No connection" : "That did not work", e instanceof Api.Offline || e instanceof Api.Refused ? e.getMessage() : "Something went wrong in the app. (" + e + ")");
    }

    // ---------- small windows ----------

    void tell(String head, String text) { if (!isFinishing()) new AlertDialog.Builder(this).setTitle(head).setMessage(text).setPositiveButton("OK", null).show(); }
    void ask(String head, String text, String yes, Runnable act) {
        if (!isFinishing()) new AlertDialog.Builder(this).setTitle(head).setMessage(text).setNegativeButton("Cancel", null).setPositiveButton(yes, (d, w) -> act.run()).show();
    }
    void keyboard(boolean open) {
        View v = getCurrentFocus();
        InputMethodManager m = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (v != null && !open) m.hideSoftInputFromWindow(v.getWindowToken(), 0);
    }
    void later(Runnable r, long ms) { main.postDelayed(r, ms); }
    void cancel(Runnable r) { main.removeCallbacks(r); }
}
