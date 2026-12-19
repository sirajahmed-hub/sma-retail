package com.sma.retail.core;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Where the server is, and the code of its certificate when the shop made that certificate itself. */
public final class Link {
    /** What the QR code on the Readers page starts with: sma-retail|code|address|address... */
    public static final String MARK = "sma-retail|";
    /** The address over a USB cable. */
    public static final String CABLE = "http://127.0.0.1:5280";

    public final String url;
    public final String code;

    private Link(String url, String code) { this.url = url; this.code = code; }

    /** The addresses in a scanned QR code, or the one that was typed. The message of the exception can be shown as it is. */
    public static List<Link> parse(String text) {
        String t = text == null ? "" : text.trim();
        List<Link> links = new ArrayList<>();
        if (t.toLowerCase(Locale.ROOT).startsWith(MARK)) {
            String[] parts = t.split("\\|");
            String code = parts.length > 1 ? parts[1].trim().toUpperCase(Locale.ROOT) : "";
            if (!code.matches("[0-9A-F]{64}")) throw new IllegalArgumentException("That QR code is not complete. Scan it again.");
            for (int i = 2; i < parts.length; i++) links.add(new Link(address(parts[i]), code));
            if (links.isEmpty()) throw new IllegalArgumentException("There is no address in that QR code. The computer may not be on the network.");
        } else {
            links.add(new Link(address(t), ""));
        }
        return links;
    }

    public static Link of(String url, String code) { return new Link(address(url), code == null ? "" : code); }

    private static String address(String typed) {
        String t = typed.trim();
        if (t.isEmpty()) throw new IllegalArgumentException("Type the address of the server.");
        if (!t.contains("://")) t = (t.startsWith("127.0.0.1") || t.toLowerCase(Locale.ROOT).startsWith("localhost") ? "http://" : "https://") + t;
        URI u;
        try { u = URI.create(t); } catch (IllegalArgumentException e) { u = null; }
        if (u == null || u.getHost() == null || u.getUserInfo() != null) throw new IllegalArgumentException("That is not an address. It looks like https://192.168.1.10:5443.");
        String scheme = u.getScheme().toLowerCase(Locale.ROOT), host = u.getHost().toLowerCase(Locale.ROOT);
        boolean here = host.equals("127.0.0.1") || host.equals("localhost");
        // Names, passwords and stock never go over the air unencrypted.
        if (!scheme.equals("https") && !(scheme.equals("http") && here)) throw new IllegalArgumentException("The address must start with https://.");
        return scheme + "://" + host + (u.getPort() > 0 ? ":" + u.getPort() : "");
    }
}
