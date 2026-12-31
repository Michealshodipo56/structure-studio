// Studio wrapper for FragrantResult186/cubiomes-bedrock (MIT).
#include <stdint.h>
#include <stddef.h>
#include <math.h>
#include "biomenoise.h"
#include "biomes.h"

#define MAX_CELLS (512*512)
static BiomeNoise noise;
static int active_version;
static int16_t heights[MAX_CELLS];
static uint8_t biomes[MAX_CELLS];

int studio_seed(uint32_t low, uint32_t high, int version) {
    static const int versions[] = {MC_1_18, MC_1_19, MC_1_20, MC_1_21, MC_1_21_50,
        MC_1_21_60, MC_26_20, MC_26_30, MC_26_40, MC_26_50, MC_26_60};
    if (version < 0 || version >= (int)(sizeof(versions)/sizeof(*versions))) return 0;
    active_version = versions[version];
    initBiomeNoise(&noise, active_version);
    setBiomeSeed(&noise, ((uint64_t)high<<32)|low, 0);
    return 1;
}
uintptr_t studio_biomes(void) { return (uintptr_t)biomes; }
uintptr_t studio_heights(void) { return (uintptr_t)heights; }

// Sample the real Bedrock fork's climate at each spatial coordinate. The
// depth spline is an estimated land surface, not the actual block generator.
// Use surface-level climate for biome identity and never invent 3D blocks.
int studio_sample(int x4, int z4, int w, int h, int step4) {
    if (!active_version || w<1 || h<1 || w>512 || h>512 || step4<1 ||
        step4>15000000 || (int64_t)x4+(int64_t)step4*(w-1)>7500000 ||
        (int64_t)z4+(int64_t)step4*(h-1)>7500000 || x4< -7500000 || z4< -7500000) return 0;
    uint64_t hint=0;
    for (int z=0;z<h;z++) for (int x=0;x<w;x++) {
        int64_t np[6];
        sampleBiomeNoise(&noise,np,x4+x*step4,0,z4+z*step4,NULL,SAMPLE_NO_BIOME);
        int surface=(int)(np[NP_DEPTH]/76.0);
        if(surface < -64)surface=-64;if(surface>319)surface=319;
        const int y = surface < 63 ? 16 : (surface/4);
        np[NP_DEPTH] -= (int64_t)((y*4)*10000.0/128.0);
        int b=climateToBiome(active_version,(const uint64_t*)np,&hint);
        const int i=z*w+x;
        biomes[i]=b>=0&&b<256?(uint8_t)b:255;heights[i]=(int16_t)surface;
    }
    return w*h;
}
