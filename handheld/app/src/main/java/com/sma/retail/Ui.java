package com.sma.retail;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.function.Consumer;
import java.util.function.IntConsumer;

/** The few kinds of things the screens are made of. Colours are those of the office pages. */
final class Ui {
    static final int INK = 0xFF1C3437, INK2 = 0xFF4D6569, PETROL = 0xFF14756F, PETROL_WASH = 0xFFDFF0EF, PETROL_INK = 0xFF0A5F5B, SURFACE = 0xFFFFFFFF, WELL = 0xFFE0E9EB, LINE = 0xFFD5DEE1,
        RED = 0xFFA32621, RED_WASH = 0xFFFBE7E6, AMBER = 0xFF7A4D00, AMBER_WASH = 0xFFFFF1D1, GREEN = 0xFF12633A, GREEN_WASH = 0xFFDCF3E4;

    private final Context c;
    private final float dp;

    Ui(Context c) { this.c = c; dp = c.getResources().getDisplayMetrics().density; }

    int dp(float n) { return Math.round(n * dp); }

    Drawable box(int fill, int edge, float radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill); d.setCornerRadius(radius * dp);
        if (edge != 0) d.setStroke(dp(1), edge);
        return d;
    }
    private Drawable pressed(Drawable box) { return new RippleDrawable(ColorStateList.valueOf(0x33000000), box, null); }

    /** One thing under the other, with the same space between them. */
    LinearLayout column(int gap, View... views) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable space = new GradientDrawable();
        space.setSize(0, dp(gap));
        l.setDividerDrawable(space); l.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        for (View v : views) if (v != null) l.addView(v, wide());
        return l;
    }
    /** Side by side, each with the same width. */
    LinearLayout row(int gap, View... views) {
        LinearLayout l = new LinearLayout(c);
        GradientDrawable space = new GradientDrawable();
        space.setSize(dp(gap), 0);
        l.setDividerDrawable(space); l.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        for (View v : views) l.addView(v, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
        return l;
    }
    static LinearLayout.LayoutParams wide() { return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT); }

    LinearLayout card(View... views) {
        LinearLayout l = column(8, views);
        l.setBackground(box(SURFACE, LINE, 12));
        l.setPadding(dp(14), dp(12), dp(14), dp(12));
        return l;
    }

    TextView text(CharSequence s, float size, int colour, boolean bold) {
        TextView t = new TextView(c);
        t.setText(s); t.setTextSize(size); t.setTextColor(colour);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    TextView text(CharSequence s) { return text(s, 16, INK, false); }
    TextView small(CharSequence s) { return text(s, 14, INK2, false); }
    TextView title(CharSequence s) { return text(s, 18, INK, true); }
    TextView code(CharSequence s) { TextView t = text(s, 13, INK2, false); t.setTypeface(Typeface.MONOSPACE); return t; }
    TextView centred(TextView t) { t.setGravity(Gravity.CENTER_HORIZONTAL); return t; }

    /** A coloured line of news: "good", "warn", "bad", or anything else for a plain one. */
    TextView notice(CharSequence s, String kind) {
        TextView t = text(s, 16, INK, false);
        t.setPadding(dp(12), dp(10), dp(12), dp(10));
        paint(t, kind);
        return t;
    }
    void paint(TextView t, String kind) {
        t.setTextColor(kind.equals("good") ? GREEN : kind.equals("warn") ? AMBER : kind.equals("bad") ? RED : PETROL_INK);
        t.setBackground(box(kind.equals("good") ? GREEN_WASH : kind.equals("warn") ? AMBER_WASH : kind.equals("bad") ? RED_WASH : PETROL_WASH, 0, 10));
    }

    Button button(String s, boolean main, Runnable act) {
        Button b = new Button(c);
        b.setText(s); b.setAllCaps(false); b.setTextSize(17); b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setMinHeight(dp(52)); b.setMinimumHeight(dp(52)); b.setPadding(dp(12), dp(8), dp(12), dp(8)); b.setStateListAnimator(null);
        look(b, main);
        b.setOnClickListener(v -> act.run());
        return b;
    }
    void look(Button b, boolean main) { b.setTextColor(main ? 0xFFFFFFFF : PETROL_INK); b.setBackground(pressed(box(main ? PETROL : SURFACE, main ? 0 : LINE, 12))); }
    static void usable(View v, boolean on) { v.setEnabled(on); v.setAlpha(on ? 1 : .45f); }

    /** A line that can be pressed, with smaller words under it. */
    View line(CharSequence head, CharSequence sub, CharSequence right, Runnable act) {
        LinearLayout words = column(2, text(head, 16, INK, true), sub == null || sub.length() == 0 ? null : small(sub));
        LinearLayout l = new LinearLayout(c);
        l.setGravity(Gravity.CENTER_VERTICAL);
        l.addView(words, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (right != null) { TextView r = text(right, 18, PETROL_INK, true); r.setPadding(dp(10), 0, 0, 0); l.addView(r); }
        l.setPadding(dp(14), dp(10), dp(14), dp(10)); l.setMinimumHeight(dp(52));
        l.setBackground(act == null ? box(SURFACE, LINE, 12) : pressed(box(SURFACE, LINE, 12)));
        if (act != null) { l.setClickable(true); l.setFocusable(true); l.setOnClickListener(v -> act.run()); }
        return l;
    }

    EditText field(String hint, int type) {
        EditText e = new EditText(c);
        e.setHint(hint); e.setInputType(type); e.setTextSize(17); e.setTextColor(INK); e.setHintTextColor(0xFF7A8E92); e.setSingleLine(true);
        e.setBackground(box(SURFACE, 0xFFA9BBBF, 10)); e.setPadding(dp(12), dp(10), dp(12), dp(10)); e.setMinHeight(dp(50));
        e.setImeOptions(EditorInfo.IME_ACTION_DONE);
        return e;
    }
    EditText words(String hint) { return field(hint, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS); }
    EditText secret(String hint) { EditText e = field(hint, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); e.setTypeface(Typeface.DEFAULT); return e; }
    EditText number(String hint) { return field(hint, InputType.TYPE_CLASS_NUMBER); }
    static void onEnter(EditText e, Runnable act) { e.setOnEditorActionListener((v, id, key) -> { if (key != null && key.getAction() != android.view.KeyEvent.ACTION_DOWN) return true; act.run(); return true; }); }
    static void onChange(EditText e, Consumer<String> act) {
        e.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int n) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int n) { }
            @Override public void afterTextChanged(Editable s) { act.accept(s.toString()); }
        });
    }

    View labelled(String label, View field) { return column(4, text(label, 14, INK2, true), field); }

    /** A few choices next to each other, one of them on. */
    LinearLayout choice(String[] names, int on, IntConsumer act) {
        Button[] all = new Button[names.length];
        for (int i = 0; i < names.length; i++) {
            int n = i;
            all[i] = button(names[i], i == on, () -> { for (int k = 0; k < all.length; k++) look(all[k], k == n); act.accept(n); });
            all[i].setTextSize(15); all[i].setMinHeight(dp(46)); all[i].setMinimumHeight(dp(46)); all[i].setPadding(dp(4), dp(4), dp(4), dp(4));
        }
        return row(6, all);
    }
}
