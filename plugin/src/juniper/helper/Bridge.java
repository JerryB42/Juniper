package juniper.helper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

/**
 * The juniper server commands from inside the game: /junie status, /junie update ...
 * The plugin can't run them itself (Minecraft runs as the amp user), so it
 * hands the command to Juniper's Discord service on 127.0.0.1, which runs the
 * matching `juniper` command and sends the text back. The key comes from
 * `juniper plugin`. Also: each player's chat color, the same as their locator bar dot.
 */
public final class Bridge {
    public static final int PORT = 8092;

    /** What to do for one /junie command. */
    public record Plan(List<String> forward, List<String> say, boolean confirmedReset) {
        static Plan say(String... lines) { return new Plan(null, List.of(lines), false); }
        static Plan send(List<String> args, String... after) { return new Plan(args, List.of(after), false); }
    }

    /** Commands that are answered by the plugin itself, not by the server. */
    public static boolean isLocal(String[] a) {
        String sub = a.length > 0 ? a[0].toLowerCase(Locale.ROOT) : "help";
        if (sub.equals("practice")) return a.length == 1 || a[1].equalsIgnoreCase("end");
        return sub.equals("protect") || sub.equals("unprotect") || sub.equals("areas") || sub.equals("help");
    }

    public static Plan plan(String[] raw) {
        List<String> a = new ArrayList<>();
        for (String s : raw) a.add(s);
        String sub = a.isEmpty() ? "help" : a.get(0).toLowerCase(Locale.ROOT);
        List<String> rest = a.subList(Math.min(1, a.size()), a.size());
        boolean confirm = rest.stream().anyMatch(s -> s.equalsIgnoreCase("confirm"));
        boolean keepRules = rest.stream().anyMatch(s -> s.equalsIgnoreCase("keep-rules") || s.equalsIgnoreCase("--keep-rules"));
        switch (sub) {
            case "update":
                if (!confirm) return Plan.say("This installs the newest Juniper from GitHub and restarts him (Minecraft keeps running).",
                    "Type /junie update confirm to go on.");
                return Plan.send(List.of("update"));
            case "rollback":
                if (!confirm) return Plan.say("This puts Juniper back on the version he had before the last update, and restarts him.",
                    "Type /junie rollback confirm to go on.");
                return Plan.send(List.of("rollback"));
            case "reset": {
                List<String> f = new ArrayList<>(List.of("reset"));
                if (confirm) {
                    f.add("arm");
                    if (keepRules) f.add("--keep-rules");
                    return new Plan(f, List.of(), true);
                }
                if (keepRules) f.add("--keep-rules");
                return Plan.send(f, "To go on, type /junie reset confirm" + (keepRules ? " keep-rules" : "")
                    + ". The server stops, the reset runs, and Kai gets a message on Discord. Then press Start in AMP.");
            }
            case "practice": {
                // /junie practice start [runs] [--only enchant,anvil] | status | stop
                List<String> f = new ArrayList<>(List.of("practice"));
                for (String s : rest) if (!s.equalsIgnoreCase("start")) f.add(s.equalsIgnoreCase("only") ? "--only" : s.toLowerCase(Locale.ROOT));
                return Plan.send(f);
            }
            case "status": case "version": case "logs": case "restart": case "start": case "stop": case "pause":
            case "resume": case "spend": case "report": case "lessons": case "diary": case "amp-watch":
            case "kai-name": case "plugin": case "doctor": {
                List<String> f = new ArrayList<>();
                f.add(sub);
                for (String s : rest) f.add(sub.equals("kai-name") ? s : s.toLowerCase(Locale.ROOT));
                return Plan.send(f);
            }
            default:
                return Plan.say("Unknown command. Try /junie help");
        }
    }

    public static List<String> help(String bot) {
        return List.of(
            "/junie status | version | logs | spend | diary  how " + bot + " is doing",
            "/junie pause | resume | restart | start | stop  his program",
            "/junie report [hours]  sends Kai a report on Discord",
            "/junie lessons [remove <n>]  rules you taught him",
            "/junie practice start [runs] [only enchant,anvil] | status | stop",
            "/junie update | rollback  (asks you to confirm)",
            "/junie reset [keep-rules]  fresh start (asks you to confirm, stops the server)",
            "/junie amp-watch on|off|status  AMP auto-start",
            "/junie kai-name <name> | plugin | doctor",
            "/junie protect <name> [radius] | unprotect <name> | areas",
            "/junie practice [end]  see or stop a practice run (his things go back)");
    }

    // ------------------------------------------------------------ the link to the server
    public record Answer(boolean ok, boolean armed, List<String> lines) {}

    private final Path keyFile, box;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();

    public Bridge(Path dataFolder) { this.keyFile = dataFolder.resolve("ingame.key"); this.box = dataFolder.resolve("bridge"); }

