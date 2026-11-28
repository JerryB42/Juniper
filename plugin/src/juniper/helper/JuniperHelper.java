package juniper.helper;

import java.nio.charset.StandardCharsets;

import org.bukkit.Location;
import org.bukkit.block.Block;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.player.PlayerAdvancementDoneEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerRegisterChannelEvent;
import org.bukkit.event.player.PlayerRespawnEvent;
import org.bukkit.plugin.java.JavaPlugin;

/**
 * Juniper Helper: keeps Juniper (the bot) away from Kai's builds and tells
 * Juniper about advancements and who joins or leaves. Small on purpose: no
 * scheduler, no database, a few text files in plugins/JuniperHelper/.
 */
public final class JuniperHelper extends JavaPlugin implements Listener {
    private Core core;
    private Practice practice;

    @Override
    public void onEnable() {
        core = new Core(getDataFolder().toPath());
        try { core.load(); }
        catch (Exception e) { getLogger().warning("Could not read my files: " + e.getMessage()); }
        getServer().getMessenger().registerOutgoingPluginChannel(this, Core.CHANNEL);
        getServer().getPluginManager().registerEvents(this, this);
        // the practice world is extra: if anything about it fails, protection still works
        try {
            practice = new Practice(this, core, this::tellJuniper);
            getServer().getMessenger().registerIncomingPluginChannel(this, PracticeRules.CHANNEL, practice);
        } catch (Throwable t) {
            practice = null;
            getLogger().warning("The practice world is off on this server: " + t);
        }
        getLogger().info("Protecting builds from " + core.botName() + ". " + core.areas().size()
            + " protected area(s), " + core.placedCount() + " placed blocks remembered.");
    }

    @Override
    public void onDisable() {
        try { if (practice != null) practice.shutdown(); } catch (Throwable t) { getLogger().warning("Practice: " + t); }
        if (core != null) core.savePlaced();
    }

    private void tellJuniper(String json) {
        Player bot = getServer().getPlayerExact(core.botName());
        if (bot != null) bot.sendPluginMessage(this, Core.CHANNEL, json.getBytes(StandardCharsets.UTF_8));
    }

    private static String world(Block b) { return b.getWorld().getName(); }

