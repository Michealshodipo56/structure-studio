# Continuous Bedrock seed map

## Research and decision

- [Bedrock 1.18.30 release notes](https://www.minecraft.net/en-us/article/minecraft-1-18-30-bedrock): modern seeds use signed 64-bit values and Java/Bedrock share broad world generation. Exact decorated terrain and prior-version transitions still vary.
- [Chunkbase seed map](https://www.chunkbase.com/apps/seed-map) documents a biome-based map, not an exact render of every block. This is why a seed viewer can navigate regions never visited by a player.
- [WKD World Explorer](https://wkd.gg/minecraft/world-explorer/) describes a two-stage architecture: Cubiomes biome overview with block-level generation at close zoom. Its private implementation and assets are not copied.
- [FragrantResult186/cubiomes-bedrock](https://github.com/FragrantResult186/cubiomes-bedrock), pinned at `b790b76f54fdd3afd1cb99674eb3fea1923a1bd7`, MIT, has version-specific Bedrock climate/biome generation through the 26.60 preview. This is usable locally as WebAssembly. Cubiomes's [upstream documentation](https://github.com/Cubitect/cubiomes) explicitly distinguishes biome generation from block-level world generation.

## Three rendering layers

1. An always-complete, zoom-dependent **seed overview** computed in a local Web Worker from the imported seed. Color and relief are estimates derived from the pinned biome and depth algorithms, not a generated block or tree inventory. Pan, zoom, and the World button sample the finite Bedrock world boundary with bounded raster memory. Old maps remain visible where they overlap the new view while higher-resolution data arrives. No seed is transmitted to the overview worker through a remote service.
2. Real native Bedrock surface samples refine a small, close-up viewport. Existing server limits remain; do not issue thousands of native chunk-generation requests at wide zoom.
3. Original saved block geometry is always the top layer. Actual native 3D checkout stays separate and uses the existing native engine for genuinely unstored blocks; saved or recognized metadata-bearing chunks are never silently replaced. The seed cannot restore custom player-built structures.

New modern infinite worlds with no stored terrain can still open at the spawn coordinates using their own valid level.dat. Missing or unsupported seeds do not produce fake terrain. Version changes, biome blending, flat presets, packs and experiments can differ from the overview; flat and legacy generators are excluded. All map math stays within a finite legal coordinate extent.

## Reproduction and verification

The 286 KiB compressed WASM is built from the pinned MIT fork and our small C wrapper using WASI SDK 27 (`scripts/build-seed-map.sh`). No proprietary Minecraft executable, textures or game files are shipped. The compiled module exports only the seed, sampling and output buffer functions; the worker rejects WASI filesystem operations.

On the development computer, 8,192 samples took ~75ms and 131,072 ~602ms. In two 2×2 Bedrock 26.60.6 regions (seed 12345), the overview matched 64/64 taiga samples and 63/64 ocean biome samples; the differing block was a submerged lush cave. Approximate heights had mean absolute errors of 1.23 and 2.05 blocks respectively. These are small test regions, not a global fidelity guarantee; the overview is explicitly an estimate.

## End support

The same pinned Bedrock fork models End island noise and the Bedrock-specific surface approximation. Studio samples this locally, with dark violet representing the actual expected void, rather than painting ocean or Overworld biomes in the End. Fine views sample estimated surface heights; distant views sample island noise with a bounded resolution. Seed-only worlds expose the End even when no End chunks have been saved. The Nether remains saved-data-only.

Native detail and checkout send a validated dimension ID (0 or 2) to the same isolated Bedrock engine. An entirely empty End chunk is accepted as void only after all 256 vertical columns have been checked by the native engine; unknown user-save data is never inferred as native void. End exports use dimension 2 records and Y 0–255. Native verification with seed 12345: the central island has end stone near Y65, chunk (20,20) is empty, and chunk (100,100) has outer island terrain. Actual saved blocks always take priority.

When an Overworld column has readable records but no non-air surface at a horizontal position, incomplete saved vertical coverage may expose the estimated seed background instead of an artificial dark-green rectangle. A fully stored empty column retains its empty color; corrupt data retains its warning color. This visualization never fills missing saved block records for export or reconstructs player modifications.
