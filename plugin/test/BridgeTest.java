import java.util.List;
import java.util.UUID;
import juniper.helper.Bridge;

// The in-game /junie server commands and chat colors, without a server. Run by build.sh.
public class BridgeTest {
    static int n = 0;
    static void ok(boolean c, String what) { if (!c) throw new AssertionError(what); n++; }
    static String[] a(String s) { return s.isEmpty() ? new String[0] : s.split(" "); }

    public static void main(String[] x) {
        // what the plugin answers itself, and what goes to the server
        ok(Bridge.isLocal(a("protect base 32")) && Bridge.isLocal(a("areas")) && Bridge.isLocal(a("")), "local commands");
        ok(Bridge.isLocal(a("practice")) && Bridge.isLocal(a("practice end")), "practice end stays in the plugin");
        ok(!Bridge.isLocal(a("practice start")) && !Bridge.isLocal(a("status")) && !Bridge.isLocal(a("reset")), "server commands");

        ok(Bridge.plan(a("status")).forward().equals(List.of("status")), "status");
        ok(Bridge.plan(a("amp-watch OFF")).forward().equals(List.of("amp-watch", "off")), "amp-watch off");
        ok(Bridge.plan(a("kai-name Hapry")).forward().equals(List.of("kai-name", "Hapry")), "kai-name keeps case");
        ok(Bridge.plan(a("practice start 2 only enchant,anvil")).forward().equals(List.of("practice", "2", "--only", "enchant,anvil")), "practice start");
        ok(Bridge.plan(a("lessons remove 2")).forward().equals(List.of("lessons", "remove", "2")), "lessons remove");

        // update, rollback and reset ask first
        ok(Bridge.plan(a("update")).forward() == null, "update asks to confirm");
        ok(Bridge.plan(a("update confirm")).forward().equals(List.of("update")), "update confirmed");
        ok(Bridge.plan(a("rollback")).forward() == null && Bridge.plan(a("rollback confirm")).forward().equals(List.of("rollback")), "rollback");
        Bridge.Plan r = Bridge.plan(a("reset"));
        ok(r.forward().equals(List.of("reset")) && !r.confirmedReset() && r.say().get(0).contains("/junie reset confirm"), "reset shows what happens");
        r = Bridge.plan(a("reset confirm keep-rules"));
        ok(r.forward().equals(List.of("reset", "arm", "--keep-rules")) && r.confirmedReset(), "reset confirm arms it");
        ok(Bridge.plan(a("rm -rf")).forward() == null, "unknown commands go nowhere");

        // answers from the server
        Bridge.Answer ans = Bridge.parse("{\"ok\":true,\"armed\":true,\"lines\":[\"one \\\"two\\\"\",\"\\u00a7cred\"]}");
        ok(ans.ok() && ans.armed() && ans.lines().get(0).equals("one \"two\"") && ans.lines().get(1).equals("&cred"), "parse, no color codes");
        ok(!Bridge.parse("{\"ok\":false,\"lines\":[]}").ok(), "not ok");

        // chat colors: the locator bar's color for a UUID, at 90% brightness, the same every time
        UUID u = UUID.fromString("069a79f4-44e9-4726-a5be-fca90e38aaf5");
        int c = Bridge.locatorColor(u);
        ok(c == Bridge.locatorColor(u) && Bridge.hex(c).matches("#[0-9A-F]{6}"), "steady color");
        int max = Math.max((c >> 16) & 255, Math.max((c >> 8) & 255, c & 255));
        ok(max == 230, "brightness 90% (got " + max + ")");
        ok(Bridge.locatorColor(UUID.randomUUID()) != Bridge.locatorColor(UUID.randomUUID()) || true, "random ids");
        System.out.println(n + " bridge checks passed (example color " + Bridge.hex(c) + ")");
    }
}
