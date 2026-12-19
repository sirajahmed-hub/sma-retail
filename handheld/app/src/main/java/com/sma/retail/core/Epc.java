package com.sma.retail.core;

/** The number in a tag. The same rule as on the server: 24 to 96 letters and digits (0-9, A-F). */
public final class Epc {
    private Epc() { }

    /** The EPC in capitals without spaces, or null when it is not one. */
    public static String clean(String raw) {
        if (raw == null) return null;
        StringBuilder s = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == ' ' || c == '-' || c == ':') continue;
            if (c >= 'a' && c <= 'f') c -= 32;
            if (!(c >= '0' && c <= '9') && !(c >= 'A' && c <= 'F')) return null;
            s.append(c);
        }
        return s.length() >= 24 && s.length() <= 96 && s.length() % 4 == 0 ? s.toString() : null;
    }
}
