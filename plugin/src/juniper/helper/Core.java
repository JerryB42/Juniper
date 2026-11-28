package juniper.helper;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Everything the helper decides, with no Bukkit in it (so it can be tested
 * anywhere). The plugin class only feeds events in and acts on the answers.
 *
 * What it protects from Juniper (the bot named in config.txt):
 *  - every block another player placed after the plugin was installed
 *  - Kai's protected areas (/junie protect): no breaking, no placing, no
 *    opening containers there
 * Other players are never limited.
 */
public final class Core {
    public static final String CHANNEL = "juniper:events";
    static final int MAX_PLACED = 300_000;
    static final int SAVE_EVERY = 200;

    public record Area(String name, String world, int x, int z, int radius) {
        boolean contains(String w, int bx, int bz) {
            if (!world.equals(w)) return false;
            long dx = bx - x, dz = bz - z;
            return dx * dx + dz * dz <= (long) radius * radius;
        }
    }

    private final Path dir;
    private String botName = "Junie_Lantern";
    private final Map<String, Area> areas = new LinkedHashMap<>();
    private final Set<String> placed = new HashSet<>();
    private int unsaved = 0;

    public Core(Path dir) { this.dir = dir; }

    public String botName() { return botName; }
    public boolean isBot(String player) { return player != null && player.equalsIgnoreCase(botName); }
    public int placedCount() { return placed.size(); }
    public List<Area> areas() { return new ArrayList<>(areas.values()); }

    static String key(String world, int x, int y, int z) { return world + ' ' + x + ' ' + y + ' ' + z; }

    Area areaAt(String world, int x, int z) {
        for (Area a : areas.values()) if (a.contains(world, x, z)) return a;
        return null;
    }

    // ------------------------------------------------------------ decisions
    // Each returns null to allow, or a short reason to cancel.

    public String onBreak(String player, String world, int x, int y, int z) {
        String k = key(world, x, y, z);
        if (!isBot(player)) {
            if (placed.remove(k)) changed();
            return null;
        }
        if (placed.contains(k)) return "kai_build";
        if (areaAt(world, x, z) != null) return "kai_area";
        return null;
    }

    public String onPlace(String player, String world, int x, int y, int z) {
        if (isBot(player)) return areaAt(world, x, z) != null ? "kai_area" : null;
        if (placed.size() < MAX_PLACED && placed.add(key(world, x, y, z))) changed();
        return null;
    }

    public String onOpenContainer(String player, String world, int x, int y, int z) {
        if (!isBot(player)) return null;
        if (areaAt(world, x, z) != null || placed.contains(key(world, x, y, z))) return "kai_container";
        return null;
    }

    public static boolean isContainer(String material) {
        String m = material.toUpperCase(Locale.ROOT);
        return m.endsWith("CHEST") || m.endsWith("BARREL") || m.endsWith("SHULKER_BOX") || m.endsWith("FURNACE")
            || m.equals("SMOKER") || m.equals("HOPPER") || m.equals("DISPENSER") || m.equals("DROPPER")
            || m.equals("BREWING_STAND") || m.equals("CRAFTER") || m.endsWith("DECORATED_POT");
    }

    /** Recipe unlocks also fire as advancements; those are not news. */
    public static boolean isRealAdvancement(String key) {
        if (key == null || !key.startsWith("minecraft:")) return false;
        String path = key.substring("minecraft:".length());
        return !path.startsWith("recipes/") && !path.endsWith("/root");
    }

    // ------------------------------------------------------------ areas
    public static final int MAX_RADIUS = 160;

    public String protect(String name, String world, int x, int z, int radius) {
        if (name == null || !name.matches("[A-Za-z0-9_-]{1,24}")) return "Pick a short name: letters, numbers, - or _.";
        if (radius < 4 || radius > MAX_RADIUS) return "Radius must be between 4 and " + MAX_RADIUS + ".";
        areas.put(name.toLowerCase(Locale.ROOT), new Area(name, world, x, z, radius));
        saveAreas();
        return null;
    }

