package org.bukkit;
public enum Material {
    STONE, AIR, GRASS_BLOCK, DIRT, BEDROCK;
    public static Material matchMaterial(String name) { return null; }
    public boolean isBlock() { return true; }
    public boolean isItem() { return true; }
}