    // ------------------------------------------------------------ protection
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBreak(BlockBreakEvent e) {
        Block b = e.getBlock();
        String why = core.onBreak(e.getPlayer().getName(), world(b), b.getX(), b.getY(), b.getZ());
        if (why != null) {
            e.setCancelled(true);
            tellJuniper(Core.blockedJson(why, world(b), b.getX(), b.getY(), b.getZ(), b.getType().name()));
        }
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPlaced(BlockPlaceEvent e) {
        if (core.isBot(e.getPlayer().getName())) return;
        Block b = e.getBlock();
        core.onPlace(e.getPlayer().getName(), world(b), b.getX(), b.getY(), b.getZ());
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBotPlace(BlockPlaceEvent e) {
        if (!core.isBot(e.getPlayer().getName())) return;
        Block b = e.getBlock();
        String why = core.onPlace(e.getPlayer().getName(), world(b), b.getX(), b.getY(), b.getZ());
        if (why != null) {
            e.setCancelled(true);
            tellJuniper(Core.blockedJson(why, world(b), b.getX(), b.getY(), b.getZ(), b.getType().name()));
        }
    }

    @EventHandler(priority = EventPriority.HIGH)
    public void onInteract(PlayerInteractEvent e) {
        Block b = e.getClickedBlock();
        if (b == null || !"RIGHT_CLICK_BLOCK".equals(e.getAction().name())) return;
        if (!core.isBot(e.getPlayer().getName()) || !Core.isContainer(b.getType().name())) return;
        String why = core.onOpenContainer(e.getPlayer().getName(), world(b), b.getX(), b.getY(), b.getZ());
        if (why != null) {
            e.setCancelled(true);
            tellJuniper(Core.blockedJson(why, world(b), b.getX(), b.getY(), b.getZ(), b.getType().name()));
        }
    }

    // ------------------------------------------------------------ news for Juniper
    @EventHandler(priority = EventPriority.MONITOR)
    public void onAdvancement(PlayerAdvancementDoneEvent e) {
        String key = e.getAdvancement().getKey().toString();
        if (Core.isRealAdvancement(key)) tellJuniper(Core.advancementJson(e.getPlayer().getName(), key));
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onJoin(PlayerJoinEvent e) {
        if (!core.isBot(e.getPlayer().getName())) tellJuniper(Core.presenceJson("join", e.getPlayer().getName()));
        else if (practice != null) {
            try { practice.onBotJoin(e.getPlayer()); } catch (Throwable t) { getLogger().warning("Practice: " + t); }
        }
    }

    @EventHandler(priority = EventPriority.HIGH)
    public void onRespawn(PlayerRespawnEvent e) {
        if (practice == null || !core.isBot(e.getPlayer().getName())) return;
        try {
            org.bukkit.Location l = practice.respawnSpot();
            if (l != null) e.setRespawnLocation(l);
        } catch (Throwable t) { getLogger().warning("Practice: " + t); }
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onQuit(PlayerQuitEvent e) {
        if (!core.isBot(e.getPlayer().getName())) tellJuniper(Core.presenceJson("leave", e.getPlayer().getName()));
    }

    /** Juniper's program says it is listening: send him the protected areas. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onChannel(PlayerRegisterChannelEvent e) {
        if (Core.CHANNEL.equals(e.getChannel()) && core.isBot(e.getPlayer().getName())) {
            e.getPlayer().sendPluginMessage(this, Core.CHANNEL, core.areasJson().getBytes(StandardCharsets.UTF_8));
            getLogger().info(core.botName() + " is connected to the helper.");
        }
    }

    // ------------------------------------------------------------ /junie
    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        String sub = args.length > 0 ? args[0].toLowerCase() : "help";
        switch (sub) {
            case "protect": {
                if (args.length < 2) { sender.sendMessage("Usage: /junie protect <name> [radius]"); return true; }
                int radius = 32;
                if (args.length >= 3) {
                    try { radius = Integer.parseInt(args[2]); }
                    catch (NumberFormatException ex) { sender.sendMessage("The radius must be a number."); return true; }
                }
                String w; int x; int z;
                if (sender instanceof Player p) {
                    Location l = p.getLocation();
                    w = l.getWorld().getName(); x = l.getBlockX(); z = l.getBlockZ();
                } else if (args.length >= 6) {
                    try { x = Integer.parseInt(args[3]); z = Integer.parseInt(args[4]); }
                    catch (NumberFormatException ex) { sender.sendMessage("x and z must be numbers."); return true; }
                    w = args[5];
                } else { sender.sendMessage("From the console: /junie protect <name> <radius> <x> <z> <world>"); return true; }
                String err = core.protect(args[1], w, x, z, radius);
                if (err != null) { sender.sendMessage(err); return true; }
                sender.sendMessage("Protected \"" + args[1] + "\": " + radius + " blocks around " + x + ", " + z + " in " + w
                    + ". " + core.botName() + " can't break, place or open containers there.");
                tellJuniper(core.areasJson());
                return true;
            }
            case "unprotect": {
                if (args.length < 2) { sender.sendMessage("Usage: /junie unprotect <name>"); return true; }
                sender.sendMessage(core.unprotect(args[1]) ? "Removed \"" + args[1] + "\"." : "No area called \"" + args[1] + "\".");
                tellJuniper(core.areasJson());
                return true;
            }
            case "areas": {
                if (core.areas().isEmpty()) sender.sendMessage("No protected areas yet. Stand in your base and use /junie protect base 32");
                for (Core.Area a : core.areas())
                    sender.sendMessage(a.name() + ": " + a.radius() + " blocks around " + a.x() + ", " + a.z() + " in " + a.world());
                sender.sendMessage(core.placedCount() + " blocks placed by players are protected from " + core.botName() + ".");
                return true;
            }
            case "practice": {
                if (practice == null) { sender.sendMessage("The practice world is off on this server."); return true; }
                if (args.length >= 2 && args[1].equalsIgnoreCase("end")) sender.sendMessage(practice.forceEnd());
                else sender.sendMessage(practice.active() ? "A practice run is going. /junie practice end puts " + core.botName() + "'s things back now."
                    : "No practice run. Start one on the Juniper server with: juniper practice");
                return true;
            }
            default:
                sender.sendMessage("/junie practice [end]  see or stop a practice run (his things go back)");
                sender.sendMessage("/junie protect <name> [radius]  protect the area around you from " + core.botName());
                sender.sendMessage("/junie unprotect <name>  remove a protected area");
                sender.sendMessage("/junie areas  list protected areas");
                return true;
        }
    }
}
