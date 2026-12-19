package com.sma.retail.core;

import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.SSLException;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedTrustManager;

/** Talks to the server the way its own pages do. The sign-in is kept in memory only and is gone when the app is closed. */
public final class Api {
    /** A "no" from the server, with a message that can be shown as it is. */
    public static final class Refused extends Exception {
        public final int status;
        public final String code;
        Refused(int status, String code, String message) { super(message); this.status = status; this.code = code; }
        public boolean signedOut() { return status == 401 && code.equals("auth.required"); }
    }

    /** The server could not be reached. What was asked may or may not have been done. */
    public static final class Offline extends Exception {
        Offline(String message, Throwable cause) { super(message, cause); }
    }

    private final Link link;
    private final Map<String, String> cookies = new TreeMap<>();
    private final SSLContext own;

    public Api(Link link) {
        this.link = link;
        try {
            SSLContext c = null;
            if (!link.code.isEmpty()) { c = SSLContext.getInstance("TLS"); c.init(null, new TrustManager[]{new OnlyThisOne(link.code)}, null); }
            own = c;
        } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
    }

    public Link link() { return link; }
    public JsonElement get(String path) throws Refused, Offline { return send("GET", path, null); }
    public JsonElement post(String path, JsonElement body) throws Refused, Offline { return send("POST", path, body == null ? new JsonObject() : body); }

    private synchronized JsonElement send(String method, String path, JsonElement body) throws Refused, Offline {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(link.url + "/api" + path).openConnection();
            if (own != null && c instanceof HttpsURLConnection) {
                ((HttpsURLConnection) c).setSSLSocketFactory(own.getSocketFactory());
                ((HttpsURLConnection) c).setHostnameVerifier((host, session) -> true); // the certificate itself has been recognised, whatever address the router gave it today
            }
            c.setRequestMethod(method);
            c.setConnectTimeout(8000);
            c.setReadTimeout(40000);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestProperty("X-SMA-Request", "1");
            c.setRequestProperty("Accept", "application/json");
            if (!cookies.isEmpty()) {
                StringBuilder s = new StringBuilder();
                for (Map.Entry<String, String> e : cookies.entrySet()) s.append(s.length() > 0 ? "; " : "").append(e.getKey()).append('=').append(e.getValue());
                c.setRequestProperty("Cookie", s.toString());
            }
            if (body != null) {
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                c.getOutputStream().write(bytes);
            }
            int status = c.getResponseCode();
            keep(c.getHeaderFields());
            String text = read(status >= 400 ? c.getErrorStream() : c.getInputStream());
            if (status == 204) return JsonNull.INSTANCE;
            if (status == 502 || status == 503 || status == 504) throw new Offline("The server is not running.", null);
            JsonElement json;
            try { json = text.isEmpty() ? JsonNull.INSTANCE : JsonParser.parseString(text); } catch (JsonParseException e) { json = null; }
            if (status >= 200 && status < 300 && json != null) return json;
            JsonObject no = json != null && json.isJsonObject() ? json.getAsJsonObject() : new JsonObject();
            throw new Refused(status, J.text(no, "code", "error"), J.text(no, "title", status == 400 ? "That address does not belong to this server." : "This does not look like SMA Retail. Check the address."));
        } catch (SSLException e) {
            throw new Offline(link.code.isEmpty() ? "The certificate of this address is not trusted. Scan the QR code on the Readers page instead."
                : "This is not the server that this handheld was connected to. Scan the QR code on the Readers page again.", e);
        } catch (IOException e) {
            throw new Offline("There is no connection to the server.", e);
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void keep(Map<String, List<String>> headers) {
        for (Map.Entry<String, List<String>> h : headers.entrySet()) {
            if (h.getKey() == null || !h.getKey().equalsIgnoreCase("Set-Cookie")) continue;
            for (String line : h.getValue()) {
                String first = line.split(";", 2)[0];
                int eq = first.indexOf('=');
                if (eq <= 0) continue;
                String name = first.substring(0, eq).trim(), value = first.substring(eq + 1).trim();
                if (value.isEmpty()) cookies.remove(name); else cookies.put(name, value);
            }
        }
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] part = new byte[16384];
            for (int n; (n = s.read(part)) > 0; ) out.write(part, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** "?a=1&b=2" from names and values. What is null or empty is left out. */
    public static String query(String... pairs) {
        StringBuilder s = new StringBuilder();
        try {
            for (int i = 0; i + 1 < pairs.length; i += 2)
                if (pairs[i + 1] != null && !pairs[i + 1].isEmpty()) s.append(s.length() == 0 ? '?' : '&').append(pairs[i]).append('=').append(URLEncoder.encode(pairs[i + 1], "UTF-8"));
        } catch (java.io.UnsupportedEncodingException e) { throw new IllegalStateException(e); }
        return s.toString();
    }

    /** Accepts one certificate and no other. */
    private static final class OnlyThisOne extends X509ExtendedTrustManager {
        private final String code;
        OnlyThisOne(String code) { this.code = code; }

        private void check(X509Certificate[] chain) throws CertificateException {
            try {
                if (chain == null || chain.length == 0) throw new CertificateException("No certificate");
                StringBuilder s = new StringBuilder();
                for (byte b : MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded())) s.append(String.format("%02X", b));
                if (!MessageDigest.isEqual(s.toString().getBytes(StandardCharsets.US_ASCII), code.getBytes(StandardCharsets.US_ASCII))) throw new CertificateException("Another certificate");
            } catch (GeneralSecurityException e) { throw e instanceof CertificateException ? (CertificateException) e : new CertificateException(e); }
        }

        @Override public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException { check(chain); }
        @Override public void checkServerTrusted(X509Certificate[] chain, String type, Socket socket) throws CertificateException { check(chain); }
        @Override public void checkServerTrusted(X509Certificate[] chain, String type, SSLEngine engine) throws CertificateException { check(chain); }
        @Override public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException { throw new CertificateException(); }
        @Override public void checkClientTrusted(X509Certificate[] chain, String type, Socket socket) throws CertificateException { throw new CertificateException(); }
        @Override public void checkClientTrusted(X509Certificate[] chain, String type, SSLEngine engine) throws CertificateException { throw new CertificateException(); }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }
}
