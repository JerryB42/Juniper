package org.bukkit.entity;
public interface Entity {
    org.bukkit.Location getLocation();
    org.bukkit.World getWorld();
    boolean teleport(org.bukkit.Location location);
    void remove();
    void setFallDistance(float distance);
    void setFireTicks(int ticks);
    java.util.UUID getUniqueId();
}
