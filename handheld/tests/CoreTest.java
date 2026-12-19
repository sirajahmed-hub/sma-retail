import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sma.retail.core.*;

import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

/**
 * Checks the part of the app that needs no Android. Run it with "node tests/run.mjs".
 * With an address and the file of a demo shop's sign-ins it also goes through the app's whole work against that server. Never do that on a real shop.
 */
public class CoreTest {
    static int done;

    static void same(Object want, Object got) {
        done++;
        if (!Objects.equals(want, got)) throw new AssertionError("Expected " + want + " but got " + got);
    }
    interface Try { void run() throws Exception; }
    static <T extends Exception> T fails(Class<T> kind, Try work) {
        done++;
        try { work.run(); } catch (Exception e) { if (kind.isInstance(e)) return kind.cast(e); throw new AssertionError("Failed in another way: " + e, e); }
        throw new AssertionError("It should have been refused");
    }

    public static void main(String[] a) throws Exception {
        plain();
        if (a.length >= 4) server(a[0], Path.of(a[1]), a[2], a[3]);
        System.out.println(done + " checks passed" + (a.length >= 4 ? ", with the server" : ""));
    }

    static void plain() {
        same("E28011700000020A1B2C3D4E", Epc.clean(" e280 1170-0000:020a 1b2c3d4e "));
        same(null, Epc.clean("E28011700000020A1B2C3D4"));
        same(null, Epc.clean("8964001025535"));
        same(null, Epc.clean("G28011700000020A1B2C3D4E"));
        same(null, Epc.clean(null));

        TagBag bag = new TagBag();
        same(true, bag.add("E28011700000020A1B2C3D4E")); same(false, bag.add("e28011700000020a1b2c3d4e")); same(false, bag.add("rubbish")); same(true, bag.add("E28011700000020A1B2C3D4F"));
        same(List.of("E28011700000020A1B2C3D4F"), bag.without(Set.of("E28011700000020A1B2C3D4E"), 10));
        same(1, bag.without(Set.of(), 1).size());
        bag.remove(List.of("E28011700000020A1B2C3D4E")); same(1, bag.size());

        String code = "AB".repeat(32);
        List<Link> two = Link.parse("sma-retail|" + code.toLowerCase() + "|https://192.168.1.5:5443|https://10.0.0.2:5443/");
        same(2, two.size()); same("https://192.168.1.5:5443", two.get(0).url); same("https://10.0.0.2:5443", two.get(1).url); same(code, two.get(1).code);
        same("https://192.168.1.5:5443", Link.parse(" 192.168.1.5:5443 ").get(0).url);
        same("http://127.0.0.1:5280", Link.parse("127.0.0.1:5280").get(0).url);
        same("http://localhost:5280", Link.parse("http://LocalHost:5280/stock").get(0).url);
        same("https://shop.example.com", Link.parse("shop.example.com").get(0).url);
        // Nothing goes over the air without encryption, and an address cannot dress up as another one.
        for (String bad : new String[]{"http://192.168.1.5:5280", "http://127.0.0.1.example.com", "http://127.0.0.1@example.com", "ftp://127.0.0.1", "", "two words", "sma-retail|1234|https://192.168.1.5:5443", "sma-retail|" + code, "sma-retail|" + code + "|http://192.168.1.5"})
            fails(IllegalArgumentException.class, () -> Link.parse(bad));

        same("?code=a%26b+c&id=1", Api.query("code", "a&b c", "none", null, "empty", "", "id", "1"));
        same("12", Shop.qty(12_000)); same("1.5", Shop.qty(1_500)); same("0", Shop.qty(0)); same("-3", Shop.qty(-3_000)); same("100", Shop.qty(100_000));
        JsonObject o = JsonParser.parseString("{\"a\":null,\"n\":5,\"t\":\"x\"}").getAsJsonObject();
        same("", J.text(o, "a")); same(false, J.has(o, "a")); same(5L, J.number(o, "n")); same("x", J.text(o, "t")); same(0, J.rows(o.get("a")).size());
    }

    static final Random random = new Random();
    static String epc() { StringBuilder s = new StringBuilder("E280"); while (s.length() < 24) s.append("0123456789ABCDEF".charAt(random.nextInt(16))); return s.toString(); }
    static List<String> epcs(int n) { List<String> l = new ArrayList<>(); while (l.size() < n) l.add(epc()); return l; }

