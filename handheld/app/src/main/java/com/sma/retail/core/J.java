package com.sma.retail.core;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.List;

/** Reading values out of an answer without falling over one that is missing. */
public final class J {
    private J() { }

    private static JsonElement at(JsonObject o, String name) { JsonElement e = o == null ? null : o.get(name); return e == null || e.isJsonNull() ? null : e; }
    public static String text(JsonObject o, String name, String otherwise) { JsonElement e = at(o, name); return e == null ? otherwise : e.getAsString(); }
    public static String text(JsonObject o, String name) { return text(o, name, ""); }
    public static long number(JsonObject o, String name) { JsonElement e = at(o, name); return e == null ? 0 : e.getAsLong(); }
    public static boolean yes(JsonObject o, String name) { JsonElement e = at(o, name); return e != null && e.getAsBoolean(); }
    public static boolean has(JsonObject o, String name) { return at(o, name) != null; }
    public static JsonObject object(JsonObject o, String name) { JsonElement e = at(o, name); return e == null ? null : e.getAsJsonObject(); }
    public static List<JsonObject> rows(JsonElement list) {
        List<JsonObject> rows = new ArrayList<>();
        if (list != null && list.isJsonArray()) for (JsonElement e : list.getAsJsonArray()) rows.add(e.getAsJsonObject());
        return rows;
    }
    public static List<String> texts(JsonElement list) {
        List<String> all = new ArrayList<>();
        if (list != null && list.isJsonArray()) for (JsonElement e : list.getAsJsonArray()) all.add(e.getAsString());
        return all;
    }
    public static JsonArray array(Iterable<String> texts) { JsonArray a = new JsonArray(); for (String t : texts) a.add(t); return a; }
}
