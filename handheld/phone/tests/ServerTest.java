import com.sma.retail.phone.core.Server;

import java.util.*;

/** Checks the part of the app that needs no Android. Run it with "node phone/tests/run.mjs", and an address and a code to knock at a real server too. */
public class ServerTest {
    static int done;

    static void same(Object want, Object got) { done++; if (!Objects.equals(want, got)) throw new AssertionError("Expected " + want + " but got " + got); }
    static void refused(String typed) { done++; try { Server.address(typed); } catch (IllegalArgumentException e) { return; } throw new AssertionError("It should have been refused: " + typed); }
    static String knock(String at, String code) { done++; try { Server.knock(at, code); return "open"; } catch (Server.No e) { return e.getMessage(); } }

    public static void main(String[] a) {
        String base = "https://192.168.1.10:5443";
        same(base, Server.address(" 192.168.1.10:5443 "));
        same(base, Server.address(base + "/till?x=1"));
        same("https://shop.example.com", Server.address("HTTPS://Shop.Example.com:443/"));
        for (String bad : new String[]{"", "  ", "http://192.168.1.10:5280", "ftp://192.168.1.10", "https://", "https://me:secret@192.168.1.10", "not an address", "javascript:alert(1)"}) refused(bad);
        same(List.of(base, "https://192.168.0.5:5443"), Server.addresses("https://192.168.1.10:5443,https://192.168.0.5:5443"));
        same(List.of(), Server.addresses(""));

        // A till shows only the till, the office only the office, and neither a page of anybody else.
        for (String in : new String[]{"/till", "/till/", "/till/?x=1"}) { same(true, Server.inside(base, base + in, true)); same(false, Server.inside(base, base + in, false)); }
        for (String in : new String[]{"", "/", "/tills", "/admin/tills", "/products?q=till"}) { same(false, Server.inside(base, base + in, true)); same(true, Server.inside(base, base + in, false)); }
        for (String out : new String[]{"https://192.168.1.10/till", "https://192.168.1.10:5443.evil.example/till", "https://192.168.1.11:5443/till", "http://192.168.1.10:5443/till", "https://192.168.1.10:5443@evil.example/till", "about:blank", "file:///till", ""}) for (boolean till : new boolean[]{true, false}) same(false, Server.inside(base, out, till));
        same(true, Server.here(base, base + "/"));
        same(false, Server.here(base, "https://example.com/"));

        same("BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD", Server.codeOf("abc".getBytes()));
        same(false, Server.known(null, "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD"));

        if (a.length >= 2) {
            same("open", knock(a[0], a[1]));
            String wrong = (a[1].startsWith("0") ? "1" : "0") + a[1].substring(1);
            for (String code : new String[]{wrong, ""}) same(true, knock(a[0], code).contains("not the one this app was made for"));
            same(true, knock("https://127.0.0.1:1", a[1]).startsWith("Nothing answers"));
        }
        System.out.println(done + " checks passed" + (a.length >= 2 ? ", with the server" : ""));
    }
}
