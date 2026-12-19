package com.sma.retail;

import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/** Warmer, colder: how close one tag is. */
final class FindScreen extends Screen {
    private final String epc, name;
    private TextView big, words;
    private ProgressBar bar;
    private Button start;
    private boolean on;
    private int percent;
    private final Runnable beep = this::beepNow;

    FindScreen(MainActivity a, String epc, String name) { super(a); this.epc = epc; this.name = name; }

    @Override String title() { return "Find a piece"; }
    @Override protected View make() {
        big = ui.centred(ui.text("–", 72, Ui.PETROL_INK, true));
        words = ui.centred(ui.text("Hold the scan key and walk slowly. Turn the handheld from side to side.", 17, Ui.INK2, false));
        bar = new ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100); bar.setMinimumHeight(ui.dp(26)); bar.setScaleY(3);
        start = ui.button("Start", true, () -> search(!on));
        LinearLayout page = ui.column(22, ui.card(ui.title(name), ui.code(epc)), big, bar, words, start);
        page.setPadding(ui.dp(16), ui.dp(16), ui.dp(16), ui.dp(16)); page.setGravity(Gravity.TOP);
        return page;
    }

    @Override void key(boolean down) { search(down); }
    private void search(boolean go) {
        if (go == on || (go && !a.gun.ready())) return;
        on = go;
        start.setText(go ? "Stop" : "Start");
        if (go) { at(0); a.gun.find(epc, n -> { if (on) at(n); }); a.later(beep, 300); }
        else { a.gun.stopFinding(); a.cancel(beep); }
    }
    private void at(int n) {
        percent = n;
        big.setText(n == 0 ? "–" : String.valueOf(n)); bar.setProgress(n);
        words.setText(n == 0 ? "Not heard yet. Walk slowly along the shelves." : n < 40 ? "Far away" : n < 70 ? "Closer" : n < 90 ? "Very close" : "Right here");
    }
    private void beepNow() {
        if (!on) return;
        if (percent > 0) a.gun.beep();
        a.later(beep, percent == 0 ? 300 : Math.max(90, 900 - percent * 9L));
    }
    @Override void gunChanged() { if (start != null) { Ui.usable(start, a.gun.ready()); if (on && !a.gun.problem().isEmpty()) search(false); } }
    @Override void hidden() { if (on) search(false); super.hidden(); }
}
