package juniper.helper;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The practice world's rules, with no Bukkit in them (tested by CoreTest).
 *
 * The practice world is a small flat world inside Kai's own server. It is
 * loaded only while Juniper's program runs `juniper practice`, then unloaded.
 * Only the bot's own connection can ask for anything, and only for:
 *  - start / end (his things and his spot are saved first and put back after)
 *  - a fresh practice patch ("arena") far out in the practice world
 *  - a short list of everyday items, a short list of blocks inside his patch,
 *    and a few farm animals or pets inside his patch
 *  - his XP level, 0 to 30, for enchanting and anvil drills (put back after)
 * Nothing here touches the main world, other players or the server's settings.
 */
public final class PracticeRules {
    public static final String CHANNEL = "juniper:practice";
    public static final String WORLD = "juniper_practice";
    /** Flat world: bedrock -64, dirt -63 and -62, grass -61, so you stand at -60. */
    public static final int GROUND = -61;
    public static final int ARENA_RADIUS = 20;
    public static final int ARENA_HEIGHT = 20;
    public static final int FIRST_ARENA_X = 5000;
    public static final int ARENA_SPACING = 64;
    public static final int MAX_ARENAS = 300;
    public static final int MAX_FILL = 4096;
    public static final int MAX_GIVE = 256;
    public static final int MAX_SPAWN = 4;
    /** XP levels a drill may set (enchanting and the anvil cost levels). */
    public static final int MAX_LEVEL = 30;

    public static final Set<String> ITEMS = Set.of(
        "oak_log", "oak_planks", "stick", "crafting_table", "furnace", "raw_iron", "coal", "charcoal",
        "wooden_pickaxe", "stone_pickaxe", "wooden_axe", "wooden_shovel", "wooden_hoe", "stone_hoe",
        "wheat_seeds", "carrot", "potato", "bone_meal", "wheat", "bone", "oak_fence", "oak_fence_gate", "lead",
        "fishing_rod", "dirt", "cobblestone", "torch", "water_bucket", "bucket", "bread", "cod", "white_bed", "chest", "oak_sapling",
        // enchanting, anvils, brewing and portals (Release E)
        "enchanting_table", "lapis_lazuli", "anvil", "brewing_stand", "glass_bottle", "nether_wart", "blaze_powder",
        "golden_carrot", "obsidian", "flint_and_steel", "golden_boots");

    public static final Set<String> BLOCKS = Set.of(
        "air", "stone", "cobblestone", "coal_ore", "iron_ore", "dirt", "grass_block", "sand", "water",
        "oak_log", "oak_leaves", "oak_planks", "glass", "short_grass", "farmland");

    public static final Set<String> ANIMALS = Set.of("cow", "sheep", "pig", "chicken", "wolf", "cat", "rabbit");

    private PracticeRules() {}

    public static int arenaX(int n) { return FIRST_ARENA_X + n * ARENA_SPACING; }

    /** Which arena a block x belongs to, or -1 if none. */
    public static int arenaOf(int x, int z) {
        if (Math.abs(z) > ARENA_RADIUS) return -1;
        int rel = x - FIRST_ARENA_X + ARENA_SPACING / 2;
        if (rel < 0) return -1;
        int n = rel / ARENA_SPACING;
        if (n >= MAX_ARENAS || Math.abs(x - arenaX(n)) > ARENA_RADIUS) return -1;
        return n;
    }

    public static boolean inArena(int arena, int x, int y, int z) {
        return arena >= 0 && Math.abs(x - arenaX(arena)) <= ARENA_RADIUS && Math.abs(z) <= ARENA_RADIUS
            && y >= GROUND - 2 && y <= GROUND + ARENA_HEIGHT;
    }

    static String name(Object o) { return o == null ? "" : o.toString().toLowerCase(Locale.ROOT).replace("minecraft:", "").trim(); }

    /** null if the fill is allowed in the current arena, else why not. */
    public static String checkFill(int arena, int x1, int y1, int z1, int x2, int y2, int z2, String block) {
        if (arena < 0) return "no practice patch yet";
        if (!BLOCKS.contains(name(block))) return "that block is not on the practice list";
        if (!inArena(arena, x1, y1, z1) || !inArena(arena, x2, y2, z2)) return "outside the practice patch";
        long v = (long) (Math.abs(x2 - x1) + 1) * (Math.abs(y2 - y1) + 1) * (Math.abs(z2 - z1) + 1);
        if (v > MAX_FILL) return "too many blocks at once";
        return null;
    }