    public CompletableFuture<Answer> run(List<String> args, String by) {
        String key;
        try { key = Files.readString(keyFile).trim(); }
        catch (Exception e) {
            return CompletableFuture.completedFuture(new Answer(false, false, List.of(
                "The game isn't linked to the Juniper server yet. On the server run: juniper plugin  (then restart Minecraft in AMP)")));
        }
        StringBuilder body = new StringBuilder("{\"key\":").append(q(key)).append(",\"by\":").append(q(by)).append(",\"args\":[");
        for (int i = 0; i < args.size(); i++) body.append(i > 0 ? "," : "").append(q(args.get(i)));
        body.append("]}");
        HttpRequest req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + PORT + "/cmd"))
            .timeout(Duration.ofSeconds(150)).header("content-type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(body.toString())).build();
        String json = body.toString();
        // AMP may run Minecraft in a container, where 127.0.0.1 isn't the server's own;
        // then the request goes as a file in this plugin's folder, which the server side reads.
        return http.sendAsync(req, HttpResponse.BodyHandlers.ofString())
            .thenApply(r -> parse(r.body()))
            .exceptionallyCompose(e -> CompletableFuture.supplyAsync(() -> viaFile(json)));
    }

    Answer viaFile(String json) {
        String id = Long.toString(System.nanoTime(), 36);
        Path reqFile = box.resolve("req-" + id + ".json"), resFile = box.resolve("res-" + id + ".json");
        try {
            Files.createDirectories(box);
            Path tmp = box.resolve("req-" + id + ".tmp");
            Files.writeString(tmp, json);
            Files.move(tmp, reqFile, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            long until = System.currentTimeMillis() + 150_000;
            while (System.currentTimeMillis() < until) {
                if (Files.exists(resFile)) {
                    String out = Files.readString(resFile);
                    Files.deleteIfExists(resFile);
                    return parse(out);
                }
                Thread.sleep(300);
            }
            Files.deleteIfExists(reqFile);
        } catch (Exception e) { /* below */ }
        return new Answer(false, false, List.of("Couldn't reach Juniper's server side. On the server: juniper status"));
    }

    static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    /** Reads {"ok":..,"armed":..,"lines":["..",..]} from the service. */
    public static Answer parse(String json) {
        boolean ok = json.matches("(?s).*\"ok\"\\s*:\\s*true.*");
        boolean armed = json.matches("(?s).*\"armed\"\\s*:\\s*true.*");
        List<String> lines = new ArrayList<>();
        int i = json.indexOf("\"lines\"");
        if (i >= 0) {
            i = json.indexOf('[', i);
            while (i >= 0 && i < json.length()) {
                int start = json.indexOf('"', i + 1), end = json.indexOf(']', i + 1);
                if (start < 0 || (end >= 0 && end < start)) break;
                StringBuilder s = new StringBuilder();
                int k = start + 1;
                for (; k < json.length() && json.charAt(k) != '"'; k++) {
                    char c = json.charAt(k);
                    if (c == '\\' && k + 1 < json.length()) {
                        char n = json.charAt(++k);
                        switch (n) {
                            case 'n' -> s.append(' ');
                            case 't' -> s.append(' ');
                            case 'u' -> { if (k + 4 < json.length()) { s.append((char) Integer.parseInt(json.substring(k + 1, k + 5), 16)); k += 4; } }
                            default -> s.append(n);
                        }
                    } else s.append(c);
                }
                lines.add(s.toString().replace('§', '&'));   // no color codes from outside
                i = k;
            }
        }
        if (lines.isEmpty()) lines.add(ok ? "Done." : "No answer from the server.");
        return new Answer(ok, armed, lines);
    }

    // ------------------------------------------------------------ chat colors
    /**
     * The locator bar's own color for a player who hasn't picked one with
     * /waypoint: their UUID's hash as RGB, with the brightness set to 90%.
     */
    public static int locatorColor(UUID id) {
        int c = id.hashCode();
        int r = (c >> 16) & 0xff, g = (c >> 8) & 0xff, b = c & 0xff;
        int max = Math.max(r, Math.max(g, b)), min = Math.min(r, Math.min(g, b));
        float sat = max == 0 ? 0f : (max - min) / (float) max;
        float hue = 0f;
        if (sat != 0f) {
            float d = max - min;
            float rc = (max - r) / d, gc = (max - g) / d, bc = (max - b) / d;
            if (r == max) hue = bc - gc; else if (g == max) hue = 2f + rc - bc; else hue = 4f + gc - rc;
            hue /= 6f;
            if (hue < 0) hue += 1f;
        }
        return hsbToRgb(hue, sat, 0.9f);
    }

    static int hsbToRgb(float hue, float sat, float bri) {
        int r = 0, g = 0, b = 0;
        if (sat == 0) { r = g = b = (int) (bri * 255f + 0.5f); }
        else {
            float h = (hue - (float) Math.floor(hue)) * 6f, f = h - (float) Math.floor(h);
            float p = bri * (1 - sat), q = bri * (1 - sat * f), t = bri * (1 - sat * (1 - f));
            switch ((int) h) {
                case 0 -> { r = c(bri); g = c(t); b = c(p); }
                case 1 -> { r = c(q); g = c(bri); b = c(p); }
                case 2 -> { r = c(p); g = c(bri); b = c(t); }
                case 3 -> { r = c(p); g = c(q); b = c(bri); }
                case 4 -> { r = c(t); g = c(p); b = c(bri); }
                default -> { r = c(bri); g = c(p); b = c(q); }
            }
        }
        return (r << 16) | (g << 8) | b;
    }
    private static int c(float v) { return (int) (v * 255f + 0.5f); }

    public static String hex(int rgb) { return String.format("#%06X", rgb & 0xffffff); }

    static List<String> words(String s) { return Arrays.asList(s.trim().split("\\s+")); }
}
