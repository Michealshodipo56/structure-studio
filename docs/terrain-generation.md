# Missing Bedrock terrain and generation strategy

World Explorer displays **stored terrain records**, not a complete seed-generated map. Bedrock may omit untouched chunks even when a player has visited them; a hole in a map is not proof that it has never been visited. Studio does not infer blocks from their surroundings. The 2D map colors stored terrain and distinguishes pending, unreadable and absent records. An extraction leaves missing block positions unset rather than interpreting them as air.

## Fill an area using Minecraft itself

The [Amulet Team Chunk Generator add-on](https://github.com/Amulet-Team/Chunk-Generator-Addon) generates and causes Minecraft to save rectangular regions. Its [maintainer-hosted MCPACK](https://raw.githubusercontent.com/Amulet-Team/Chunk-Generator-Addon/main/ChunkGenerator.mcpack) declares version 1.0.0 and stable script API dependencies available in [Bedrock 26.30](https://feedback.minecraft.net/hc/en-us/articles/46570672409997-Minecraft-Bedrock-Edition-26-30-Changelog-Chaos-Cubed). Confirm compatibility on a small test copy before using a valuable world.

1. Close Minecraft, back up the original world and create a separate working copy.
2. Open the downloaded pack in Minecraft. Enable cheats and activate Chunk Generator under the copy's Behavior Packs (achievements may be affected on the copy). Keep the world offline/private.
3. In the copy, enter `/chunk_generator:gui`; set minimum and maximum X/Z in the desired dimension, then Generate → Start. The generator's upper coordinates are exclusive; include the complete last chunk by rounding outward to the next 16-block boundary.
4. Start with a small area, inspect the results and wait until generation reports completion. Save and close the copy, then import it into Studio again. The add-on briefly changes and restores a block per loaded chunk to force a save. World ticks may still have side effects, which is why the original must remain untouched.

Never use a regeneration/delete operation on existing build chunks. The official [Bedrock Editor chunk-management tools](https://learn.microsoft.com/en-us/minecraft/creator/documents/bedrockeditor/editorchunkmanagement) can replace terrain; those are not an equivalent non-destructive workflow.

## Integrated generation (research; not implemented)

Use the official [Bedrock Dedicated Server](https://www.minecraft.net/en-us/download/server/bedrock) as a local companion, installed separately by the user. It can open a copy of an existing world on supported Windows or Ubuntu x64 systems. A script API behavior pack can load finite chunk areas using [TickingAreaManager](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/tickingareamanager?view=minecraft-bedrock-stable). Generate only missing areas requested by the user, force/verify the chunk save, compare the original saved records, and index generated records from the copy. Existing blocks remain authoritative. Preserve the signed 64-bit seed, generator settings, relevant game version, and packs. Show the selected finite extent, disk/time estimates, progress, cancellation and warnings. Infinite terrain cannot all be generated at once.

Use the same compatible Bedrock generator version when possible. Version changes and custom behavior packs can produce different terrain; never promise that modern procedural terrain exactly reproduces an older world. Do not bundle/rehost the proprietary BDS binary; refer the user to its official installation and [Minecraft EULA](https://www.minecraft.net/en-us/eula).

Alternatives: [Cubiomes Bedrock](https://github.com/Demeno/cubiomes-bedrock) does not provide complete exact block-level generation. [Helix Worldgen](https://github.com/helix-bedrock/worldgen) is promising but its [status](https://github.com/helix-bedrock/worldgen/blob/main/STATUS.md) identifies incomplete parity and its [license](https://github.com/helix-bedrock/worldgen/blob/main/LICENSE) is noncommercial. Do not present these as a complete, verified substitute for the official Bedrock engine, or export approximations as original saved blocks. Local generation preserves privacy and avoids ongoing server hosting charges, but consumes device CPU, time and storage. No local companion or actual user-world generation has been verified by Studio yet.
