# Native Bedrock terrain preview
The optional same-origin map service accepts only a seed and bounded Overworld coordinates (no uploaded save, commands, or file paths). It samples the official Bedrock Dedicated Server 1.26.60.6 engine in a disposable world, using its script API. The official archive is downloaded on demand and SHA-256 pinned; no Minecraft assets or executable are distributed in this repository. Saved chunks always take precedence. Surface samples are display-only, but the native blocks mode can generate and save actual palette subchunks into a disposable seed world, then read them after the engine closes. 3D checkout labels these generated columns and allows an explicitly labeled generated-terrain export. Older generation versions, behavior packs and experiments may differ from vanilla 26.60; flat worlds are not supported. No original player data or files are transferred. Generated block entities and mobs are not exported. Seed zero is currently excluded because the dedicated server may interpret it as random.
 
The preview must be smoke-tested on the target host before enabling production with STUDIO_NATIVE_GENERATION=1. Native x86-64 Linux process execution, UDP sockets, approximately 450+ MiB memory and at least 400 MiB writable temporary space are needed. No paid hosting or manual Minecraft installation is necessary for the user. Production requires host-level quota/rate limits if broadly exposed; in-process rate limits are not a global usage cap. Failed generation never replaces saved terrain.
 
Local smoke test (using a trusted extracted official release):
```sh
STUDIO_BDS_DIR=/path/to/bedrock npm run dev
curl -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' -d '{"seed":"42","version":"1.26.60.6","x":101,"z":101,"w":2,"d":2,"n":4}' http://localhost:3000/api/terrain
```

## Native block capture

POST the same request with `"kind":"blocks"`, `n:4`, and width/depth at most 4 chunks. The engine loads the area, dirties/restores one ordinary bottom block per requested chunk in the disposable world so Minecraft persists untouched chunks, and stops cleanly. Studio parses the actual LevelDB palette subchunks and validates coordinates, compression, completeness and payload size. No generated data is treated as existing player-built geometry. Checkout skips recognized saved/metadata-only records and supports up to 64 missing columns per selection on this hosting tier. Existing saved-only large selections are unchanged.