    /** url: the https address for handhelds. cable: the plain address on this computer. */
    static void server(String url, Path logins, String cable, String user) throws Exception {
        String password = null;
        for (String line : Files.readAllLines(logins)) { Matcher m = Pattern.compile("(?<![\\w])" + Pattern.quote(user) + "\\b[\\s:|,/]+(?:password[\\s:]+)?(\\S+)", Pattern.CASE_INSENSITIVE).matcher(line); if (password == null && m.find()) password = m.group(1); }
        if (password == null) throw new AssertionError("No password for " + user + " in that file");

        // Over the cable, with the plain address of this computer.
        Shop wire = new Shop(new Api(Link.parse(cable).get(0)));
        same(true, wire.hello().length() > 0);
        same(null, wire.me());
        final String pw = password;
        Api.Refused no = fails(Api.Refused.class, () -> wire.signIn(user, "not-the-password-1", null));
        same(401, no.status); same(false, no.signedOut()); same(false, no.code.equals("error") || no.getMessage().contains("does not look like"));
        same(true, fails(Api.Refused.class, () -> wire.counts(null)).signedOut());
        same(false, wire.signIn(user, pw, null));
        Shop.Me me = wire.me();
        same(true, me.can("rfid") && me.can("stock") && me.next.isEmpty());

        // Over Wi-Fi: what the QR code says, and only that server.
        Api plain = new Api(Link.parse(cable).get(0));
        plain.post("/auth/signin", with(new JsonObject(), user, pw));
        JsonObject pair = plain.get("/rfid/handheld").getAsJsonObject();
        same(true, J.yes(pair, "on"));
        same(true, J.texts(pair.get("urls")).contains(url));
        String qr = "sma-retail|" + J.text(pair, "code") + "|" + String.join("|", J.texts(pair.get("urls")));
        Shop shop = new Shop(new Api(Link.parse(qr).get(0)));
        same(wire.hello(), shop.hello());
        String wrong = J.text(pair, "code").startsWith("0") ? "1" : "0";
        Api.Offline stranger = fails(Api.Offline.class, () -> new Shop(new Api(Link.of(url, wrong + J.text(pair, "code").substring(1)))).hello());
        same(true, stranger.getMessage().startsWith("This is not the server"));
        same(true, fails(Api.Offline.class, () -> new Shop(new Api(Link.of(url, ""))).hello()).getMessage().contains("not trusted"));
        same("There is no connection to the server.", fails(Api.Offline.class, () -> new Shop(new Api(Link.parse("127.0.0.1:9").get(0))).hello()).getMessage());
        same(false, shop.signIn(user, pw, null));
        me = shop.me();
        String store = me.stores.stream().filter(s -> s.name.startsWith("Lahore")).findFirst().orElseThrow().id;

        // An item with no expiry date, found by its name, its SKU and its barcode.
        Shop.Found some = shop.find("soap", store);
        Shop.Item item = some.item != null ? some.item : shop.item(some.like.get(0).id, store).item;
        same(item.id, shop.find(item.sku.toLowerCase(), store).item.id);
        same(item.id, shop.find(item.barcode, store).item.id);
        same("", item.noTags());
        same(null, shop.find("no such thing at all", store).item);
        long had = item.left;

        // The company's tags come in: 620 of them, so in two groups.
        List<String> tags = epcs(620);
        for (Shop.Tag t : shop.look(tags, item.id)) if (t.forItem(item.id) != Shop.State.NEW) throw new AssertionError(t.epc);
        same(620, shop.look(tags, item.id).size());
        int ok = 0;
        for (int i = 0; i < tags.size(); i += Shop.GROUP) for (Shop.Entered e : shop.enter(item, store, tags.subList(i, Math.min(tags.size(), i + Shop.GROUP)), true, null, "B1")) if (e.ok) ok++;
        same(620, ok);
        same(had + 620_000, shop.item(item.id, store).item.left);
        // The same group again, as after a lost answer: refused, and nothing is counted twice.
        same(0L, shop.enter(item, store, tags.subList(0, 100), true, null, null).stream().filter(e -> e.ok).count());
        same(had + 620_000, shop.item(item.id, store).item.left);
        fails(IllegalArgumentException.class, () -> shop.enter(item, store, tags, true, null, null));

        // What the Check screen shows.
        Shop.Tag seen = shop.look(List.of(tags.get(0)), null).get(0);
        same(item.name, seen.name); same(item.sku, seen.sku); same("On the shelf", seen.flagText()); same(Shop.State.HERE, seen.forItem(item.id)); same(Shop.State.OTHER, seen.forItem("another"));
        Shop.Tag stranger2 = shop.look(List.of(epc()), null).get(0);
        same(false, stranger2.known); same("", stranger2.name);
        same(item.id, shop.find(tags.get(5), store).item.id);

        // Counting: what is read twice, or sent twice, counts once.
        String count = shop.startCount(store, "Handheld test");
        same(true, shop.counts(store).stream().anyMatch(c -> c.id.equals(count)));
        List<String> part = new ArrayList<>(tags.subList(0, 50)); part.add(epc());
        Shop.Sent sent = shop.sendCount(count, part);
        same(50L, sent.added); same(1L, sent.unknown);
        same(0L, shop.sendCount(count, tags.subList(0, 50)).added);
        Shop.CountLine line = shop.countLines(count).stream().filter(l -> l.done).findFirst().orElseThrow();
        same(50_000L, line.counted); same(item.sku, line.sku);

        // Pieces to find, and EPCs of the system that wait for a tag.
        same(true, shop.pieces(item.id, store, false).rows.stream().anyMatch(p -> tags.contains(p.epc)));
        Shop.Item waiting = null;
        for (Shop.Item i : shop.find("a", store).like) if (shop.pieces(i.id, store, true).total > 1) { waiting = i; break; }
        if (waiting == null) throw new AssertionError("No EPC in the demo is waiting for a tag");
        Shop.Pieces before = shop.pieces(waiting.id, store, true);
        String given = before.rows.get(0).epc;
        shop.written(given);
        same(before.total - 1, shop.pieces(waiting.id, store, true).total);
        same("epc.written", fails(Api.Refused.class, () -> shop.written(given)).code);

        shop.signOut();
        same(null, shop.me());
        same(true, fails(Api.Refused.class, () -> shop.written(given)).signedOut());
    }

    static JsonObject with(JsonObject b, String user, String password) { b.addProperty("userName", user); b.addProperty("password", password); return b; }
}
