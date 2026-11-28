package org.bukkit.block;
public interface Block {
    int getX(); int getY(); int getZ();
    org.bukkit.World getWorld();
    org.bukkit.Material getType();
    void setType(org.bukkit.Material type, boolean applyPhysics);
}
