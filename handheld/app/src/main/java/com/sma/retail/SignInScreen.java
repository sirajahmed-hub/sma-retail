package com.sma.retail;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.sma.retail.core.Api;
import com.sma.retail.core.Link;
import com.sma.retail.core.Shop;

import java.util.List;

/** Finding the server once, by its QR code, and signing in. */
final class SignInScreen extends Screen {
    private final String why;
    private LinearLayout page;
    private TextView news;
    private EditText user, password, code, address;
    private View codeBox;
    private boolean pairing;

    SignInScreen(MainActivity a) { this(a, ""); }
    SignInScreen(MainActivity a, String why) { super(a); this.why = why; pairing = a.shop == null; }

    @Override String title() { return pairing ? "Connect to the shop" : "Sign in"; }
    @Override protected View make() {
        page = ui.column(12);
        page.setPadding(ui.dp(16), ui.dp(16), ui.dp(16), ui.dp(24));
        fill();
        ScrollView s = new ScrollView(a);
        s.addView(page);
        return s;
    }
    /** Signing in again on top of other pages must not throw them away. */
    @Override boolean stay() { if (a.me != null) { a.ask("Leave without signing in?", "What was read and not saved is lost.", "Leave", () -> { a.me = null; a.only(new SignInScreen(a)); }); return true; } return false; }

    private void fill() {
        page.removeAllViews();
        if (pairing) pair(); else sign();
    }

    private void pair() {
        news = ui.notice("On the computer open Stock, RFID, Readers. Then press the scan key here and aim at the QR code.", "");
        page.addView(news, Ui.wide());
        page.addView(ui.button("Scan the QR code", true, () -> a.gun.scan(true)), Ui.wide());
        address = ui.field("https://192.168.1.10:5443", android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        Ui.onEnter(address, () -> connect(address.getText().toString()));
        page.addView(ui.card(ui.text("Or type the address", 16, Ui.INK, true), address, ui.button("Connect", false, () -> connect(address.getText().toString()))), Ui.wide());
        page.addView(ui.card(ui.text("With a USB cable", 16, Ui.INK, true), ui.small("For trying it on one computer, without Wi-Fi."), ui.button("Use the cable", false, () -> connect(Link.CABLE))), Ui.wide());
        if (a.shop != null) page.addView(ui.button("Back to signing in", false, () -> { pairing = false; fill(); a.retitle(); }), Ui.wide());
    }

    private void sign() {
        news = ui.notice(why, "warn");
        news.setVisibility(why.isEmpty() ? View.GONE : View.VISIBLE);
        page.addView(news, Ui.wide());
        user = ui.words("User name"); user.setText(a.saved.getString("user", ""));
        password = ui.secret("Password");
        code = ui.number("6 numbers");
        codeBox = ui.labelled("Code from your authenticator app", code); codeBox.setVisibility(View.GONE);
        Ui.onEnter(password, this::signIn); Ui.onEnter(code, this::signIn);
        page.addView(ui.labelled("User name", user), Ui.wide());
        page.addView(ui.labelled("Password", password), Ui.wide());
        page.addView(codeBox, Ui.wide());
        page.addView(ui.button("Sign in", true, this::signIn), Ui.wide());
        if (a.me == null) page.addView(ui.line("Connected to", a.shop.link().url, "Change", () -> { pairing = true; fill(); a.retitle(); }), Ui.wide());
    }

    @Override void key(boolean down) { if (pairing) a.gun.scan(down); }
    @Override void barcode(String text) { if (pairing) connect(text); }

    private void connect(String text) {
        List<Link> links;
        try { links = Link.parse(text); } catch (IllegalArgumentException e) { a.gun.wrong(); a.tell("Not an address", e.getMessage()); return; }
        // A computer can have several addresses. The first one that answers is the right one.
        a.ask("Connecting…", () -> {
            Api.Offline last = null;
            for (Link l : links) try { new Shop(new Api(l)).hello(); return l; } catch (Api.Offline e) { last = e; }
            throw last == null ? new IllegalStateException() : last;
        }, link -> { a.connect(link); a.gun.right(); pairing = false; fill(); a.retitle(); });
    }

    private void signIn() {
        String name = user.getText().toString().trim(), secret = password.getText().toString(), extra = code.getText().toString();
        if (name.isEmpty() || secret.isEmpty()) { a.tell("Sign in", "Type your user name and your password."); return; }
        Shop shop = a.shop;
        a.ask("Signing in…", () -> shop.signIn(name, secret, extra) ? null : shop.me(), me -> {
            if (me == null) {
                codeBox.setVisibility(View.VISIBLE); code.requestFocus();
                news.setText("Type the code that your authenticator app shows now."); ui.paint(news, ""); news.setVisibility(View.VISIBLE);
                return;
            }
            password.setText(""); code.setText("");
            if (!me.next.isEmpty()) { a.tell("First on the computer", me.next.equals("password") ? "Sign in on the computer once and choose your own password." : "Sign in on the computer once and turn on two-step sign-in."); return; }
            if (!me.can("rfid") && !me.can("stock")) { a.tell("Not for this account", "Your role cannot look after stock. Ask the admin."); return; }
            if (me.stores.isEmpty()) { a.tell("No store", "There is no store in use for this account."); return; }
            boolean again = a.me != null && a.me.name.equals(me.name);
            a.saved.edit().putString("user", name).apply();
            a.me = me;
            if (again) { a.leave(this); return; }
            String last = a.saved.getString("store", "");
            a.store = me.stores.get(0);
            for (Shop.Store s : me.stores) if (s.id.equals(last)) a.store = s;
            a.only(new HomeScreen(a));
        });
    }
}
