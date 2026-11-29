package org.bukkit;
public interface Server {
    org.bukkit.plugin.PluginManager getPluginManager();
    org.bukkit.plugin.messaging.Messenger getMessenger();
    org.bukkit.entity.Player getPlayerExact(String name);
    World getWorld(String name);
    java.util.List<World> getWorlds();
    World createWorld(WorldCreator creator);
    boolean unloadWorld(World world, boolean save);
    org.bukkit.scheduler.BukkitScheduler getScheduler();
    java.util.Collection<? extends org.bukkit.entity.Player> getOnlinePlayers();
    void shutdown();
}
