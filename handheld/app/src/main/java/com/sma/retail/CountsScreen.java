package com.sma.retail;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import com.sma.retail.core.Shop;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;

/** The counts that are going on, or a new one. */
final class CountsScreen extends Screen {
    private LinearLayout list;
    private EditText name;

    CountsScreen(MainActivity a) { super(a); }

    @Override String title() { return "Count stock"; }
    @Override protected View make() {
        list = ui.column(8);
        name = ui.words("Name of the count");
        name.setText("Handheld " + LocalDate.now().format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)));
        LinearLayout page = ui.column(12, ui.card(ui.text("Start a new count", 16, Ui.INK, true), name, ui.button("Start", true, this::start)), list);
        page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        ScrollView s = new ScrollView(a);
        s.addView(page);
        return s;
    }
    @Override void shown() { a.quiet(() -> a.shop.counts(a.store.id), this::draw, e -> { if (a.inFront(this)) a.refused(e); }); }

    private void draw(List<Shop.Count> open) {
        list.removeAllViews();
        if (!open.isEmpty()) list.addView(ui.text("Or go on with one", 16, Ui.INK, true), Ui.wide());
        for (Shop.Count c : open) list.addView(ui.line(c.name, c.counted + " of " + c.items + " items counted", "›", () -> a.open(new CountScreen(a, c.id, c.name))), Ui.wide());
    }
    private void start() {
        String n = name.getText().toString().trim();
        if (n.isEmpty()) { a.tell("Name", "Give the count a name, such as Milk shelf."); return; }
        a.ask("Starting…", () -> a.shop.startCount(a.store.id, n), id -> a.open(new CountScreen(a, id, n)));
    }
}
