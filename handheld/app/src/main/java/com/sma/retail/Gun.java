package com.sma.retail;

import android.content.Context;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import com.rscja.barcode.BarcodeDecoder;
import com.rscja.barcode.BarcodeFactory;
import com.rscja.deviceapi.RFIDWithUHFUART;
import com.rscja.deviceapi.entity.UHFTAGInfo;
import com.rscja.scanner.utility.ScannerUtility;

import com.sma.retail.core.Epc;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The C72's RFID reader and barcode scanner. They are held only while the app is on the screen.
 * The reader takes one command at a time, so every command goes through one thread. The listener is called on the main thread,
 * except for {@link Listener#tag}, which has to be quick.
 */
final class Gun {
    interface Listener {
        /** On the reader's own thread, for every read. The same tag comes many times a second. */
        void tag(String epc);
        void barcode(String text);
        /** Something changed: ready or not, reading or not. */
        void changed();
    }
    interface Near { void found(List<String> epcs); }
    interface Wrote { void done(boolean ok); }
    /** How close the tag is, from 0 to 100. */
    interface Closer { void at(int percent); }

    static final int NEAR = 10, MEDIUM = 20, FAR = 30;
    private static final int WRITING = 12;
    private static final String NO_PASSWORD = "00000000";
    /** Where the EPC starts in its part of the tag's memory, in bits. */
    private static final int EPC_AT = 32;

    private final Context context;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ToneGenerator tone = sound();

    private RFIDWithUHFUART reader;
    private BarcodeDecoder scanner;
    private volatile boolean open, ready, reading, finding;
    private volatile String problem = "";
    private volatile int power = MEDIUM;
    private long beeped;

    Gun(Context context, Listener listener) { this.context = context.getApplicationContext(); this.listener = listener; }

    boolean ready() { return ready; }
    boolean reading() { return reading; }
    /** What is wrong with the reader, or an empty text. */
    String problem() { return problem; }

    private void tell() { main.post(listener::changed); }

    // ---------- taking the reader and giving it back ----------

    void open(Context screen) {
        open = true; problem = ""; tell();
        worker.execute(() -> {
            if (!open) return;
            // Chainway's own background scanner listens to the same key. It is off while this app is on the screen.
            background(false);
            SystemClock.sleep(700);
            String why = "";
            for (int i = 0; i < 3 && open && !ready; i++) {
                try {
                    if (reader == null) reader = RFIDWithUHFUART.getInstance();
                    if (reader.init(screen)) { reader.setEPCMode(); reader.setPower(power); ready = true; break; }
                    why = "Code " + reader.getErrCode();
                    reader.free();
                } catch (Throwable t) { why = String.valueOf(t.getMessage() == null ? t : t.getMessage()); }
                SystemClock.sleep(800);
            }
            try {
                scanner = BarcodeFactory.getInstance().getBarcodeDecoder();
                if (scanner != null && scanner.open(screen)) scanner.setDecodeCallback(e -> {
                    if (e.getResultCode() != BarcodeDecoder.DECODE_SUCCESS || e.getBarcodeData() == null) return;
                    String text = e.getBarcodeData().trim();
                    if (!text.isEmpty()) main.post(() -> { if (open) { beep(); listener.barcode(text); } });
                });
                else scanner = null;
            } catch (Throwable t) { scanner = null; }
            problem = ready ? "" : "The RFID reader did not start. Close other apps that use it, then try again." + (why.isEmpty() ? "" : " (" + why + ")");
            tell();
        });
    }

    void close() {
        open = false;
        worker.execute(() -> {
            halt();
            ready = false;
            try { if (scanner != null) { scanner.stopScan(); scanner.close(); } } catch (Throwable ignored) { }
            try { if (reader != null) reader.free(); } catch (Throwable ignored) { }
            scanner = null;
            background(true);
        });
    }

    /** After the last close(). */
    void end() { worker.shutdown(); }

    private void background(boolean on) {
        try {
            ScannerUtility s = ScannerUtility.getScannerInerface();
            if (on) { s.enableFunction(context, ScannerUtility.FUNCTION_2D); s.open(context); }
            else { s.disableFunction(context, ScannerUtility.FUNCTION_2D); s.close(context); }
        } catch (Throwable ignored) { }
    }

    // ---------- reading many tags ----------

    /** Stops whatever the reader is doing. Only on the worker thread. */
    private void halt() {
        try { if (reading && reader != null) reader.stopInventory(); } catch (Throwable ignored) { }
        try { if (finding && reader != null) reader.stopLocation(); } catch (Throwable ignored) { }
        reading = false; finding = false;
    }

    void read(boolean on) {
        worker.execute(() -> {
            if (on == reading || (on && !(open && ready))) return;
            halt();
            if (on) {
                try {
                    reader.setPower(power);
                    reader.setInventoryCallback(info -> { if (reading && info != null && info.getEPC() != null) listener.tag(info.getEPC()); });
                    reading = true; // before it starts, so the first tags count too
                    if (!reader.startInventoryTag()) { reading = false; problem = "The RFID reader did not answer. Try again."; }
                    else problem = "";
                } catch (Throwable t) { reading = false; problem = "The RFID reader did not answer. Try again."; }
            }
            tell();
        });
    }

    /** How far the reader reaches, from 1 to 30 dBm. A range chosen while reading starts with the next read. */
    void power(int dbm) {
        power = dbm;
        worker.execute(() -> { try { if (ready && !reading && !finding) reader.setPower(dbm); } catch (Throwable ignored) { } });
    }

    // ---------- barcodes ----------

    void scan(boolean on) {
        worker.execute(() -> { try { if (scanner != null && open) { if (on) scanner.startScan(); else scanner.stopScan(); } } catch (Throwable ignored) { } });
    }

    // ---------- finding one piece ----------

    void find(String epc, Closer closer) {
        worker.execute(() -> {
            if (!open || !ready || finding) return;
            halt();
            try {
                reader.setPower(FAR);
                finding = true;
                if (!reader.startLocation(context, epc, RFIDWithUHFUART.Bank_EPC, EPC_AT, (value, valid) -> { if (finding) main.post(() -> closer.at(valid ? Math.max(0, Math.min(100, value)) : 0)); }))
                    { finding = false; problem = "The RFID reader did not answer. Try again."; }
                else problem = "";
            } catch (Throwable t) { finding = false; problem = "The RFID reader did not answer. Try again."; }
            tell();
        });
    }

    void stopFinding() {
        worker.execute(() -> { if (finding) { halt(); try { reader.setPower(power); } catch (Throwable ignored) { } tell(); } });
    }

    // ---------- writing a tag ----------

    /** The tags right in front of the reader, with little power so that only a close one answers. */
    void near(Near answer) {
        worker.execute(() -> {
            List<String> found = new ArrayList<>();
            if (open && ready) {
                halt();
                found.addAll(around());
            }
            main.post(() -> answer.found(found));
        });
    }

    private Set<String> around() {
        Set<String> found = new LinkedHashSet<>();
        try {
            reader.setPower(WRITING);
            for (int i = 0; i < 12; i++) {
                UHFTAGInfo t = reader.inventorySingleTag();
                String epc = t == null ? null : Epc.clean(t.getEPC());
                if (epc != null) found.add(epc);
            }
        } catch (Throwable ignored) { }
        finally { try { reader.setPower(power); } catch (Throwable ignored) { } }
        return found;
    }

    /** Writes a new EPC on the tag that has the old one now, and reads it back. No other tag is touched. */
    void write(String old, String epc, Wrote answer) {
        worker.execute(() -> {
            boolean ok = false;
            if (open && ready) {
                halt();
                try {
                    reader.setPower(WRITING);
                    for (int i = 0; i < 3 && !ok; i++) {
                        reader.writeDataToEpc(NO_PASSWORD, RFIDWithUHFUART.Bank_EPC, EPC_AT, old.length() * 4, old, epc);
                        // What the reader says is not enough. The tag itself has to answer with its new EPC.
                        ok = around().contains(epc);
                        reader.setPower(WRITING);
                    }
                } catch (Throwable ignored) { }
                finally { try { reader.setPower(power); } catch (Throwable ignored) { } }
            }
            boolean wrote = ok;
            main.post(() -> answer.done(wrote));
        });
    }

    // ---------- sounds ----------

    private static ToneGenerator sound() { try { return new ToneGenerator(AudioManager.STREAM_MUSIC, 80); } catch (RuntimeException e) { return null; } }

    /** A short sound for a new tag. Many tags at once do not make a queue of sounds. */
    void beep() {
        long now = SystemClock.elapsedRealtime();
        if (tone == null || now - beeped < 70) return;
        beeped = now;
        tone.startTone(ToneGenerator.TONE_PROP_BEEP, 35);
    }
    void wrong() { if (tone != null) tone.startTone(ToneGenerator.TONE_PROP_NACK, 250); }
    void right() { if (tone != null) tone.startTone(ToneGenerator.TONE_PROP_ACK, 180); }
}
