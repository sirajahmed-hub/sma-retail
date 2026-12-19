package com.sma.retail.core;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;

/** The tags read so far, each once and in the order they came. The reader adds to it from its own thread. */
public final class TagBag {
    private final LinkedHashSet<String> tags = new LinkedHashSet<>();

    /** True when this tag was not read before. Anything that is not an EPC is left out. */
    public synchronized boolean add(String raw) {
        String epc = Epc.clean(raw);
        return epc != null && tags.add(epc);
    }

    public synchronized int size() { return tags.size(); }
    public synchronized List<String> all() { return new ArrayList<>(tags); }
    public synchronized void remove(Collection<String> epcs) { tags.removeAll(epcs); }
    public synchronized void clear() { tags.clear(); }

    /** The tags that are not in the collection given, at most this many. */
    public synchronized List<String> without(Collection<String> known, int most) {
        List<String> left = new ArrayList<>();
        for (String t : tags) if (left.size() < most && !known.contains(t)) left.add(t);
        return left;
    }
}
