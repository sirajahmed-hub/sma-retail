package com.sma.retail;

import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import com.sma.retail.core.Shop;

/** The pieces of one item that have a tag, to choose the one to look for. */
final class PiecesScreen extends Screen {
    private final Shop.Item item;
    private LinearLayout list;

    PiecesScreen(MainActivity a, Shop.Item item) { super(a); this.item = item; }

    @Override String title() { return item.name; }
    @Override protected View make() {
        list = ui.column(8);
        list.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        ScrollView s = new ScrollView(a);
        s.addView(list);
        a.ask("Opening…", () -> a.shop.pieces(item.id, a.store.id, false), p -> {
            if (p.rows.isEmpty()) { list.addView(ui.notice("No piece of this item has a tag at " + a.store.name + ".", "warn"), Ui.wide()); return; }
            list.addView(ui.small("Which piece are you looking for?"), Ui.wide());
            for (Shop.Piece x : p.rows) {
                String sub = (x.expires.isEmpty() ? "" : "Expires " + x.expires) + (x.flag == 0 ? (x.expires.isEmpty() ? "" : ", ") + "picked by a customer" : "") + (x.serial.isEmpty() ? "" : "\nSerial number " + x.serial);
                list.addView(ui.line(x.epc, sub, null, () -> a.open(new FindScreen(a, x.epc, item.name))), Ui.wide());
            }
            if (p.total > p.rows.size()) list.addView(ui.small("The first " + p.rows.size() + " of " + p.total + "."), Ui.wide());
        });
        return s;
    }
}
