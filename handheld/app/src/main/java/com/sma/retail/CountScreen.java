package com.sma.retail;

import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.sma.retail.core.Api;
import com.sma.retail.core.Epc;
import com.sma.retail.core.Shop;
import com.sma.retail.core.TagBag;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Walking along the shelves with the key held. What is read goes to the count by itself, and each tag counts once. */
final class CountScreen extends Screen {
    private final String id, name;
    private final TagBag bag = new TagBag();
    private final Set<String> sent = new HashSet<>();
    private long unknown, sold, elsewhere;
    private boolean sending, offline, closed, drawing;
    private TextView big, under, news;
    private LinearLayout list;
    private Button start;
    private final Runnable send = this::sendNow;

    CountScreen(MainActivity a, String id, String name) { super(a); this.id = id; this.name = name; }

    @Override String title() { return name; }
    @Override protected View make() {
        big = ui.centred(ui.text("0", 60, Ui.PETROL_INK, true));
        under = ui.centred(ui.text("", 16, Ui.INK2, false));
        news = ui.notice("", "warn"); news.setVisibility(View.GONE);
        start = ui.button("", true, () -> a.gun.read(!a.gun.reading()));
        list = ui.column(8);
        LinearLayout page = ui.column(10, ui.card(big, under), news, start, ui.small("When you are done, finish the count on the computer: Stock, Counts. It shows every difference before the stock changes."), list);
        page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        ScrollView s = new ScrollView(a);
        s.addView(page);
        draw();
        return s;
    }

    @Override void key(boolean down) { a.gun.read(down && !closed); }
    @Override void tag(String raw) {
        String epc = Epc.clean(raw);
        if (epc == null || !bag.add(epc)) return;
        a.gun.beep();
        a.runOnUiThread(() -> { if (!drawing) { drawing = true; a.later(() -> { drawing = false; draw(); }, 120); } if (!sending) { a.cancel(send); a.later(send, 500); } });
    }
    @Override void gunChanged() { if (big != null) draw(); }
    @Override void shown() { a.later(send, 200); lines(); }

    private void sendNow() {
        // It goes on when the page is in the back, as long as there is something to send.
        if (sending || closed) return;
        List<String> next = bag.without(sent, Shop.GROUP);
        if (next.isEmpty()) return;
        sending = true;
        a.quiet(() -> a.shop.sendCount(id, next), s -> {
            sending = false; offline = false;
            sent.addAll(next);
            unknown += s.unknown; sold += s.sold; elsewhere += s.elsewhere;
            draw();
            if (bag.size() > sent.size()) sendNow(); else lines();
        }, e -> {
            sending = false;
            if (e instanceof Api.Offline) { offline = true; a.later(send, 4000); }
            else if (e instanceof Api.Refused && ((Api.Refused) e).signedOut()) a.refused(e);
            else { closed = true; if (a.inFront(this)) a.refused(e); }
            draw();
        });
    }

    private void lines() {
        a.quiet(() -> a.shop.countLines(id), lines -> {
            list.removeAllViews();
            int left = 0;
            for (Shop.CountLine l : lines) {
                if (!l.done) { left++; continue; }
                long more = l.counted - l.expected;
                list.addView(ui.line(l.name, l.sku + "\n" + (more == 0 ? "All here" : more < 0 ? Shop.qty(-more) + " missing" : Shop.qty(more) + " more than expected"), Shop.qty(l.counted) + " of " + Shop.qty(l.expected), null), Ui.wide());
            }
            if (left > 0) list.addView(ui.small(left == 1 ? "1 item is not counted yet." : left + " items are not counted yet."), Ui.wide());
        }, e -> { });
    }

    private void draw() {
        if (big == null) return;
        int waiting = bag.size() - sent.size();
        big.setText(String.valueOf(sent.size() - unknown - sold - elsewhere + waiting));
        List<String> words = new ArrayList<>();
        words.add("pieces read");
        if (unknown > 0) words.add(unknown + " not in the system");
        if (sold > 0) words.add(sold + " sold");
        if (elsewhere > 0) words.add(elsewhere + " of another store");
        under.setText(String.join(", ", words));
        news.setVisibility(offline && waiting > 0 || closed ? View.VISIBLE : View.GONE);
        news.setText(closed ? "This count was finished on the computer. Go back and start another one." : "No connection. You can go on reading. " + waiting + " wait here and are sent as soon as it is back.");
        boolean reading = a.gun.reading();
        start.setText(reading ? "Stop reading" : "Start reading, or hold the key");
        Ui.usable(start, a.gun.ready() && !closed);
    }

    @Override boolean stay() {
        int waiting = bag.size() - sent.size();
        if (waiting == 0 || closed) return false;
        a.ask("Leave now?", waiting + " tags are not sent yet and are lost when you leave.", "Leave", () -> { closed = true; a.leave(this); });
        return true;
    }
}
