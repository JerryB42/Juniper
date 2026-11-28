package org.bukkit.inventory;
public interface PlayerInventory {
    ItemStack[] getContents();
    void setContents(ItemStack[] items);
    void clear();
    java.util.HashMap<Integer, ItemStack> addItem(ItemStack... items);
}
