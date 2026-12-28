package com.sma.retail.phone;

import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;

/** Gives a receipt or a label of the page to Android's own print window, and says when that is done. */
final class Paper extends PrintDocumentAdapter {
    private final PrintDocumentAdapter page;
    private final Runnable after;

    Paper(PrintDocumentAdapter page, Runnable after) { this.page = page; this.after = after; }

    @Override public void onStart() { page.onStart(); }
    @Override public void onLayout(PrintAttributes before, PrintAttributes now, CancellationSignal stop, LayoutResultCallback answer, Bundle more) { page.onLayout(before, now, stop, answer, more); }
    @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor to, CancellationSignal stop, WriteResultCallback answer) { page.onWrite(pages, to, stop, answer); }
    @Override public void onFinish() { page.onFinish(); after.run(); }
}
