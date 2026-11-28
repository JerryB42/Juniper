package org.bukkit;
public interface Server {
    org.bukkit.plugin.PluginManager getPluginManager();
    org.bukkit.plugin.messaging.Messenger getMessenger();
    org.bukkit.entity.Player getPlayerExact(String name);
}
