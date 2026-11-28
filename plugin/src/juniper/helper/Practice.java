package juniper.helper;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;

import org.bukkit.Difficulty;
import org.bukkit.GameRule;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.WorldCreator;
import org.bukkit.WorldType;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.Entity;
import org.bukkit.entity.EntityType;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.plugin.messaging.PluginMessageListener;

/**
 * The practice world (see PracticeRules). Juniper's program asks for each step
 * on the plugin channel juniper:practice; the answer goes back on juniper:events.
 *
 * Safety:
 *  - only the bot's own connection is listened to
 *  - before anything changes, his items, level, health, food and spot are saved
 *    to plugins/JuniperHelper/practice_save.yml, and they are put back at the
 *    end, when he joins again after a crash or restart, when the server stops,
 *    or when Kai types /junie practice end
 *  - the world is loaded only for the run and unloaded right after
 */
final class Practice implements PluginMessageListener {
    private final JavaPlugin plugin;
    private final Core core;
    private final Consumer<String> tell;
    private final File saveFile;
    private int arena = -1;

    Practice(JavaPlugin plugin, Core core, Consumer<String> tell) {
        this.plugin = plugin;
        this.core = core;
        this.tell = tell;
        this.saveFile = new File(plugin.getDataFolder(), "practice_save.yml");
    }

    boolean active() { return saveFile.exists(); }

    @Override
    public void onPluginMessageReceived(String channel, Player player, byte[] message) {
        if (!PracticeRules.CHANNEL.equals(channel) || player == null || !core.isBot(player.getName())) return;
        String text = new String(message, StandardCharsets.UTF_8);
        // run on the main server thread, where changing the world is safe
        plugin.getServer().getScheduler().runTask(plugin, () -> handle(player, text));
    }

    private void handle(Player p, String text) {
        Map<String, Object> m;
        try { m = PracticeRules.parse(text); }
        catch (RuntimeException e) { return; }
        int id = PracticeRules.num(m, "id", 0);
        String op = PracticeRules.text(m, "op");
        String err;
        String extra = null;
        try {
            switch (op) {
                case "start" -> err = start(p);
                case "arena" -> {
                    err = arena(p, PracticeRules.num(m, "n", -1));
                    if (err == null) extra = "\"x\":" + PracticeRules.arenaX(arena) + ",\"y\":" + (PracticeRules.GROUND + 1) + ",\"z\":0";
                }
                case "give" -> err = give(p, PracticeRules.text(m, "item"), PracticeRules.num(m, "count", 1));
                case "clear" -> err = clear(p);
                case "fill" -> err = fill(p, m);
                case "spawn" -> err = spawn(p, m);
                case "tp" -> err = tp(p, m);
                case "xp" -> err = xp(p, PracticeRules.num(m, "level", -1));
                case "end" -> err = end(p);
                default -> err = "unknown practice step";
            }
        } catch (Throwable t) {
            err = "the server could not do that: " + t.getClass().getSimpleName();
            plugin.getLogger().warning("Practice step " + op + " failed: " + t);
        }
        tell.accept(PracticeRules.reply(id, op, err, extra));
    }

    private World world() { return plugin.getServer().getWorld(PracticeRules.WORLD); }
    private boolean inPractice(Player p) { World w = p.getWorld(); return w != null && PracticeRules.WORLD.equals(w.getName()); }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static void rule(World w, String name, Object value) {
        try {
            GameRule r = GameRule.getByName(name);
            if (r != null) w.setGameRule(r, value);
        } catch (Throwable ignored) { }
    }

    private World loadWorld() {
        World w = world();
        if (w != null) return w;
        w = plugin.getServer().createWorld(new WorldCreator(PracticeRules.WORLD).type(WorldType.FLAT).generateStructures(false));
        if (w == null) return null;
        rule(w, "doMobSpawning", false);
        rule(w, "doDaylightCycle", false);
        rule(w, "doWeatherCycle", false);
        rule(w, "doInsomnia", false);
        rule(w, "doPatrolSpawning", false);
        rule(w, "doTraderSpawning", false);
        rule(w, "keepInventory", true);
        rule(w, "spawnChunkRadius", 0);
        rule(w, "announceAdvancements", false);
        try { w.setDifficulty(Difficulty.PEACEFUL); } catch (Throwable ignored) { }
        try { w.setTime(6000); w.setStorm(false); } catch (Throwable ignored) { }
        return w;
    }

