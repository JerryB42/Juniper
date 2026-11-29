package org.bukkit.scheduler;
public interface BukkitScheduler { BukkitTask runTask(org.bukkit.plugin.Plugin plugin, Runnable task); BukkitTask runTaskLater(org.bukkit.plugin.Plugin plugin, Runnable task, long delayTicks); }
