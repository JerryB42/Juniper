package org.bukkit.plugin.java;
public abstract class JavaPlugin implements org.bukkit.plugin.Plugin {
    public JavaPlugin() {}
    public java.io.File getDataFolder() { throw new UnsupportedOperationException(); }
    public org.bukkit.Server getServer() { throw new UnsupportedOperationException(); }
    public java.util.logging.Logger getLogger() { throw new UnsupportedOperationException(); }
    public void onEnable() {}
    public void onDisable() {}
    public boolean onCommand(org.bukkit.command.CommandSender s, org.bukkit.command.Command c, String l, String[] a) { return false; }
}
