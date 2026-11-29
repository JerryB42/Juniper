package org.bukkit.entity;
public interface Player extends Entity, org.bukkit.command.CommandSender, org.bukkit.plugin.messaging.PluginMessageRecipient {
    org.bukkit.inventory.PlayerInventory getInventory();
    int getLevel(); void setLevel(int level);
    float getExp(); void setExp(float exp);
    double getHealth(); void setHealth(double health);
    int getFoodLevel(); void setFoodLevel(int food);
    float getSaturation(); void setSaturation(float value);
    void displayName(net.kyori.adventure.text.Component name);
    void kickPlayer(String message);
}
