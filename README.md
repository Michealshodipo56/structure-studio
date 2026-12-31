# Minecraft Structure Studio

[Open the studio](https://mcstructurestudio.vercel.app)

Open a supported Minecraft Bedrock world on your device, find a build on a top-down map, and save a rectangular selection as a **.mcstructure**. No account, server upload, or Oracle service is required. Use the same app to preview a structure or convert supported structure files.

## Explore and extract

1. Choose **World Explorer** → **Import world**. The Studio import dialog accepts a dragged Bedrock world folder containing its `db` directory, or a .mcworld / ZIP archive. Where supported, **Browse folder** requests read-only directory access from the browser; native permissions cannot be restyled. Review the name and database size, then choose **Open world**. On mobile, use the archive picker. No files are uploaded to a server.
2. Import opens a dedicated 2D overhead map. Choose the dimension, use **Pan** or two-finger trackpad scrolling to move; pinch or Ctrl + wheel (or +/− buttons) to zoom, and **Fit** for the complete saved footprint. Large worlds open around a dense saved district rather than fitting the entire world. Choose **Select**, drag a rectangle or tap two opposing corners. Drag any corner handle to refine the rectangle; **Bounds** provides exact X, Z and inclusive Y coordinates and folder re-import.
3. Click **Checkout** to move from the 2D map to an independent 3D scene. The whole selected region opens directly with an adaptive voxel preview, even when it is larger than one export file. A visible outline and progress indicate unprocessed data; an early saved-terrain preview can update while remaining records load. Orbit, zoom and pan, then adjust top and bottom using height controls. For a larger area, inspect any exact export section in 3D, or switch back to the whole-region overview. Return to **2D map** to expand the selection or edit exact Y bounds.
4. **Save .mcstructure** re-extracts the selected exact cropped bounds and reopens the exported file to verify dimensions and origin. For large selections, choose an individual part, download a layout manifest, or save all parts sequentially to a fresh local folder in browsers supporting the directory picker. Each file retains its world coordinates; the manifest records saved, failed and pending pieces. The 2D selection is retained when returning to the map. Live Minecraft import depends on your game version and platform.

The **Structure Viewer** independently opens saved structures in an orbitable 3D scene. The **Format Converter** independently opens a source file, shows its size, and exports the chosen Bedrock, portable JSON or basic Java format.

The map layers saved terrain over a seed estimate; missing user-built blocks cannot be reconstructed. Bedrock can omit untouched terrain even after visiting it. See [integrated terrain generation](docs/terrain-generation.md) for the direct seed-overlay architecture. World imports now recover the seed, world name and version from the selected save’s own level.dat; Studio immediately renders a continuous local seed overview using the pinned Bedrock Cubiomes WebAssembly engine, even for completely unexplored worlds. The End has its own island-and-void overview, including before visiting it; the Nether remains saved-terrain-only. Actual native surface detail refines the map on close zoom; checkout can also generate actual native blocks in unexplored regions (up to 64 missing columns per selection). Generated terrain is identified separately; existing columns and recognizable saved metadata are never overwritten. It uses highest saved non-air blocks, original simplified voxel colors and procedural surface materials (not the official game textures), north-up negative Z, and does not load Minecraft textures. Missing positions in an extraction remain unset, so they do not clear the destination. The extraction preserves saved block states and the second block layer, plus readable block entities within the selection (for example, container inventories). It does **not** extract mobs, players, scheduled ticks, or biome data from world databases. Open a stable export after leaving the game; do not try to read an in-use database.

## Viewer and converter

| Format | Import | Export | Scope |
| --- | --- | --- | --- |
| Bedrock `.mcstructure` | Yes | Yes | Formats 1 and 2, little-endian NBT (including v2 zlib structure payloads); optional whole-file gzip on import. Original structures are downloaded as native NBT without rebuilding their entity or palette tags. |
| Structure Studio portable `.json` | Yes | Yes | A JSON envelope around original/native Bedrock NBT. This is a lossless archive, not a game format. |
| Java Edition structure `.nbt` | Basic | Basic | Single-palette templates containing a conservative set of shared blocks. Writes gzip Java 1.20.1 template NBT. Unsupported states, alternate palettes and entity data are rejected rather than silently dropped. No Java-world support. |

Open **Structure Viewer** for dimensions, orbit/pan/zoom and layer slicing. Open **Format Converter** to select an output. The 3D preview uses actual saved block positions and states with original simplified surface colors, exposed-face meshes and common slab, stair, fence, pane and other partial-block geometries. Large previews use sparse, exact one-block tiles. If a selection exceeds the device memory or geometry budget, inspect an exact export part rather than showing a simplified build. Approximate geometry, custom resource packs, entities and fluid rendering are not identical to Minecraft. Export data is independent of visual detail. WebGL is required for 3D only.

## Data and limits

- Reads the active LevelDB manifest, active SSTables, and applicable write journals. Resolves values by sequence and honors deletes. Supports ordinary entries, Snappy, zlib, and Bedrock raw deflate.
- Modern disk-paletted Bedrock subchunks v1, v8 and v9; no legacy numeric terrain decoding. Malformed or unsupported subchunks are reported and left out of partial maps.
- Archive cap 2 GiB (no ZIP64, multi-part archives or encryption). Database cap 4 GiB, 128 MiB per individual database file, 2 million terrain subchunks, 200,000 mapped chunk columns. For large saves, folder import is preferred: only active tables and journals are scanned, with local byte ranges indexed instead of retaining terrain payloads. The map opens after indexing, without a separate whole-world surface-decoding pass. At overview zoom, real sampled surface colors load progressively for saved chunks; zoom in for full block detail around the camera. Dark areas indicate absent stored block records, not necessarily places you have never visited. Checkout reads only the selected columns and heights, using a bounded 32 MiB decoded-block cache. Archive imports cache at most one expanded database file. The original save must remain unchanged during editing. Large saves may take time to index; available browser memory still matters. The import dialog reports progress and allows cancellation without changing the source world. Template import cap 32 MiB and 524,288 positions. Individual extraction cap 64 × 256 × 64 with 524,288 positions at most, a conservative Studio file/runtime budget. [Minecraft's structure block guide](https://learn.microsoft.com/en-us/minecraft/creator/documents/structureblockstutorial?view=minecraft-bedrock-stable) also constrains native structure dimensions. Larger selected regions use exact sparse tiles within the rendering budget and can be exported as separately sized exact sections. Large exports consume local time and disk space; source files remain untouched. This is a bounded creator tool, not a full-world editor.
- No world files are uploaded or modified. The seed overview is computed locally. Only native detail or 3D generation sends the seed and requested coordinates to Studio's own terrain endpoint. User downloads are generated in the browser. ZIP, SST and WAL checksums are validated.

## Run and verify

Use Node.js 22.

```sh
npm install
npm test
npm run typecheck
npm run build
npm run dev
```

Visit http://localhost:3000. The tests construct synthetic Bedrock databases and cover ZIP/folder import, signed chunk positions, active table selection, latest write/delete ordering, typed NBT retention, and Java/Bedrock export round trips. For independent real-world checks, use [Kirbycope’s one-chunk Bedrock world](https://github.com/kirbycope/one-chunk-bedrock) and [Mojang’s GameTest structures](https://github.com/microsoft/minecraft-gametests). Fixtures from those projects are not bundled.

Format references: [Google LevelDB table and log formats](https://github.com/google/leveldb/tree/main/doc), [Mojang LevelDB fork](https://github.com/Mojang/leveldb-mcpe), and [Bedrock structure data model](https://wiki.bedrock.dev/nbt/mcstructure).

## License

No license is granted by the repository at present. Minecraft is a trademark of its respective owner; this app is not affiliated with Mojang or Microsoft.

[Seed-map research and architecture](docs/seed-map-research.md)

### Recovering a 3D preview

The 3D renderer is isolated from the selection and export controls. On graphics context loss the editor retries once in safe mode (lower display resolution and simpler graphics settings, without changing block resolution). If the preview still cannot load, use the recovery controls to retry or return to the workspace; exact downloads don't depend on WebGL. If a deployment has replaced a lazy-loaded viewer asset, preserve the selection/export first, then refresh and reopen the original world. Studio never changes the uploaded save.
