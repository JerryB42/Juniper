package org.bukkit;
public interface World {
    String getName();
    org.bukkit.block.Block getBlockAt(int x, int y, int z);
    <T> boolean setGameRule(GameRule<T> rule, T newValue);
    void setDifficulty(Difficulty difficulty);
    void setTime(long time);
    void setStorm(boolean storm);
    Location getSpawnLocation();
    java.util.List<org.bukkit.entity.Entity> getEntities();
    java.util.List<org.bukkit.entity.Player> getPlayers();
    org.bukkit.entity.Entity spawnEntity(Location loc, org.bukkit.entity.EntityType type);
}
