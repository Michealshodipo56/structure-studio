# Minecraft Structure Studio

[Open the studio](https://mcstructurestudio.vercel.app)

Open a supported Minecraft Bedrock world on your device, find a build on a top-down map, and save a rectangular selection as a **.mcstructure**. No account, server upload, or Oracle service is required. Use the same app to preview a structure or convert supported structure files.

## Explore and extract

1. Choose **World Explorer** → **Import world**. The Studio import dialog accepts a dragged Bedrock world folder containing its `db` directory, or a .mcworld / ZIP archive. Where supported, **Browse folder** requests read-only directory access from the browser; native permissions cannot be restyled. Review the name and database size, then choose **Open world**. On mobile, use the archive picker. No files are uploaded to a server.
2. Import opens a dedicated 2D overhead map. Choose the dimension, use **Pan** or two-finger trackpad scrolling to move; pinch or Ctrl + wheel (or +/− buttons) to zoom, and **Fit** for the complete saved footprint. Large worlds open around a dense saved district rather than fitting the entire world. Choose **Select**, drag a rectangle or tap two opposing corners. Drag any corner handle to refine the rectangle; **Bounds** provides exact X, Z and inclusive Y coordinates and folder re-import.
3. Click **Checkout** to move from the 2D map to an independent 3D scene. Oversized rectangles open a section picker so each saved section can be inspected and exported in native-size pieces with its original world coordinates. Orbit, zoom and pan, then adjust top and bottom within the original extracted height range using the height controls. Return to **2D map** to expand the selection or edit exact Y bounds.
4. **Save .mcstructure** re-extracts the cropped world bounds and reopens the exported file to check dimensions before downloading. The 2D selection is retained when returning to the map. Live Minecraft import depends on your game version and platform.

The **Structure Viewer** independently opens saved structures in an orbitable 3D scene. The **Format Converter** independently opens a source file, shows its size, and exports the chosen Bedrock, portable JSON or basic Java format.

The map shows stored terrain, not chunks absent from the world export. Bedrock can omit untouched terrain even after visiting it. See [missing terrain and safe region generation](docs/terrain-generation.md) for the practical copy-world add-on workflow and research for native generation. It uses highest saved non-air blocks, original simplified voxel colors and procedural surface materials (not the official game textures), north-up negative Z, and does not load Minecraft textures. Missing positions in an extraction remain unset, so they do not clear the destination. The extraction preserves saved block states and the second block layer, plus readable block entities within the selection (for example, container inventories). It does **not** extract mobs, players, scheduled ticks, or biome data from world databases. Open a stable export after leaving the game; do not try to read an in-use database.

## Viewer and converter

| Format | Import | Export | Scope |
| --- | --- | --- | --- |
| Bedrock `.mcstructure` | Yes | Yes | Formats 1 and 2, little-endian NBT (including v2 zlib structure payloads); optional whole-file gzip on import. Original structures are downloaded as native NBT without rebuilding their entity or palette tags. |
| Structure Studio portable `.json` | Yes | Yes | A JSON envelope around original/native Bedrock NBT. This is a lossless archive, not a game format. |
| Java Edition structure `.nbt` | Basic | Basic | Single-palette templates containing a conservative set of shared blocks. Writes gzip Java 1.20.1 template NBT. Unsupported states, alternate palettes and entity data are rejected rather than silently dropped. No Java-world support. |

Open **Structure Viewer** for dimensions, orbit/pan/zoom and layer slicing. Open **Format Converter** to select an output. The 3D preview uses approximate block geometry and colors; it does not reproduce stairs, fluids, entities or custom resource packs with in-game fidelity. WebGL is required for 3D only.

## Data and limits

- Reads the active LevelDB manifest, active SSTables, and applicable write journals. Resolves values by sequence and honors deletes. Supports ordinary entries, Snappy, zlib, and Bedrock raw deflate.
- Modern disk-paletted Bedrock subchunks v1, v8 and v9; no legacy numeric terrain decoding. Malformed or unsupported subchunks are reported and left out of partial maps.
- Archive cap 2 GiB (no ZIP64, multi-part archives or encryption). Database cap 4 GiB, 128 MiB per individual database file, 2 million terrain subchunks, 200,000 mapped chunk columns. For large saves, folder import is preferred: only active tables and journals are scanned, with local byte ranges indexed instead of retaining terrain payloads. The map opens after indexing, without a separate whole-world surface-decoding pass. At overview zoom, real sampled surface colors load progressively for saved chunks; zoom in for full block detail around the camera. Dark areas indicate absent stored block records, not necessarily places you have never visited. Checkout reads only the selected columns and heights, using a bounded 32 MiB decoded-block cache. Archive imports cache at most one expanded database file. The original save must remain unchanged during editing. Large saves may take time to index; available browser memory still matters. The import dialog reports progress and allows cancellation without changing the source world. Template import cap 32 MiB and 524,288 positions. Individual extraction cap 64 × 256 × 64 with 524,288 positions at most; large selections can be partitioned into a maximum of 4,096 saved sections. This is a bounded creator tool, not a full-world editor.
- No world data is uploaded or modified. User downloads are generated in the browser. ZIP, SST and WAL checksums are validated.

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
