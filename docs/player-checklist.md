# What a normal player does, and what Juniper can do

Minecraft Java 1.21.6, survival. The list follows the game's advancements (Story, Nether, The End, Adventure, Husbandry) plus the everyday things players do that no advancement covers. Juniper always picks what he does; each line only says whether he knows how.

- ✅ he can do it with his own commands
- 🟡 only by writing his own code on the spot (`!newAction`), so it often fails
- ❌ not yet
- The letter is the release that adds it.

## Getting started

| What | Now | Release |
|---|---|---|
| Chop trees, gather dirt, stone, sand | ✅ `!collectBlocks` | |
| Craft tools, weapons, armor, blocks, food | ✅ `!craftRecipe` (any recipe, with a crafting plan) | |
| Smelt ore, cook food, make glass, charcoal, bricks | ✅ `!smeltItem` | |
| Eat, equip armor and tools, drop items | ✅ `!consume`, `!equip`, `!discard` | |
| Chests: store, take, remember what is where | ✅ `!putInChest`, `!takeFromChest`, `!myChests` | |
| Sleep in a bed, skip the night, home and respawn | ✅ bedtime, `!goToBed`, `!setHome` | |
| Torches in dark places | ✅ his torch mode | |
| Pick up drops | ✅ | |
| Doors, buttons, levers | ✅ `!useOn`, doors while walking | |
| Signs with his own words | ✅ `!placeSign` | B |
| Clean up blocks he placed to climb or cross gaps | ✅ automatic, `!cleanUpScaffold` | B |
| Learn rules Kai teaches him | ✅ `!learnRule`, `/lessons` | B |
| Take a picture and send it to Kai | ✅ `!sendScreenshot`, `/screenshot` | B |

## Building

| What | Now | Release |
|---|---|---|
| Plan and build houses and builds properly | ✅ `!buildBlueprint` (Claude plans, he places every block) | |
| Look at his build and fix what looks off | ✅ build review | B |
| Build from schematic files | ✅ `!buildSchematic` | |
| Ideas from real builds on the web | ✅ build research | |

## Mining and fighting

| What | Now | Release |
|---|---|---|
| Mine ore with the right pickaxe | ✅ `!collectBlocks` | |
| Remember where ore, caves and portals are | ✅ map memory | B |
| Fight with a sword, defend himself, run from danger | ✅ his self-defense and cowardice modes | |
| Branch mining at diamond level, safely (torches, no digging straight down, water bucket for lava) | ✅ `!branchMine`, `!leaveMine`: stairs down, stops at lava, water, holes, hurt or hungry; remembers his mines | F |
| Block with a shield | ✅ raises it for arrows, fireballs and hissing creepers | F |
| Bow and crossbow, arrows, picking targets | ✅ `!shootAt`, aims for the drop, never at pets, players or villagers | F |
| Put out fire and cross lava with a water bucket, MLG landing | ✅ water landing on long falls; fire and lava from Mindcraft's self-preservation | F |
| Wear the best armor he has without being told | ✅ checks every 15 s when idle, gold in the Nether, shield in the off hand | F |

## Farming and food

| What | Now | Release |
|---|---|---|
| Till, plant and harvest wheat, carrots, potatoes, beetroot | ✅ `!makeFarm`, `!tendFarm` | C |
| Replant, bone meal, a small farm by home with water | ✅ `!tendFarm(true)` uses bone meal | C |
| Sugar cane, pumpkins, melons, berries, saplings, cactus | ✅ `!plant`, `!harvest` (cocoa not yet) | C |
| Cook and keep a stock of food | 🟡 he cooks with the furnace; `!packForTrip` reminds him when food is low | C |
| Fishing with a rod | ✅ `!goFishing` | D |
| Cake, cookies, pies, stews | 🟡 `!craftRecipe` if he has the parts | C |
| Honey and honeycomb (campfire under the nest) | ✅ `!collectHoney` (puts a campfire under first, never takes honey without one) | J |

## Animals

