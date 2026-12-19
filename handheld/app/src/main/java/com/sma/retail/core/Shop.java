package com.sma.retail.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/** What the handheld asks of the server, and the answers in a form the screens can show. Each call waits for the answer. */
public final class Shop {
    /** Tags go to the server in groups of at most this many. */
    public static final int GROUP = 500;

    public static final class Store {
        public final String id, name;
        Store(JsonObject o) { id = J.text(o, "id"); name = J.text(o, "name"); }
    }

    /** One item. Quantities are in thousandths, as on the server. */
    public static final class Item {
        public final String id, name, sku, barcode, unit, kind;
        public final boolean expiry, rfid, serialized, weighed;
        public final long left;
        Item(JsonObject o, long left) {
            id = J.text(o, "id"); name = named(o); sku = J.text(o, "sku"); barcode = J.text(o, "barcode"); unit = J.text(o, "unit", "pc"); kind = J.text(o, "kind");
            expiry = J.yes(o, "trackExpiry"); rfid = J.yes(o, "trackRfid"); serialized = J.yes(o, "serialized"); weighed = J.yes(o, "soldByWeight");
            this.left = left;
        }
        /** Why no tags can be read for this item, or an empty text. */
        public String noTags() {
            return !kind.equals("standard") ? "This is not an item with pieces in stock, so it has no tags." : weighed ? "This item is sold by weight, so it has no single pieces to put a tag on." : "";
        }
    }

    public static final class Place {
        public final String name;
        public final long added, sold, left;
        Place(JsonObject o) { name = J.text(o, "name"); added = J.number(o, "added"); sold = J.number(o, "sold"); left = J.number(o, "left"); }
    }

    /** The answer to a scanned or typed code: one item, or several that look like it. */
    public static final class Found {
        public Item item;
        public final List<Place> places = new ArrayList<>();
        public final List<Item> like = new ArrayList<>();
    }

    /** What is known about one tag. */
    public static final class Tag {
        public final String epc, variantId, name, sku, status, expires, receipt;
        public final boolean known;
        public final int flag;
        private final Boolean right;
        Tag(JsonObject o) {
            epc = J.text(o, "epc"); variantId = J.text(o, "variantId"); name = named(o); sku = J.text(o, "sku"); status = J.text(o, "status"); expires = J.text(o, "expires"); receipt = J.text(o, "receipt");
            known = J.yes(o, "known"); flag = J.has(o, "flag") ? (int) J.number(o, "flag") : -1; right = J.has(o, "right") ? J.yes(o, "right") : null;
        }
        /** In use for a piece, so it cannot be given to another one. A retired tag can. */
        public boolean taken() { return known && !status.equals("retired"); }
        /** What would happen to this tag when it is entered for an item. */
        public State forItem(String item) {
            if (taken()) return !variantId.equals(item) ? State.OTHER : status.equals("sold") ? State.SOLD : State.HERE;
            return Boolean.FALSE.equals(right) ? State.OTHER : State.NEW;
        }
        public String flagText() {
            return flag == 1 ? "On the shelf" : flag == 0 ? "Picked by a customer" : flag == 2 ? "Sold" : status.equals("in-transit") ? "On the way to another store" : status.equals("missing") ? "Was missing" : status.equals("retired") ? "Not in use" : "";
        }
    }

    public enum State { NEW, HERE, SOLD, OTHER }

    /** What became of one tag that was entered. */
    public static final class Entered {
        public final String epc, reason;
        public final boolean ok;
        Entered(JsonObject o) { epc = J.text(o, "epc"); ok = J.yes(o, "ok"); reason = J.text(o, "reason"); }
    }

    public static final class Count {
        public final String id, name, storeId, status;
        public final long items, counted;
        Count(JsonObject o) { id = J.text(o, "id"); name = J.text(o, "name"); storeId = J.text(o, "storeId"); status = J.text(o, "status"); items = J.number(o, "items"); counted = J.number(o, "counted"); }
    }

