# Native Bedrock terrain preview
The optional same-origin map service accepts only a seed and bounded Overworld coordinates (no uploaded save, commands, or file paths). It samples the official Bedrock Dedicated Server 1.26.60.6 engine in a disposable world, using its script API. The official archive is downloaded on demand and SHA-256 pinned; no Minecraft assets or executable are distributed in this repository. Saved chunks always take precedence. Generated surface samples are display-only and are not included in structure exports. Older generation versions, flat worlds, behavior packs and experimental settings are not supported. Seed zero is currently excluded because the dedicated server may interpret it as random.
 
The preview must be smoke-tested on the target host before enabling production with STUDIO_NATIVE_GENERATION=1. Native x86-64 Linux process execution, UDP sockets, approximately 450+ MiB memory and at least 400 MiB writable temporary space are needed. No paid hosting or manual Minecraft installation is necessary for the user. Production requires host-level quota/rate limits if broadly exposed; in-process rate limits are not a global usage cap. Failed generation never replaces saved terrain.
 
Local smoke test (using a trusted extracted official release):
```sh
STUDIO_BDS_DIR=/path/to/bedrock npm run dev
curl -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' -d '{"seed":"42","version":"1.26.60.6","x":101,"z":101,"w":2,"d":2,"n":4}' http://localhost:3000/api/terrain
```
