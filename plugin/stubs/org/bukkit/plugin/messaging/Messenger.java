package org.bukkit.plugin.messaging;
public interface Messenger {
    void registerOutgoingPluginChannel(org.bukkit.plugin.Plugin p, String channel);
    PluginMessageListenerRegistration registerIncomingPluginChannel(org.bukkit.plugin.Plugin p, String channel, PluginMessageListener listener);
}