    public static String checkGive(String item, int count) {
        if (!ITEMS.contains(name(item))) return "that item is not on the practice list";
        if (count < 1 || count > MAX_GIVE) return "count must be 1 to " + MAX_GIVE;
        return null;
    }

    public static String checkLevel(int level) {
        if (level < 0 || level > MAX_LEVEL) return "level must be 0 to " + MAX_LEVEL;
        return null;
    }

    public static String checkSpawn(int arena, String kind, int x, int y, int z, int count) {
        if (arena < 0) return "no practice patch yet";
        if (!ANIMALS.contains(name(kind))) return "that animal is not on the practice list";
        if (count < 1 || count > MAX_SPAWN) return "count must be 1 to " + MAX_SPAWN;
        if (!inArena(arena, x, y, z)) return "outside the practice patch";
        return null;
    }

    // ------------------------------------------------------------ tiny JSON
    /** Reads a flat JSON object of strings, numbers, booleans and null. Anything else is refused. */
    public static Map<String, Object> parse(String s) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (s == null || s.length() > 4000) throw new IllegalArgumentException("too long");
        int[] i = {0};
        skip(s, i);
        expect(s, i, '{');
        skip(s, i);
        if (peek(s, i) == '}') { i[0]++; return out; }
        while (true) {
            skip(s, i);
            String k = str(s, i);
            skip(s, i);
            expect(s, i, ':');
            skip(s, i);
            out.put(k, value(s, i));
            skip(s, i);
            char c = next(s, i);
            if (c == '}') break;
            if (c != ',') throw new IllegalArgumentException("bad json");
            if (out.size() > 40) throw new IllegalArgumentException("too many fields");
        }
        skip(s, i);
        if (i[0] != s.length()) throw new IllegalArgumentException("bad json");
        return out;
    }

    private static char peek(String s, int[] i) { if (i[0] >= s.length()) throw new IllegalArgumentException("bad json"); return s.charAt(i[0]); }
    private static char next(String s, int[] i) { char c = peek(s, i); i[0]++; return c; }
    private static void expect(String s, int[] i, char c) { if (next(s, i) != c) throw new IllegalArgumentException("bad json"); }
    private static void skip(String s, int[] i) { while (i[0] < s.length() && Character.isWhitespace(s.charAt(i[0]))) i[0]++; }

    private static String str(String s, int[] i) {
        expect(s, i, '"');
        StringBuilder b = new StringBuilder();
        while (true) {
            char c = next(s, i);
            if (c == '"') return b.toString();
            if (c == '\\') {
                char e = next(s, i);
                switch (e) {
                    case 'n' -> b.append('\n');
                    case 't' -> b.append('\t');
                    case 'u' -> {
                        if (i[0] + 4 > s.length()) throw new IllegalArgumentException("bad json");
                        b.append((char) Integer.parseInt(s.substring(i[0], i[0] + 4), 16));
                        i[0] += 4;
                    }
                    default -> b.append(e);
                }
            } else b.append(c);
            if (b.length() > 200) throw new IllegalArgumentException("string too long");
        }
    }

    private static Object value(String s, int[] i) {
        char c = peek(s, i);
        if (c == '"') return str(s, i);
        if (s.startsWith("true", i[0])) { i[0] += 4; return Boolean.TRUE; }
        if (s.startsWith("false", i[0])) { i[0] += 5; return Boolean.FALSE; }
        if (s.startsWith("null", i[0])) { i[0] += 4; return null; }
        int start = i[0];
        while (i[0] < s.length() && "+-0123456789.eE".indexOf(s.charAt(i[0])) >= 0) i[0]++;
        if (start == i[0]) throw new IllegalArgumentException("bad json");
        return Double.parseDouble(s.substring(start, i[0]));
    }

    public static int num(Map<String, Object> m, String k, int dflt) {
        Object v = m.get(k);
        if (v instanceof Double d && !d.isNaN() && !d.isInfinite() && Math.abs(d) < 1e7) return (int) Math.floor(d);
        return dflt;
    }

    public static String text(Map<String, Object> m, String k) {
        Object v = m.get(k);
        return v instanceof String t ? t : "";
    }

    /** The answer sent back to Juniper on juniper:events. */
    public static String reply(int id, String op, String error, String extra) {
        StringBuilder b = new StringBuilder("{\"type\":\"practice\",\"id\":").append(id)
            .append(",\"op\":").append(Core.q(op)).append(",\"ok\":").append(error == null);
        if (error != null) b.append(",\"error\":").append(Core.q(error));
        if (extra != null && !extra.isEmpty()) b.append(',').append(extra);
        return b.append('}').toString();
    }
}