    // ------------------------------------------------------------ steps
    private String start(Player p) throws Exception {
        if (!active()) {
            YamlConfiguration y = new YamlConfiguration();
            ItemStack[] items = p.getInventory().getContents();
            List<ItemStack> list = new ArrayList<>();
            for (ItemStack it : items) list.add(it);
            y.set("inventory", list);
            y.set("location", p.getLocation());
            y.set("level", p.getLevel());
            y.set("exp", (double) p.getExp());
            y.set("health", p.getHealth());
            y.set("food", p.getFoodLevel());
            y.set("saturation", (double) p.getSaturation());
            plugin.getDataFolder().mkdirs();
            y.save(saveFile);
            plugin.getLogger().info("Practice: saved " + p.getName() + "'s things and spot.");
        }
        if (loadWorld() == null) return "the practice world could not be made";
        p.getInventory().clear();
        p.setHealth(20.0);
        p.setFoodLevel(20);
        arena = -1;
        return null;
    }

    private String arena(Player p, int n) {
        if (!active()) return "practice has not started";
        if (n < 0 || n >= PracticeRules.MAX_ARENAS) return "bad patch number";
        World w = loadWorld();
        if (w == null) return "the practice world is not loaded";
        int cx = PracticeRules.arenaX(n), r = PracticeRules.ARENA_RADIUS, g = PracticeRules.GROUND;
        for (int x = cx - r; x <= cx + r; x++) for (int z = -r; z <= r; z++) {
            w.getBlockAt(x, g - 2, z).setType(Material.DIRT, false);
            w.getBlockAt(x, g - 1, z).setType(Material.DIRT, false);
            w.getBlockAt(x, g, z).setType(Material.GRASS_BLOCK, false);
            for (int y = g + 1; y <= g + PracticeRules.ARENA_HEIGHT; y++) w.getBlockAt(x, y, z).setType(Material.AIR, false);
        }
        for (Entity e : new ArrayList<>(w.getEntities())) {
            if (e instanceof Player) continue;
            Location l = e.getLocation();
            if (Math.abs(l.getX() - cx) <= r + 8 && Math.abs(l.getZ()) <= r + 8) e.remove();
        }
        arena = n;
        p.setFallDistance(0);
        p.teleport(new Location(w, cx + 0.5, g + 1, 0.5, -90f, 0f));
        return null;
    }

    private String give(Player p, String item, int count) {
        if (!active() || !inPractice(p)) return "not in the practice world";
        String why = PracticeRules.checkGive(item, count);
        if (why != null) return why;
        Material m = Material.matchMaterial(PracticeRules.name(item));
        if (m == null || !m.isItem()) return "unknown item";
        p.getInventory().addItem(new ItemStack(m, count));
        return null;
    }

    private String xp(Player p, int level) {
        if (!active() || !inPractice(p)) return "not in the practice world";
        String why = PracticeRules.checkLevel(level);
        if (why != null) return why;
        p.setLevel(level);
        p.setExp(0f);
        return null;
    }

    private String clear(Player p) {
        if (!active() || !inPractice(p)) return "not in the practice world";
        p.getInventory().clear();
        return null;
    }

    private String fill(Player p, Map<String, Object> m) {
        if (!active() || !inPractice(p)) return "not in the practice world";
        int x1 = PracticeRules.num(m, "x1", 0), y1 = PracticeRules.num(m, "y1", 0), z1 = PracticeRules.num(m, "z1", 0);
        int x2 = PracticeRules.num(m, "x2", x1), y2 = PracticeRules.num(m, "y2", y1), z2 = PracticeRules.num(m, "z2", z1);
        String block = PracticeRules.text(m, "block");
        String why = PracticeRules.checkFill(arena, x1, y1, z1, x2, y2, z2, block);
        if (why != null) return why;
        Material mat = Material.matchMaterial(PracticeRules.name(block));
        if (mat == null || !mat.isBlock()) return "unknown block";
        World w = p.getWorld();
        for (int x = Math.min(x1, x2); x <= Math.max(x1, x2); x++)
            for (int y = Math.min(y1, y2); y <= Math.max(y1, y2); y++)
                for (int z = Math.min(z1, z2); z <= Math.max(z1, z2); z++)
                    w.getBlockAt(x, y, z).setType(mat, false);
        return null;
    }

