package com.sma.retail.phone.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSession;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509ExtendedTrustManager;

/**
 * The computer SMA Retail runs on. A shop has no public name a certificate could be bought for, so that computer makes its own.
 * The app was built with the code of that one certificate. It talks to that computer, or to one with an ordinary public certificate, and to nothing else.
 */
public final class Server {
    /** Why it cannot be opened. The message can be shown as it is. */
    public static final class No extends Exception {
        public No(String message) { super(message); }
    }

    private Server() { }

    /** The address in the one way it is kept: https://192.168.1.10:5443. The message of the exception can be shown as it is. */
    public static String address(String typed) {
        String t = typed == null ? "" : typed.trim();
        if (t.isEmpty()) throw new IllegalArgumentException("Type the address of the computer.");
        if (!t.contains("://")) t = "https://" + t;
        URI u;
        try { u = URI.create(t); } catch (IllegalArgumentException e) { u = null; }
        if (u == null || u.getHost() == null || u.getUserInfo() != null) throw new IllegalArgumentException("That is not an address. It looks like https://192.168.1.10:5443.");
        if (!"https".equalsIgnoreCase(u.getScheme())) throw new IllegalArgumentException("The address must start with https://.");
        return "https://" + u.getHost().toLowerCase(Locale.ROOT) + (u.getPort() > 0 && u.getPort() != 443 ? ":" + u.getPort() : "");
    }

    /** The addresses the app was built with, in the order to try them. */
    public static List<String> addresses(String joined) {
        List<String> all = new ArrayList<>();
        for (String s : joined.split(",")) if (!s.trim().isEmpty()) all.add(address(s));
        return all;
    }

    /** True for a page of this shop's computer. */
    public static boolean here(String base, String url) {
        try { return address(url).equals(base); } catch (IllegalArgumentException e) { return false; }
    }

    /** True for a page of the till, or of the office. They are on the same computer, but a phone is one or the other at a time. */
    public static boolean inside(String base, String url, boolean till) {
        if (!here(base, url)) return false;
        String path = URI.create(url.trim()).getPath();
        return till == (path.equals("/till") || path.startsWith("/till/"));
    }

    /** How a certificate is recognised: the SHA-256 of the whole of it. */
    public static String codeOf(byte[] certificate) {
        try {
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(certificate)) s.append(String.format("%02X", b));
            return s.toString();
        } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
    }

    public static boolean known(X509Certificate certificate, String code) {
        try { return certificate != null && code.length() == 64 && MessageDigest.isEqual(codeOf(certificate.getEncoded()).getBytes(StandardCharsets.US_ASCII), code.getBytes(StandardCharsets.US_ASCII)); }
        catch (CertificateException e) { return false; }
    }

    /** Asks for a page, to find out whether SMA Retail can be opened there. It waits for the answer. */
    public static void knock(String base, String code) throws No {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/till").openConnection();
            HttpsURLConnection s = (HttpsURLConnection) c;
            SSLContext own = SSLContext.getInstance("TLS");
            own.init(null, new TrustManager[]{new ThisOneOrPublic(code)}, null);
            HostnameVerifier usual = s.getHostnameVerifier();
            s.setSSLSocketFactory(own.getSocketFactory());
            // The shop's own certificate has been recognised as a whole, whatever address the router gave the computer today.
            s.setHostnameVerifier((host, session) -> known(first(session), code) || usual.verify(host, session));
            c.setConnectTimeout(6000);
            c.setReadTimeout(12000);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            int status = c.getResponseCode();
            if (status == 400) throw new No("The computer answers, but does not know this address yet. Start SMA Retail there again.");
            if (status != 200 || !start(c.getInputStream()).contains("SMA Retail")) throw new No("Something else answers at " + base + ". Check the address.");
        } catch (SSLException e) {
            throw new No(stranger(e) ? "The computer at " + base + " is not the one this app was made for. Ask for a new app from that computer." : "The connection to " + base + " broke off. Try again.");
        } catch (IOException | GeneralSecurityException e) {
            throw new No("Nothing answers at " + base + ". SMA Retail must be running there, and this device must be on the same Wi-Fi.");
        } finally { if (c != null) c.disconnect(); }
    }

    /** True when the certificate was the reason, and not a connection that broke off. */
    private static boolean stranger(Throwable e) {
        for (int i = 0; e != null && i < 10; i++, e = e.getCause()) if (e instanceof CertificateException || e instanceof SSLPeerUnverifiedException) return true;
        return false;
    }

    private static X509Certificate first(SSLSession session) {
        try { return session.getPeerCertificates()[0] instanceof X509Certificate x ? x : null; } catch (SSLException e) { return null; }
    }

    private static String start(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[4096];
        for (int n; out.size() < 65536 && (n = in.read(part)) > 0; ) out.write(part, 0, n);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static final class ThisOneOrPublic extends X509ExtendedTrustManager {
        private final String code;
        private final X509ExtendedTrustManager usual;

        ThisOneOrPublic(String code) throws GeneralSecurityException {
            this.code = code;
            TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            f.init((KeyStore) null);
            X509ExtendedTrustManager found = null;
            for (TrustManager m : f.getTrustManagers()) if (m instanceof X509ExtendedTrustManager x) found = x;
            if (found == null) throw new GeneralSecurityException("No usual check of certificates here");
            usual = found;
        }

        private boolean own(X509Certificate[] chain) { return chain != null && chain.length > 0 && known(chain[0], code); }

        @Override public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException { if (!own(chain)) usual.checkServerTrusted(chain, type); }
        @Override public void checkServerTrusted(X509Certificate[] chain, String type, Socket socket) throws CertificateException { if (!own(chain)) usual.checkServerTrusted(chain, type, socket); }
        @Override public void checkServerTrusted(X509Certificate[] chain, String type, SSLEngine engine) throws CertificateException { if (!own(chain)) usual.checkServerTrusted(chain, type, engine); }
        @Override public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException { throw new CertificateException(); }
        @Override public void checkClientTrusted(X509Certificate[] chain, String type, Socket socket) throws CertificateException { throw new CertificateException(); }
        @Override public void checkClientTrusted(X509Certificate[] chain, String type, SSLEngine engine) throws CertificateException { throw new CertificateException(); }
        @Override public X509Certificate[] getAcceptedIssuers() { return usual.getAcceptedIssuers(); }
    }
}
