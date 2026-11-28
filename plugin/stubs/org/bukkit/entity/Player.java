package org.bukkit.entity;
public interface Player extends org.bukkit.command.CommandSender, org.bukkit.plugin.messaging.PluginMessageRecipient {
    org.bukkit.Location getLocation();
}