    private String spawn(Player p, Map<String, Object> m) {
        if (!active() || !inPractice(p)) return "not in the practice world";
        String kind = PracticeRules.text(m, "kind");
        int x = PracticeRules.num(m, "x", 0), y = PracticeRules.num(m, "y", 0), z = PracticeRules.num(m, "z", 0);
        int count = PracticeRules.num(m, "count", 1);
        String why = PracticeRules.checkSpawn(arena, kind, x, y, z, count);
        if (why != null) return why;
        EntityType type = EntityType.valueOf(PracticeRules.name(kind).toUpperCase(Locale.ROOT));
        World w = p.getWorld();
        for (int i = 0; i < count; i++) w.spawnEntity(new Location(w, x + 0.5 + i, y, z + 0.5, 0f, 0f), type);
        return null;
    }

    private String tp(Player p, Map<String, Object> m) {
        if (!active() || !inPractice(p)) return "not in the practice world";
        int x = PracticeRules.num(m, "x", 0), y = PracticeRules.num(m, "y", 0), z = PracticeRules.num(m, "z", 0);
        if (!PracticeRules.inArena(arena, x, y, z)) return "outside the practice patch";
        p.setFallDistance(0);
        p.teleport(new Location(p.getWorld(), x + 0.5, y, z + 0.5, -90f, 0f));
        return null;
    }

    private String end(Player p) {
        if (!active()) return null; // nothing to put back
        return restore(p) ? null : "could not put his things back";
    }

    // ------------------------------------------------------------ putting things back
    /** Puts his things and spot back, then unloads the practice world. */
    boolean restore(Player p) {
        if (!active()) return true;
        YamlConfiguration y = YamlConfiguration.loadConfiguration(saveFile);
        List<?> list = y.getList("inventory");
        Object loc = y.get("location");
        if (list == null || !(loc instanceof Location back) || back.getWorld() == null) {
            plugin.getLogger().warning("Practice: the save file is unreadable; left it in place: " + saveFile);
            return false;
        }
        ItemStack[] items = new ItemStack[list.size()];
        for (int i = 0; i < items.length; i++) items[i] = list.get(i) instanceof ItemStack it ? it : null;
        p.getInventory().clear();
        p.getInventory().setContents(items);
        p.setLevel(y.getInt("level"));
        try { p.setExp((float) Math.max(0, Math.min(0.999, y.getDouble("exp")))); } catch (Throwable ignored) { }
        try { p.setHealth(Math.max(1.0, Math.min(20.0, y.getDouble("health")))); } catch (Throwable ignored) { }
        p.setFoodLevel(Math.max(0, Math.min(20, y.getInt("food"))));
        try { p.setSaturation((float) y.getDouble("saturation")); } catch (Throwable ignored) { }
        p.setFallDistance(0);
        p.setFireTicks(0);
        p.teleport(back);
        if (!saveFile.delete()) plugin.getLogger().warning("Practice: could not remove " + saveFile);
        plugin.getLogger().info("Practice: put " + p.getName() + "'s things and spot back.");
        arena = -1;
        unloadIfEmpty();
        return true;
    }

    void unloadIfEmpty() {
        World w = world();
        if (w == null) return;
        if (!w.getPlayers().isEmpty()) return;
        try { plugin.getServer().unloadWorld(w, false); } catch (Throwable ignored) { }
    }

    /** Where he comes back if he dies during practice: his practice patch, not the main world. */
    Location respawnSpot() {
        World w = world();
        if (!active() || w == null || arena < 0) return null;
        return new Location(w, PracticeRules.arenaX(arena) + 0.5, PracticeRules.GROUND + 1, 0.5, -90f, 0f);
    }

    /** He joined: if a practice was cut off (crash, restart), put his things back now. */
    void onBotJoin(Player p) {
        if (active()) restore(p);
        else unloadIfEmpty();
    }

    /** /junie practice end: Kai's manual way to put things back. */
    String forceEnd() {
        if (!active()) { unloadIfEmpty(); return "No practice is running. Nothing to put back."; }
        Player bot = plugin.getServer().getPlayerExact(core.botName());
        if (bot == null) return core.botName() + " is not online. His things go back the moment he joins.";
        return restore(bot) ? "Practice ended. " + core.botName() + "'s things and spot are back." : "Could not read the save file; it is still there.";
    }

    void shutdown() {
        if (!active()) return;
        Player bot = plugin.getServer().getPlayerExact(core.botName());
        if (bot != null) restore(bot);
    }
}
