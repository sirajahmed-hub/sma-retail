package com.sma.retail;

import android.view.View;

/** One page of the app. Everything here is called on the main thread, except {@link #tag}. */
abstract class Screen {
    final MainActivity a;
    final Ui ui;
    private View view;

    Screen(MainActivity a) { this.a = a; ui = a.ui; }

    abstract String title();
    protected abstract View make();
    final View view() { if (view == null) view = make(); return view; }

    /** It came to the front, for the first time or again. */
    void shown() { }
    /** Another page came over it, or the app went to the background. */
    void hidden() { a.gun.read(false); }
    /** True when it wants to stay, for example to ask first. */
    boolean stay() { return false; }

    /** The key under the finger was pressed or let go. */
    void key(boolean down) { }
    /** From the reader's own thread, for every read. */
    void tag(String epc) { }
    void barcode(String text) { }
    /** The reader is ready or not, or started or stopped reading. */
    void gunChanged() { }
}