| What | Now | Release |
|---|---|---|
| Hunt for food and leather | ✅ his hunting mode, never in his pen or around home | D |
| Breed cows, sheep, pigs, chickens; build pens; use leads | ✅ `!breedAnimals`, `!buildPen`, `!bringToPen` | D |
| Shear sheep, milk cows, collect eggs | ✅ `!shearSheep`, `!milkCow`, eggs with `!pickupItems` | D |
| Tame wolves and cats, have them sit at home | ✅ `!tameAnimal`, `!petsSit` | D |
| Tame, saddle and ride a horse; wolf armor | 🟡 tames and saddles (`!tameAnimal("horse")`, `!saddleHorse`) and leads it; riding where he wants needs steering his body cannot do yet; wolf armor ✅ `!armorWolf` | D / L |
| Armadillo scutes, axolotls in a bucket, frogs | ✅ `!brushArmadillo`, `!catchAxolotl`; frogs 🟡 (`!breedAnimals` if he has slimeballs) | L |
| Happy ghast (raise one, ride it with a harness) | 🟡 `!harnessHappyGhast` puts the harness on; flying it needs steering his body can't do yet | L |

## Exploring and adventures

| What | Now | Release |
|---|---|---|
| Walk to places, follow players, go back to saved spots | ✅ | |
| Choose and pack for a trip (food, torches, bed), come home or sleep out | ✅ `!packForTrip`, `!startTrip`, `!endTrip`, sleeps out on his own bed, `!packUpBed` | C |
| Explore caves, find villages, ruins, shipwrecks, temples, loot chests | ✅ `!explore` stops at what he finds; `!lootChest` (never near home or with another player around). Shipwrecks are not spotted on their own yet | C |
| Boats | ❌ his body (Mineflayer) cannot steer a boat yet, so he swims or bridges | later |
| Maps and compass, recovery compass, lodestone | ✅ `!makeMap`, `!setLodestone`; a recovery compass with `!craftRecipe`; hanging a map in a frame 🟡 | J |
| Archaeology: brushes, suspicious sand, decorated pots | ✅ `!brushSuspicious` (sand and gravel); pots with `!craftRecipe` from sherds | J |
| Trial chambers: trial keys, vaults, the breeze, mace | ✅ `!goToTrialChamber`, `!raidTrialChamber` (beats the waves, takes the keys, opens the vaults), `!openVaults`; the mace with `!craftRecipe` | G |

## Villages and trading

| What | Now | Release |
|---|---|---|
| See and make villager trades | ✅ `!showVillagerTrades`, `!tradeWithVillager` | |
| Give villagers jobs with work stations, librarians for books | ✅ `!giveVillagerJob`, `!findLibrarianBook` (swaps the lectern only for a new librarian nobody has traded with) | H |
| Protect a village, iron golems, raids, Hero of the Village | ✅ `!buildIronGolem`, `!defendVillage` (raiders only, stops when hurt) | H |
| Cure a zombie villager | ✅ `!cureZombieVillager` (weakness splash, golden apple, keeps it out of the sun, never hits it) | H |

## Enchanting and brewing

| What | Now | Release |
|---|---|---|
| Enchanting table with bookshelves, lapis, levels | ✅ `!enchantItem` | E |
| Anvil: combine, repair, rename, books | ✅ `!useAnvil` | E |
| Grindstone | ✅ `!useGrindstone` | E |
| Brewing: blaze powder, nether wart, potions he needs | ✅ `!brewPotion` (15 potions, longer, stronger, splash) | E |
| Gather experience on purpose | ✅ `!gatherXP` mines the ores that give XP (coal, lapis, redstone, quartz, diamond, emerald); mob farms not yet | K |

## The Nether

| What | Now | Release |
|---|---|---|
| Get obsidian, build and light a portal | ✅ `!buildNetherPortal`, `!lightPortal` | E |
| Short, safe Nether trips (gold armor for piglins, fire resistance, blocks) | ✅ `!enterPortal`, `!goHomeThroughPortal`, remembers both portals, never sleeps there | E |
| Fortress: blaze rods, nether wart, wither skeletons | ✅ `!findFortress`, `!getBlazeRods` (bow for far blazes), `!harvestNetherWart` (plants some back), `!huntWitherSkeletons` | G |
| Bastions, piglin bartering with gold | Bartering ✅ `!barterWithPiglins`; bastions 🟡 he can `!lootChest` there, but piglins get angry when a chest is opened, and he doesn't plan a bastion raid yet | E / G |
| Ancient debris, netherite, smithing table upgrades, armor trims | ✅ `!mineAncientDebris` (y 15, stops at lava), `!makeNetherite`, `!upgradeToNetherite`, `!trimArmor`, `!copyTemplate` | G |
| Striders over lava | ❌ his body can't steer a ridden mob yet (same as boats and horses), so he bridges | later |

