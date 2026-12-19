package com.sma.retail;

import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.sma.retail.core.Api;
import com.sma.retail.core.Shop;

import java.util.Collections;

/** Puts the EPCs that the system gave onto blank tags, one tag at a time. A tag that is already on a piece here is never written over. */
final class WriteScreen extends Screen {
    private final Shop.Item item;
    private long left = -1;
    private int done;
    private boolean busy;
    private TextView big, under, news;
    private Button start;
    private LinearLayout list;

    WriteScreen(MainActivity a, Shop.Item item) { super(a); this.item = item; }

    @Override String title() { return "Write tags"; }
    @Override protected View make() {
        big = ui.centred(ui.text("", 56, Ui.PETROL_INK, true));
        under = ui.centred(ui.text("", 16, Ui.INK2, false));
        news = ui.notice("Hold one blank tag close to the top of the handheld, with the others out of reach. Then press the scan key.", "");
        start = ui.button("Write the next tag", true, this::next);
        list = ui.column(6);
        LinearLayout page = ui.column(10, ui.card(ui.title(item.name), ui.code(item.sku), big, under), news, start, list);
        page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        ScrollView s = new ScrollView(a);
        s.addView(page);
        draw();
        return s;
    }
    @Override void shown() { a.quiet(() -> a.shop.pieces(item.id, a.store.id, true), p -> { left = p.total; draw(); }, e -> { if (a.inFront(this)) a.refused(e); }); }
    @Override void gunChanged() { if (start != null) draw(); }
    @Override void key(boolean down) { if (down) next(); }

    private void draw() {
        big.setText(left < 0 ? "…" : String.valueOf(left));
        under.setText(left == 1 ? "piece waits for a tag" : "pieces wait for a tag");
        start.setText(busy ? "Keep the tag still…" : "Write the next tag");
        Ui.usable(start, !busy && left > 0 && a.gun.ready());
        if (left == 0 && done == 0) say("Every piece of this item at " + a.store.name + " already has its tag.", "good");
    }
    private void say(String s, String kind) { news.setText(s); ui.paint(news, kind); }
    private void stop(String s) { busy = false; a.gun.wrong(); say(s, "bad"); draw(); }
    private void stop(Exception e) { busy = false; draw(); a.refused(e); }

    private void next() {
        if (busy || left <= 0 || !a.gun.ready()) return;
        busy = true; say("Keep the tag still…", ""); draw();
        a.gun.near(tags -> {
            if (tags.isEmpty()) { stop("No tag found. Hold it closer, about a hand's width from the top."); return; }
            if (tags.size() > 1) { stop(tags.size() + " tags are close. Move the others away, so the right one is written."); return; }
            String old = tags.get(0);
            // What is this tag now, and which EPC is next? Asked each time, because somebody else may be writing tags too.
            a.quiet(() -> new Object[]{a.shop.look(Collections.singletonList(old), null).get(0), a.shop.pieces(item.id, a.store.id, true)}, r -> {
                Shop.Tag tag = (Shop.Tag) r[0]; Shop.Pieces waiting = (Shop.Pieces) r[1];
                left = waiting.total;
                if (waiting.rows.isEmpty()) { stop("Every piece of this item already has its tag."); return; }
                if (tag.taken()) {
                    for (Shop.Piece p : waiting.rows) if (p.epc.equals(old)) { note(old); return; } // written before, but the system did not hear of it
                    stop("This tag is already on a piece of " + (tag.name.isEmpty() ? "another item" : tag.name) + ". Use a blank one.");
                    return;
                }
                String epc = waiting.rows.get(0).epc;
                a.gun.write(old, epc, ok -> { if (ok) note(epc); else stop("The tag was not written. Hold it still and closer, and try again. If it fails again, it may be locked."); });
            }, this::stop);
        });
    }

    /** Tells the system that this EPC is on a tag now. */
    private void note(String epc) {
        a.quiet(() -> { a.shop.written(epc); return true; }, x -> {
            busy = false; done++; left = Math.max(0, left - 1);
            a.gun.right();
            say("Done. Put this tag on one piece of " + item.name + (left > 0 ? ", then hold the next blank tag." : ". That was the last one."), "good");
            list.addView(ui.code(done + ".  " + epc), 0);
            draw();
        }, e -> {
            if (e instanceof Api.Offline) stop("The tag is written, but the system does not know it yet. Hold the same tag and press again when the connection is back.");
            else stop(e);
        });
    }
}