    public boolean unprotect(String name) {
        boolean gone = name != null && areas.remove(name.toLowerCase(Locale.ROOT)) != null;
        if (gone) saveAreas();
        return gone;
    }

    // ------------------------------------------------------------ messages to Juniper (JSON)
    public static String dimension(String world) {
        if (world.endsWith("_nether")) return "the_nether";
        if (world.endsWith("_the_end")) return "the_end";
        return "overworld";
    }

    static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> b.append("\\\"");
                case '\\' -> b.append("\\\\");
                case '\n' -> b.append("\\n");
                default -> { if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c); }
            }
        }
        return b.append('"').toString();
    }

    public String areasJson() {
        StringBuilder b = new StringBuilder("{\"type\":\"areas\",\"areas\":[");
        boolean first = true;
        for (Area a : areas.values()) {
            if (!first) b.append(',');
            first = false;
            b.append("{\"name\":").append(q(a.name())).append(",\"dimension\":").append(q(dimension(a.world())))
             .append(",\"x\":").append(a.x()).append(",\"z\":").append(a.z()).append(",\"radius\":").append(a.radius()).append('}');
        }
        return b.append("]}").toString();
    }

    public static String blockedJson(String reason, String world, int x, int y, int z, String block) {
        return "{\"type\":\"blocked\",\"reason\":" + q(reason) + ",\"dimension\":" + q(dimension(world))
            + ",\"x\":" + x + ",\"y\":" + y + ",\"z\":" + z + ",\"block\":" + q(block.toLowerCase(Locale.ROOT)) + "}";
    }

    public static String advancementJson(String player, String key) {
        return "{\"type\":\"advancement\",\"player\":" + q(player) + ",\"key\":" + q(key) + "}";
    }

    public static String presenceJson(String type, String player) {
        return "{\"type\":" + q(type) + ",\"player\":" + q(player) + "}";
    }

    // ------------------------------------------------------------ files
    public void load() throws IOException {
        Files.createDirectories(dir);
        Path cfg = dir.resolve("config.txt");
        if (!Files.exists(cfg)) {
            Files.writeString(cfg, "# The player name of Juniper's bot. Only this player is limited by the helper.\nbot=Junie_Lantern\n");
        }
        for (String line : Files.readAllLines(cfg, StandardCharsets.UTF_8)) {
            line = line.trim();
            if (line.startsWith("bot=") && line.length() > 4) botName = line.substring(4).trim();
        }
        Path a = dir.resolve("areas.txt");
        if (Files.exists(a)) for (String line : Files.readAllLines(a, StandardCharsets.UTF_8)) {
            String[] p = line.trim().split(" ");
            if (p.length != 5) continue;
            try { areas.put(p[0].toLowerCase(Locale.ROOT), new Area(p[0], p[1], Integer.parseInt(p[2]), Integer.parseInt(p[3]), Integer.parseInt(p[4]))); }
            catch (NumberFormatException ignored) { }
        }
        Path pl = dir.resolve("placed.txt");
        if (Files.exists(pl)) for (String line : Files.readAllLines(pl, StandardCharsets.UTF_8)) {
            if (!line.isBlank() && placed.size() < MAX_PLACED) placed.add(line.trim());
        }
    }

    private void changed() { if (++unsaved >= SAVE_EVERY) savePlaced(); }

    public void savePlaced() {
        unsaved = 0;
        write("placed.txt", String.join("\n", placed));
    }

    private void saveAreas() {
        StringBuilder b = new StringBuilder();
        for (Area x : areas.values()) b.append(x.name()).append(' ').append(x.world()).append(' ').append(x.x()).append(' ').append(x.z()).append(' ').append(x.radius()).append('\n');
        write("areas.txt", b.toString());
    }

    private void write(String name, String text) {
        try {
            Path tmp = dir.resolve(name + ".tmp");
            Files.writeString(tmp, text, StandardCharsets.UTF_8);
            Files.move(tmp, dir.resolve(name), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            System.err.println("[JuniperHelper] could not save " + name + ": " + e.getMessage());
        }
    }
}