    public static final class CountLine {
        public final String name, sku, unit;
        public final long expected, counted;
        public final boolean done;
        CountLine(JsonObject o) { name = named(o); sku = J.text(o, "sku"); unit = J.text(o, "unit", "pc"); expected = J.number(o, "expected"); done = J.has(o, "counted"); counted = J.number(o, "counted"); }
    }

    public static final class Sent { public long added, unknown, sold, elsewhere; }

    public static final class Piece {
        public final String epc, serial, expires;
        public final int flag;
        Piece(JsonObject o) { epc = J.text(o, "epc"); serial = J.text(o, "serial"); expires = J.text(o, "expires"); flag = J.has(o, "flag") ? (int) J.number(o, "flag") : -1; }
    }
    public static final class Pieces {
        public long total;
        public final List<Piece> rows = new ArrayList<>();
    }

    /** Who is signed in. */
    public static final class Me {
        public final String name, business, next;
        public final List<String> perms;
        public final List<Store> stores = new ArrayList<>();
        Me(JsonObject state, JsonObject user) {
            business = J.text(state, "business"); name = J.text(user, "fullName"); next = J.text(user, "next"); perms = J.texts(user.get("perms"));
            for (JsonObject s : J.rows(user.get("stores"))) stores.add(new Store(s));
        }
        public boolean can(String perm) { return perms.contains(perm); }
    }

    private final Api api;
    public Shop(Api api) { this.api = api; }
    public Link link() { return api.link(); }

    private static String named(JsonObject o) { String label = J.text(o, "label"); return label.isEmpty() ? J.text(o, "name") : J.text(o, "name") + ", " + label; }
    private static JsonObject body(String... pairs) { JsonObject b = new JsonObject(); for (int i = 0; i + 1 < pairs.length; i += 2) if (pairs[i + 1] != null) b.addProperty(pairs[i], pairs[i + 1]); return b; }

    /** The name of the shop at this address. Says no when something else answers there. */
    public String hello() throws Api.Refused, Api.Offline {
        com.google.gson.JsonElement e = api.get("/state");
        if (!e.isJsonObject() || !e.getAsJsonObject().has("setupNeeded")) throw new Api.Refused(0, "not.ours", "This does not look like SMA Retail. Check the address.");
        return J.text(e.getAsJsonObject(), "business");
    }

    /** True when the code of the authenticator app is still needed. */
    public boolean signIn(String user, String password, String code) throws Api.Refused, Api.Offline {
        return J.yes(api.post("/auth/signin", body("userName", user, "password", password, "code", code == null || code.trim().isEmpty() ? null : code.trim())).getAsJsonObject(), "needCode");
    }
    public void signOut() throws Api.Refused, Api.Offline { api.post("/auth/signout", null); }

    /** Null when nobody is signed in. */
    public Me me() throws Api.Refused, Api.Offline {
        JsonObject s = api.get("/state").getAsJsonObject(), u = J.object(s, "user");
        return u == null ? null : new Me(s, u);
    }

    /** Finds an item by its SKU, barcode, one of its EPCs, or a part of its name. */
    public Found find(String code, String storeId) throws Api.Refused, Api.Offline { return found(api.get("/inventory/check" + Api.query("code", code, "storeId", storeId)).getAsJsonObject()); }
    public Found item(String id, String storeId) throws Api.Refused, Api.Offline { return found(api.get("/inventory/check" + Api.query("id", id, "storeId", storeId)).getAsJsonObject()); }

    private static Found found(JsonObject o) {
        Found f = new Found();
        long left = 0;
        for (JsonObject s : J.rows(o.get("stores"))) { Place p = new Place(s); f.places.add(p); left += p.left; }
        JsonObject item = J.object(o, "item");
        if (item != null) f.item = new Item(item, left);
        for (JsonObject l : J.rows(o.get("like"))) f.like.add(new Item(l, J.number(l, "onHand")));
        return f;
    }

