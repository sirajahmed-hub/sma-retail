package com.sma.retail;

import android.app.AlertDialog;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;

/** What can be done with the handheld. */
final class HomeScreen extends Screen {
    private LinearLayout page;

    HomeScreen(MainActivity a) { super(a); }

    @Override String title() { return a.me.business.isEmpty() ? "SMA Retail V2" : a.me.business; }
    @Override protected View make() {
        page = ui.column(10);
        page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        fill();
        ScrollView s = new ScrollView(a);
        s.addView(page);
        return s;
    }

    private void fill() {
        page.removeAllViews();
        boolean rfid = a.me.can("rfid"), stock = a.me.can("stock");
        page.addView(ui.line("Store", a.store.name, a.me.stores.size() > 1 ? "Change" : null, a.me.stores.size() > 1 ? this::choose : null), Ui.wide());
        if (rfid && stock) add("Add stock", "Read the tags the company put on new stock", () -> pick("Add stock", i -> a.open(new AddScreen(a, i))));
        add("Check", "What are these tags? How many are left?", () -> a.open(new CheckScreen(a)));
        if (stock) add("Count stock", "Walk along the shelves and read everything", () -> a.open(new CountsScreen(a)));
        add("Find a piece", "It beeps faster when you come closer", () -> pick("Find a piece", i -> a.open(new PiecesScreen(a, i))));
        if (rfid) add("Write tags", "Put the EPCs of the system on blank tags", () -> pick("Write tags", i -> a.open(new WriteScreen(a, i))));
        page.addView(ui.line("Log out", a.me.name, null, () -> a.ask("Log out?", "The next person signs in with their own name.", "Log out", this::out)), Ui.wide());
    }
    private void add(String head, String sub, Runnable act) { page.addView(ui.line(head, sub, "›", act), Ui.wide()); }
    private void pick(String title, java.util.function.Consumer<com.sma.retail.core.Shop.Item> then) { a.open(new PickScreen(a, title, then)); }

    private void choose() {
        String[] names = new String[a.me.stores.size()];
        for (int i = 0; i < names.length; i++) names[i] = a.me.stores.get(i).name;
        new AlertDialog.Builder(a).setTitle("Which store are you in?").setItems(names, (d, i) -> {
            a.store = a.me.stores.get(i);
            a.saved.edit().putString("store", a.store.id).apply();
            fill();
        }).show();
    }

    private void out() {
        // Signed out here whatever the server says. Without an answer its sign-in ends by itself after half an hour.
        Runnable gone = () -> { a.connect(a.shop.link()); a.only(new SignInScreen(a)); };
        a.quiet(() -> { a.shop.signOut(); return true; }, x -> { }, e -> { });
        a.quiet(() -> true, x -> gone.run(), e -> gone.run());
    }
}
