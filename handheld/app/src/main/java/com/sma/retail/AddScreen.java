package com.sma.retail;

import android.app.DatePickerDialog;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.sma.retail.core.Api;
import com.sma.retail.core.Epc;
import com.sma.retail.core.Shop;
import com.sma.retail.core.TagBag;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** New stock that came with the company's tags: hold the key, read the whole carton, save. Each new tag is one more piece. */
final class AddScreen extends Screen {
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);
    private Shop.Item item;
    private final TagBag bag = new TagBag();
    /** What the server said about each tag so far. */
    private final Map<String, Shop.Tag> known = new HashMap<>();
    private boolean newStock = true, looking, offline;
    private LocalDate expires;
    /** Saved from this page. Reading them once more means nothing. */
    private final Set<String> mine = ConcurrentHashMap.newKeySet();

    private TextView stock, big, under, others, news;
    private EditText batch, came;
    private Button date, start, save, forget;
    private final Runnable look = this::lookNow;

    AddScreen(MainActivity a, Shop.Item item) { super(a); this.item = item; }

    @Override String title() { return newStock ? "Add stock" : "Link tags"; }
    @Override protected View make() {
        stock = ui.small("");
        big = ui.centred(ui.text("0", 56, Ui.PETROL_INK, true));
        under = ui.centred(ui.text("", 16, Ui.INK2, false));
        others = ui.notice("", "warn"); others.setVisibility(View.GONE);
        news = ui.notice("", "good"); news.setVisibility(View.GONE);
        batch = ui.words("If it has one");
        came = ui.number("If you know it");
        Ui.onChange(came, t -> draw());
        date = ui.button("", false, this::pickDate);
        start = ui.button("", false, () -> a.gun.read(!a.gun.reading()));
        save = ui.button("", true, this::save);
        forget = ui.button("Start over", false, () -> a.ask("Forget these tags?", "Nothing was saved yet. You can read them again.", "Forget them", () -> { bag.clear(); known.clear(); draw(); }));
        int range = a.saved.getInt("range", Gun.MEDIUM);
        LinearLayout page = ui.column(10,
            ui.card(ui.title(item.name), ui.code(item.sku + (item.barcode.isEmpty() ? "" : "   " + item.barcode)), stock),
            ui.choice(new String[]{"New stock", "Already in stock"}, 0, n -> { newStock = n == 0; a.retitle(); draw(); }),
            ui.labelled(item.expiry ? "Expiry date (needed for this item)" : "Expiry date, if it has one", date),
            ui.row(10, ui.labelled("Batch number", batch), ui.labelled("How many came?", came)),
            ui.labelled("How far it reads", ui.choice(new String[]{"Near", "Medium", "Far"}, range == Gun.NEAR ? 0 : range == Gun.FAR ? 2 : 1, n -> range(n))),
            ui.card(big, under), others, news, start, save, forget);
        page.setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(24));
        ScrollView s = new ScrollView(a);
        s.addView(page);
        draw();
        return s;
    }
    private void range(int n) {
        int dbm = n == 0 ? Gun.NEAR : n == 2 ? Gun.FAR : Gun.MEDIUM;
        a.saved.edit().putInt("range", dbm).apply();
        a.gun.power(dbm);
    }

    private void pickDate() {
        LocalDate d = expires == null ? LocalDate.now().plusMonths(6) : expires;
        DatePickerDialog w = new DatePickerDialog(a, (v, y, m, day) -> { expires = LocalDate.of(y, m + 1, day); draw(); }, d.getYear(), d.getMonthValue() - 1, d.getDayOfMonth());
        w.setButton(DatePickerDialog.BUTTON_NEUTRAL, "No date", (x, y) -> { expires = null; draw(); });
        w.show();
    }

    // ---------- reading ----------

    private boolean canRead() {
        if (item.expiry && newStock && expires == null) { a.tell("Expiry date first", "Type the expiry date on the carton. Every piece you read then gets it."); return false; }
        if (item.serialized && newStock) { a.tell("Serial numbers", "Each piece of this item needs its serial number. Add it on the computer: Stock, Add stock."); return false; }
        return true;
    }
    @Override void key(boolean down) { if (!down) a.gun.read(false); else if (canRead()) a.gun.read(true); }
    @Override void tag(String raw) { String epc = Epc.clean(raw); if (epc != null && !mine.contains(epc) && bag.add(epc)) { a.gun.beep(); a.runOnUiThread(this::came); } }
    @Override void gunChanged() { draw(); }
    private boolean drawing;
    private void came() {
        // Hundreds of tags can come in a second. The page is drawn a few times a second, whatever comes.
        if (!drawing) { drawing = true; a.later(() -> { drawing = false; draw(); }, 120); }
        a.cancel(look); a.later(look, 350);
    }
    @Override void shown() { offline = false; a.later(look, 200); draw(); }

    /** Asks what the new tags are, so a tag of another item is seen before anything is saved. */
    private void lookNow() {
        if (looking || !a.inFront(this)) return;
        List<String> ask = bag.without(known.keySet(), Shop.GROUP);
        if (ask.isEmpty()) return;
        looking = true;
        a.quiet(() -> a.shop.look(ask, item.id), tags -> { looking = false; offline = false; for (Shop.Tag t : tags) known.put(t.epc, t); draw(); lookNow(); },
            e -> { looking = false; if (e instanceof Api.Offline) { offline = true; draw(); a.later(look, 4000); } else if (a.inFront(this)) a.refused(e); });
    }

    private List<String> ready() {
        List<String> yes = new ArrayList<>();
        for (String epc : bag.all()) { Shop.Tag t = known.get(epc); if (t == null || t.forItem(item.id) == Shop.State.NEW) yes.add(epc); }
        return yes;
    }

    private void draw() {
        if (big == null) return;
        int here = 0, sold = 0; List<String> other = new ArrayList<>();
        for (String epc : bag.all()) {
            Shop.Tag t = known.get(epc);
            if (t == null) continue;
            switch (t.forItem(item.id)) {
                case HERE -> here++;
                case SOLD -> sold++;
                case OTHER -> other.add(t.name.isEmpty() ? "another item" : t.name);
                default -> { }
            }
        }
        int n = ready().size();
        long expected = 0, got = n + here + mine.size();
        try { expected = Long.parseLong(came.getText().toString()); } catch (NumberFormatException ignored) { }
        stock.setText(Shop.qty(item.left) + " " + item.unit + " in stock at " + a.store.name);
        big.setText(String.valueOf(n));
        List<String> words = new ArrayList<>();
        words.add(n == 1 ? "new tag" : "new tags");
        if (expected > 0 && got != expected) words.add(got < expected ? (expected - got) + " not read yet" : (got - expected) + " more than came");
        if (here > 0) words.add(here + " already entered");
        if (sold > 0) words.add(sold + " sold before");
        if (offline) words.add("no connection, reading goes on");
        under.setText(String.join(", ", words));
        others.setVisibility(other.isEmpty() ? View.GONE : View.VISIBLE);
        others.setText(other.isEmpty() ? "" : (other.size() == 1 ? "1 tag is not this item: " : other.size() + " tags are not this item: ") + String.join(", ", new java.util.LinkedHashSet<>(other)) + ". They are left out.");
        date.setText(expires == null ? "Choose a date" : expires.format(DAY));
        boolean reading = a.gun.reading();
        start.setText(reading ? "Stop reading" : "Start reading, or hold the key");
        Ui.usable(start, a.gun.ready());
        save.setText(newStock ? "Add " + n + " to stock" : "Link " + n + (n == 1 ? " tag" : " tags"));
        Ui.usable(save, n > 0 && !reading);
        forget.setVisibility(bag.size() > 0 && !reading ? View.VISIBLE : View.GONE);
    }

    // ---------- saving ----------

    private void save() {
        if (!canRead()) return;
        List<String> epcs = ready();
        if (epcs.isEmpty()) return;
        String n = epcs.size() == 1 ? "1 piece" : epcs.size() + " pieces";
        a.ask(newStock ? "Add " + n + "?" : "Link " + n + "?", item.name + "\n" + a.store.name + (newStock && expires != null ? "\nExpires " + expires.format(DAY) : "") + (newStock ? "" : "\nThe stock figure does not change."), newStock ? "Add" : "Link", () -> send(epcs));
    }

    private void send(List<String> epcs) {
        boolean stock = newStock;
        String day = expires == null ? null : expires.toString(), lot = batch.getText().toString();
        List<Shop.Entered> answers = new ArrayList<>();
        // In groups. When the connection breaks in between, the groups that arrived are kept, and pressing the button again sends the rest.
        a.ask("Saving…", () -> {
            Exception stopped = null;
            for (int i = 0; i < epcs.size() && stopped == null; i += Shop.GROUP)
                try { answers.addAll(a.shop.enter(item, a.store.id, epcs.subList(i, Math.min(epcs.size(), i + Shop.GROUP)), stock, day, lot)); } catch (Api.Offline | Api.Refused e) { stopped = e; }
            Shop.Item now = null;
            if (stopped == null) try { now = a.shop.item(item.id, a.store.id).item; } catch (Api.Offline | Api.Refused ignored) { }
            return new Object[]{stopped, now};
        }, r -> {
            List<String> done = new ArrayList<>();
            List<String> no = new ArrayList<>();
            for (Shop.Entered e : answers) if (e.ok) done.add(e.epc); else { no.add(e.reason); known.remove(e.epc); }
            bag.remove(done);
            mine.addAll(done);
            // Nobody knows what became of a group without an answer. Asking again tells.
            if (r[0] != null) for (String e : bag.all()) known.remove(e);
            if (r[1] != null) item = (Shop.Item) r[1];
            if (!done.isEmpty()) {
                news.setText(done.size() + (done.size() == 1 ? " piece" : " pieces") + (stock ? " added. " : " linked. ") + (r[1] == null ? "" : "Now " + Shop.qty(item.left) + " in stock."));
                ui.paint(news, "good"); news.setVisibility(View.VISIBLE);
                if (no.isEmpty()) a.gun.right();
            }
            draw(); lookNow();
            if (r[0] != null) a.refused((Exception) r[0]);
            else if (!no.isEmpty()) { a.gun.wrong(); a.tell(no.size() == 1 ? "1 tag was not taken" : no.size() + " tags were not taken", String.join("\n", new java.util.LinkedHashSet<>(no))); }
        });
    }

    @Override boolean stay() {
        if (ready().isEmpty()) return false;
        a.ask("Leave without saving?", ready().size() + " tags were read and are not saved.", "Leave", () -> { bag.clear(); a.leave(this); });
        return true;
    }
}
