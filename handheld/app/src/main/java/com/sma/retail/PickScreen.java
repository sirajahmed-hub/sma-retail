package com.sma.retail;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import com.sma.retail.core.Shop;

import java.util.function.Consumer;

/** Which item? Scan its barcode, or type a part of its name. */
final class PickScreen extends Screen {
    private final String title;
    private final Consumer<Shop.Item> then;
    private EditText words;
    private LinearLayout list;

    PickScreen(MainActivity a, String title, Consumer<Shop.Item> then) { super(a); this.title = title; this.then = then; }

    @Override String title() { return title; }
    @Override protected View make() {
        words = ui.words("Name, SKU or barcode");
        Ui.onEnter(words, () -> find(words.getText().toString()));
        list = ui.column(8);
        LinearLayout page = ui.column(10, ui.notice("Press the scan key and aim at the barcode of the item. Or type a part of its name.", ""), words, ui.button("Search", true, () -> find(words.getText().toString())), list);
        page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        ScrollView s = new ScrollView(a);
        s.addView(page);
        return s;
    }

    @Override void key(boolean down) { a.gun.scan(down); }
    @Override void barcode(String text) { words.setText(text); find(text); }

    private void find(String text) {
        if (text.trim().isEmpty()) { a.tell("Which item?", "Scan a barcode, or type a part of the name."); return; }
        a.ask("Searching…", () -> a.shop.find(text, a.store.id), found -> {
            if (!a.inFront(this)) return;
            list.removeAllViews();
            if (found.item != null) { take(found.item); return; }
            if (found.like.isEmpty()) { a.gun.wrong(); list.addView(ui.notice("Nothing here matches “" + text.trim() + "”.", "warn"), Ui.wide()); }
            for (Shop.Item i : found.like) list.addView(ui.line(i.name, i.sku, Shop.qty(i.left), () -> a.ask("Opening…", () -> a.shop.item(i.id, a.store.id).item, this::take)), Ui.wide());
        });
    }
    private void take(Shop.Item item) {
        if (!item.noTags().isEmpty()) { a.tell(item.name, item.noTags()); return; }
        then.accept(item);
    }
}