    /** What these tags are. Nothing is changed. */
    public List<Tag> look(List<String> epcs, String itemId) throws Api.Refused, Api.Offline {
        List<Tag> all = new ArrayList<>();
        for (int i = 0; i < epcs.size(); i += GROUP) {
            JsonObject b = body("variantId", itemId);
            b.add("epcs", J.array(epcs.subList(i, Math.min(epcs.size(), i + GROUP))));
            for (JsonObject o : J.rows(api.post("/rfid/look", b))) all.add(new Tag(o));
        }
        return all;
    }

    /** Enters one group of at most GROUP tags. A tag that is sent twice is refused the second time, so nothing is ever counted twice. */
    public List<Entered> enter(Item item, String storeId, List<String> epcs, boolean newStock, String expires, String batch) throws Api.Refused, Api.Offline {
        if (epcs.size() > GROUP) throw new IllegalArgumentException("Too many tags at once");
        JsonObject b = body("variantId", item.id, "storeId", storeId, "expires", expires == null || expires.isEmpty() ? null : expires, "batchNo", batch == null || batch.trim().isEmpty() ? null : batch.trim());
        b.addProperty("addStock", newStock);
        b.add("epcs", J.array(epcs));
        List<Entered> all = new ArrayList<>();
        for (JsonObject o : J.rows(api.post("/rfid/link", b))) all.add(new Entered(o));
        return all;
    }

    /** The counts of this store that are not finished. */
    public List<Count> counts(String storeId) throws Api.Refused, Api.Offline {
        List<Count> open = new ArrayList<>();
        for (JsonObject o : J.rows(api.get("/stock/counts" + Api.query("storeId", storeId)))) { Count c = new Count(o); if (c.status.equals("open")) open.add(c); }
        return open;
    }
    public String startCount(String storeId, String name) throws Api.Refused, Api.Offline { return J.text(api.post("/stock/counts", body("storeId", storeId, "name", name)).getAsJsonObject(), "id"); }
    public List<CountLine> countLines(String id) throws Api.Refused, Api.Offline {
        List<CountLine> lines = new ArrayList<>();
        for (JsonObject o : J.rows(api.get("/stock/counts/" + id).getAsJsonObject().get("lines"))) lines.add(new CountLine(o));
        return lines;
    }
    /** Sending the same tags again changes nothing, so a group that got lost on the way can simply be sent once more. */
    public Sent sendCount(String id, Collection<String> epcs) throws Api.Refused, Api.Offline {
        JsonObject b = new JsonObject();
        b.add("epcs", J.array(epcs));
        JsonObject o = api.post("/stock/counts/" + id + "/tags", b).getAsJsonObject();
        Sent s = new Sent();
        s.added = J.number(o, "added"); s.unknown = J.number(o, "unknown"); s.sold = J.number(o, "sold"); s.elsewhere = J.number(o, "elsewhere");
        return s;
    }

    /** Pieces of an item in this store. "waiting" ones have an EPC from the system that is not on a tag yet, so no reader can find them. */
    public Pieces pieces(String itemId, String storeId, boolean waiting) throws Api.Refused, Api.Offline {
        JsonObject o = api.get("/rfid/tags" + Api.query("variantId", itemId, "storeId", storeId, "status", "in-stock", "made", String.valueOf(waiting), "size", "200")).getAsJsonObject();
        Pieces p = new Pieces();
        p.total = J.number(o, "total");
        for (JsonObject r : J.rows(o.get("rows"))) p.rows.add(new Piece(r));
        return p;
    }
    public void written(String epc) throws Api.Refused, Api.Offline { api.post("/rfid/written", body("epc", epc)); }

    /** 12000 is "12" and 1500 is "1.5". */
    public static String qty(long thousandths) { return new BigDecimal(thousandths).movePointLeft(3).stripTrailingZeros().toPlainString(); }
}
