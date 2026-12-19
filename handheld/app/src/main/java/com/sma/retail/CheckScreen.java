package com.sma.retail;

import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.sma.retail.core.Api;
import com.sma.retail.core.Shop;
import com.sma.retail.core.TagBag;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** What is this? Reads tags or a barcode and says what they are. Nothing is changed. */
final class CheckScreen extends Screen {
    private final TagBag bag = new TagBag();
    private final Map<String, Shop.Tag> known = new HashMap<>();
    private boolean barcodes, looking, drawing;
    private LinearLayout list;
    private TextView help, sum;
    private final Runnable look = this::lookNow;

    CheckScreen(MainActivity a) { super(a); }

    @Override String title() { return "Check"; }
    @Override protected View make() {
        help = ui.notice("", "");
        sum = ui.title("");
        list = ui.column(8);
        LinearLayout page = ui.column(10, ui.choice(new String[]{"RFID tags", "Barcode"}, 0, n -> { a.gun.read(false); barcodes = n == 1; clear(); }), help,
            ui.row(10, ui.button("Read", true, this::press), ui.button("Clear", false, this::clear)), sum, list);
        page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        ScrollView s = new ScrollView(a);
        s.addView(page);
        clear();
        return s;
    }
    private void clear() {
        bag.clear(); known.clear(); list.removeAllViews();
        help.setText(barcodes ? "Press the scan key and aim at a barcode." : "Hold the scan key and point at the items.");
        sum.setText("");
    }
    private void press() { if (barcodes) a.gun.scan(true); else a.gun.read(!a.gun.reading()); }

    @Override void key(boolean down) { if (barcodes) a.gun.scan(down); else a.gun.read(down); }
    @Override void tag(String epc) {
        if (!bag.add(epc)) return;
        a.gun.beep();
        a.runOnUiThread(() -> { if (!drawing) { drawing = true; a.later(() -> { drawing = false; count(); }, 120); } a.cancel(look); a.later(look, 350); });
    }
    private void count() { if (!barcodes && bag.size() > 0) sum.setText(bag.size() == 1 ? "1 tag" : bag.size() + " tags"); }

    private void lookNow() {
        if (looking || !a.inFront(this)) return;
        List<String> ask = bag.without(known.keySet(), Shop.GROUP);
        if (ask.isEmpty()) return;
        looking = true;
        a.quiet(() -> a.shop.look(ask, null), tags -> { looking = false; for (Shop.Tag t : tags) known.put(t.epc, t); draw(); lookNow(); },
            e -> { looking = false; if (e instanceof Api.Offline) { sum.setText(bag.size() + " tags. No connection, trying again."); a.later(look, 4000); } else if (a.inFront(this)) a.refused(e); });
    }
    @Override void shown() { a.later(look, 200); }

    private void draw() {
        if (barcodes) return;
        count();
        Map<String, List<Shop.Tag>> items = new LinkedHashMap<>();
        for (String epc : bag.all()) { Shop.Tag t = known.get(epc); if (t != null) items.computeIfAbsent(t.variantId, k -> new ArrayList<>()).add(t); }
        List<Shop.Tag> strangers = items.remove("");
        list.removeAllViews();
        for (List<Shop.Tag> same : items.values()) {
            Map<String, Integer> flags = new LinkedHashMap<>();
            for (Shop.Tag t : same) flags.merge(t.known ? t.flagText().isEmpty() ? "In another store" : t.flagText() : "Not entered yet", 1, Integer::sum);
            List<String> words = new ArrayList<>();
            for (Map.Entry<String, Integer> f : flags.entrySet()) words.add(f.getValue() + " " + f.getKey().toLowerCase(java.util.Locale.ROOT));
            list.addView(ui.line(same.get(0).name, same.get(0).sku + "\n" + String.join(", ", words), String.valueOf(same.size()), () -> a.open(new TagsScreen(a, same))), Ui.wide());
        }
        if (strangers != null) list.addView(ui.line("Not in the system", "These tags do not belong to any item here.", String.valueOf(strangers.size()), () -> a.open(new TagsScreen(a, strangers))), Ui.wide());
    }

    @Override void barcode(String text) {
        a.ask("Searching…", () -> a.shop.find(text, null), f -> {
            if (!barcodes) return;
            list.removeAllViews();
            if (f.item == null) {
                a.gun.wrong(); sum.setText("");
                list.addView(ui.notice("No item here has the code " + text + ".", "warn"), Ui.wide());
                return;
            }
            sum.setText(f.item.name);
            list.addView(ui.code(f.item.sku + (f.item.barcode.isEmpty() ? "" : "   " + f.item.barcode)), Ui.wide());
            for (Shop.Place p : f.places) list.addView(ui.line(p.name, Shop.qty(p.added) + " came in, " + Shop.qty(p.sold) + " sold", Shop.qty(p.left) + " left", null), Ui.wide());
        });
    }

    /** The tags of one item, one by one. */
    static final class TagsScreen extends Screen {
        private final List<Shop.Tag> tags;
        TagsScreen(MainActivity a, List<Shop.Tag> tags) { super(a); this.tags = tags; }
        @Override String title() { return tags.get(0).name.isEmpty() ? "Not in the system" : tags.get(0).name; }
        @Override protected View make() {
            LinearLayout page = ui.column(8);
            page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
            page.addView(ui.small("Press one to find it."), Ui.wide());
            for (Shop.Tag t : tags.subList(0, Math.min(200, tags.size()))) {
                List<String> words = new ArrayList<>();
                if (!t.flagText().isEmpty()) words.add(t.flagText());
                if (!t.expires.isEmpty()) words.add("expires " + t.expires);
                if (!t.receipt.isEmpty()) words.add("receipt " + t.receipt);
                page.addView(ui.line(t.epc, String.join(", ", words), null, () -> a.open(new FindScreen(a, t.epc, title()))), Ui.wide());
            }
            if (tags.size() > 200) page.addView(ui.small("The first 200 of " + tags.size() + "."), Ui.wide());
            ScrollView s = new ScrollView(a);
            s.addView(page);
            return s;
        }
    }
}
