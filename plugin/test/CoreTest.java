import java.nio.file.Files;
import java.nio.file.Path;
import juniper.helper.Core;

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
        System.out.println("ok - " + n + " helper checks passed");
    }
}
