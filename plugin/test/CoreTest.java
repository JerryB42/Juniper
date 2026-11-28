import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import juniper.helper.Core;
import juniper.helper.PracticeRules;

// Tests the helper's decisions without a server. Run by build.sh.
public class CoreTest {
    static int n = 0;
    static void ok(boolean c, String what) { if (!c) throw new AssertionError(what); n++; }

    public static void main(String[] a) throws Exception {
        Path dir = Files.createTempDirectory("juniper-helper");
        Core c = new Core(dir);
        c.load();
        ok(Files.readString(dir.resolve("config.txt")).contains("bot=Junie_Lantern"), "default config written");
        ok(c.isBot("junie_lantern") && !c.isBot("Hapry"), "bot name");

        // Kai's own blocks: Juniper can't break them, Kai can
        ok(c.onPlace("Hapry", "world", 10, 64, 10) == null, "Kai places freely");
        ok("kai_build".equals(c.onBreak("Junie_Lantern", "world", 10, 64, 10)), "Juniper can't break Kai's block");
        ok(c.onBreak("Junie_Lantern", "world", 11, 64, 10) == null, "natural block next to it is fine");
        ok(c.onBreak("Hapry", "world", 10, 64, 10) == null, "Kai breaks his own block");
        ok(c.onBreak("Junie_Lantern", "world", 10, 64, 10) == null, "once Kai removed it, the spot is free again");
        ok(c.onPlace("Junie_Lantern", "world", 50, 64, 50) == null, "Juniper places outside areas");
        ok(c.onBreak("Junie_Lantern", "world", 50, 64, 50) == null, "Juniper may break his own blocks");

        // areas
        ok(c.protect("bad name!", "world", 0, 0, 32) != null, "bad name refused");
        ok(c.protect("base", "world", 0, 0, 2) != null, "tiny radius refused");
        ok(c.protect("base", "world", 100, 100, 20) == null, "area made");
        ok("kai_area".equals(c.onBreak("Junie_Lantern", "world", 110, 70, 105)), "no breaking in the area");
        ok("kai_area".equals(c.onBreak("Junie_Lantern", "world", 110, 5, 105)), "whole column, even deep down");
        ok(c.onBreak("Junie_Lantern", "world", 125, 70, 100) == null, "outside the radius is fine");
        ok(c.onBreak("Junie_Lantern", "world_nether", 110, 70, 105) == null, "other world is fine");
        ok("kai_area".equals(c.onPlace("Junie_Lantern", "world", 100, 64, 100)), "no placing in the area");
        ok(c.onPlace("Hapry", "world", 100, 64, 100) == null, "Kai builds in his area");
        ok("kai_container".equals(c.onOpenContainer("Junie_Lantern", "world", 101, 64, 99)), "no chests in the area");
        ok(c.onOpenContainer("Hapry", "world", 101, 64, 99) == null, "Kai opens his chests");
        c.onPlace("Hapry", "world", 300, 64, 300);
        ok("kai_container".equals(c.onOpenContainer("Junie_Lantern", "world", 300, 64, 300)), "Kai's chest anywhere");
        ok(Core.isContainer("CHEST") && Core.isContainer("TRAPPED_CHEST") && Core.isContainer("BLAST_FURNACE")
            && Core.isContainer("RED_SHULKER_BOX") && !Core.isContainer("CRAFTING_TABLE") && !Core.isContainer("OAK_DOOR"), "containers");

        // advancements
        ok(Core.isRealAdvancement("minecraft:story/mine_diamond"), "real advancement");
        ok(!Core.isRealAdvancement("minecraft:recipes/misc/torch"), "recipe unlocks skipped");
        ok(!Core.isRealAdvancement("minecraft:story/root"), "roots skipped");

        // JSON for Juniper
        ok(c.areasJson().equals("{\"type\":\"areas\",\"areas\":[{\"name\":\"base\",\"dimension\":\"overworld\",\"x\":100,\"z\":100,\"radius\":20}]}"), c.areasJson());
        ok(Core.blockedJson("kai_build", "world_nether", 1, 2, 3, "OAK_PLANKS").equals("{\"type\":\"blocked\",\"reason\":\"kai_build\",\"dimension\":\"the_nether\",\"x\":1,\"y\":2,\"z\":3,\"block\":\"oak_planks\"}"), "blocked json");
        ok(Core.advancementJson("Ha\"pry", "minecraft:story/smelt_iron").contains("\"Ha\\\"pry\""), "escaping");

        // survives a restart
        c.savePlaced();
        Core d = new Core(dir);
        d.load();
        ok(d.areas().size() == 1 && "kai_area".equals(d.onBreak("Junie_Lantern", "world", 100, 64, 101)), "areas kept");
        ok("kai_build".equals(d.onBreak("Junie_Lantern", "world", 300, 64, 300)), "placed blocks kept");
        ok(d.unprotect("BASE") && d.areas().isEmpty(), "unprotect");

        // practice world rules
        int a0 = 0, a3 = 3;
        ok(PracticeRules.arenaX(0) == 5000 && PracticeRules.arenaX(3) == 5192, "arena spacing");
        ok(PracticeRules.arenaOf(5000, 0) == 0 && PracticeRules.arenaOf(5210, 5) == 3 && PracticeRules.arenaOf(5100, 0) == -1, "which patch");
        ok(PracticeRules.arenaOf(0, 0) == -1 && PracticeRules.arenaOf(5000, 30) == -1, "outside every patch");
        ok(PracticeRules.checkFill(a0, 4998, -60, -1, 5002, -59, 1, "stone") == null, "small stone fill ok");
        ok(PracticeRules.checkFill(-1, 4998, -60, -1, 5002, -59, 1, "stone") != null, "no fill before a patch");
        ok(PracticeRules.checkFill(a0, 4998, -60, -1, 5002, -59, 1, "tnt") != null, "tnt refused");
        ok(PracticeRules.checkFill(a0, 4998, -60, -1, 5002, -59, 1, "lava") != null, "lava refused");
        ok(PracticeRules.checkFill(a0, 4998, -64, -1, 5002, -64, 1, "air") != null, "bedrock stays");
        ok(PracticeRules.checkFill(a0, 5000, -60, 0, 5030, -60, 0, "stone") != null, "outside the patch refused");
        ok(PracticeRules.checkFill(a3, 5000, -60, 0, 5001, -60, 0, "stone") != null, "another patch refused");
        ok(PracticeRules.checkFill(a0, 4980, -61, -20, 5020, -55, 20, "air") != null, "too big refused");
        ok(PracticeRules.checkFill(a0, 4998, -63, -2, 5002, -62, 2, "minecraft:water") == null, "water pool ok");
        ok(PracticeRules.checkGive("oak_log", 8) == null && PracticeRules.checkGive("minecraft:fishing_rod", 1) == null, "everyday items ok");
        ok(PracticeRules.checkGive("diamond", 1) != null && PracticeRules.checkGive("ender_chest", 1) != null, "valuables refused");
        ok(PracticeRules.checkGive("oak_log", 0) != null && PracticeRules.checkGive("oak_log", 999) != null, "counts limited");
        ok(PracticeRules.checkGive("enchanting_table", 1) == null && PracticeRules.checkGive("obsidian", 10) == null && PracticeRules.checkGive("nether_wart", 1) == null, "enchanting, brewing and portal items ok");
        ok(PracticeRules.checkGive("enchanted_book", 1) != null && PracticeRules.checkGive("experience_bottle", 1) != null, "no shortcuts");
        ok(PracticeRules.checkLevel(10) == null && PracticeRules.checkLevel(0) == null && PracticeRules.checkLevel(31) != null && PracticeRules.checkLevel(-1) != null, "xp levels limited");
        ok(PracticeRules.checkSpawn(a0, "cow", 5003, -60, 0, 2) == null, "cows ok");
        ok(PracticeRules.checkSpawn(a0, "zombie", 5003, -60, 0, 1) != null && PracticeRules.checkSpawn(a0, "wither", 5003, -60, 0, 1) != null, "monsters refused");
        ok(PracticeRules.checkSpawn(a0, "cow", 5003, -60, 0, 9) != null && PracticeRules.checkSpawn(a0, "cow", 100, 64, 0, 1) != null, "spawn limits");
        Map<String, Object> m = PracticeRules.parse("{\"id\": 7, \"op\":\"give\", \"item\":\"oak_log\", \"count\":4.0, \"x\":-3, \"ok\":true, \"n\":null}");
        ok(PracticeRules.num(m, "id", 0) == 7 && "give".equals(PracticeRules.text(m, "op")) && PracticeRules.num(m, "count", 0) == 4 && PracticeRules.num(m, "x", 0) == -3, "json read");
        ok(PracticeRules.num(m, "missing", 5) == 5 && PracticeRules.text(m, "count").isEmpty(), "json defaults");
        boolean bad = false;
        for (String j : new String[]{"[1]", "{\"a\":{\"b\":1}}", "{\"a\":1", "{\"a\":1} x", ""}) {
            try { PracticeRules.parse(j); } catch (IllegalArgumentException ex) { continue; }
            bad = true;
        }
        ok(!bad, "bad json refused");
        ok(PracticeRules.reply(3, "arena", null, "\"x\":5000").equals("{\"type\":\"practice\",\"id\":3,\"op\":\"arena\",\"ok\":true,\"x\":5000}"), "reply ok");
        ok(PracticeRules.reply(4, "give", "no \"way\"", null).contains("\"ok\":false,\"error\":\"no \\\"way\\\"\""), "reply error escaped");
        System.out.println("ok - " + n + " helper checks passed");
    }
}