## The End

| What | Now | Release |
|---|---|---|
| Eyes of ender, find the stronghold | ✅ `!findStronghold` (throws eyes, walks where they point, digs down where they sink) | I |
| Fill the end portal, fight the Ender Dragon | ✅ `!fillEndPortal`, `!enterEnd` (refuses until he has armor, a sword, a bow, arrows, blocks and food), `!fightDragon` (arrows for the crystals, sword when it perches, backs off when hurt); crystals in iron cages he skips and tells you | I |
| End cities, shulker boxes, elytra, fireworks | ✅ `!leaveEnd`, `!useEndGateway`, `!findEndCity`, `!lootEndCity` (shulkers, chests, the elytra in the ship), `!packShulkerBox`; flying with the elytra 🟡 | I |

## Home life and decoration

| What | Now | Release |
|---|---|---|
| Item frames, armor stands, flower pots, lanterns, carpets, beds in colors | 🟡 as blocks in builds, crafted with `!craftRecipe` | J |
| Banners and their patterns | 🟡 plain and dyed banners with `!craftRecipe`; patterns on a loom not yet | J |
| Jukebox and music discs | ✅ `!playMusic` | J |
| Dye things, wool colors | ✅ `!dyeSheep`, dyed blocks with `!craftRecipe` | J |
| Bookshelves, lecterns, writing in books | ✅ `!writeBook` (writes, signs, sets it open on a lectern); bookshelves with `!craftRecipe` | J |

## Getting around and redstone

| What | Now | Release |
|---|---|---|
| Minecarts and rails | ✅ `!layRails` (powered rails with redstone torches), `!rideMinecart`; turning corners on rails 🟡 | K |
| Pressure plates, simple redstone doors and lamps | ✅ `!addDoorPlate`, `!buildLamp` | K |
| Simple farms: auto sugar cane, chickens, a crafter | 🟡 `!plantSugarCane`, `!harvestSugarCane` (leaves the bottom piece); chickens with `!breedAnimals`; fully automatic farms not yet | K |
| Nether highway to travel far | ✅ `!travelByNether` (walks an eighth of the way in the Nether and comes out through a portal he has, or builds one) | K |

## Late game

| What | Now | Release |
|---|---|---|
| Summon and beat the Wither, beacon | ✅ `!summonWither`, `!fightWither` (only in the Nether or the End, far from home, his portals and your protected areas), `!buildBeacon` | L |
| Conduit, trident, totem of undying | ✅ `!huntDrowned` for a trident, `!holdTotem` (he holds one in big fights by himself); conduit 🟡 with `!craftRecipe`, no underwater base yet | L |

## Release order

All releases, B through L, are in. In order: **B** (learning features, rules from Kai, scaffold cleanup, signs), **C** (adventures, exploring, boats, farming), **D** (animals, fishing, horses), **E** (enchanting, anvil, grindstone, brewing, Nether portal and safe trips).

then, in the order of his long road (wood, stone, iron, diamonds, Nether, netherite, enchanting, End, dragon):

- **F** Diamonds the safe way: branch mining, shield, bow and crossbow, water bucket tricks, best armor on.
- **G** Deeper Nether: fortresses, bastions, bartering, ancient debris, netherite and smithing; trial chambers.
- **H** Villages: jobs, librarians for enchanted books, golems, raids, curing.
- **I** The End: stronghold, the Ender Dragon, End cities, elytra, shulker boxes.
- **J** Home life: decorations, banners, music, maps and compass, archaeology, books.
- **K** Getting around and redstone: rails, simple redstone, simple farms, Nether travel.
- **L** Late game: the Wither, beacon, conduit, trident, totems, happy ghast.
