// Original visualization palette, not Minecraft texture files. All block identities stay unchanged for export.
const dyes:Record<string,number>={white:0xe9e6dc,orange:0xe28b31,magenta:0xb950bb,light_blue:0x6da9db,yellow:0xe6d14c,lime:0x92c43b,pink:0xe18da9,gray:0x666a6b,light_gray:0xa7a7a0,cyan:0x369caa,purple:0x8850af,blue:0x3e5fbb,brown:0x855138,green:0x527a36,red:0xb34a39,black:0x313335};
export function blockColor(name:string):number {
 const n=name.toLowerCase().replace(/^minecraft:/,'');
 for(const dye of Object.keys(dyes).sort((a,b)=>b.length-a.length))if(n.startsWith(dye+'_')&&/wool|concrete|terracotta|glass|carpet|banner/.test(n))return dyes[dye];
 if(/^(end_stone|end_bricks)/.test(n))return 0xd6cf9a;if(/water/.test(n))return 0x437cb8;if(/lava/.test(n))return 0xe88330;if(/snow|ice/.test(n))return 0xd4e9ed;
 if(/spruce.*leaves|dark_oak.*leaves/.test(n))return 0x3c7139;if(/leaves|moss|vine|grass|fern/.test(n)&&!/path/.test(n))return 0x659c48;
 if(/(?:^|_)chest$|barrel|crafting_table|bookshelf|lectern/.test(n))return 0xa66b32;
 if(/nether_brick/.test(n))return 0x552b32;if(/purpur/.test(n))return 0xa886b5;if(/iron_block/.test(n))return 0xd9d9d7;
 if(/gold|yellow/.test(n))return 0xdcae45;if(/diamond|prismarine|emerald/.test(n))return 0x4eaf92;
 if(/sandstone|sand|birch/.test(n))return 0xcfb77e;if(/gravel/.test(n))return 0x9a9389;
 if(/cherry/.test(n))return 0xcf9e9d;if(/dark_oak|spruce/.test(n))return 0x6c4f31;
 if(/oak|planks|wood|log|bamboo/.test(n))return 0xa47b49;if(/soil|dirt|root|mud|path/.test(n))return 0x886346;
 if(/terracotta|copper|brick/.test(n)&&!/stone_brick/.test(n))return 0xb06d55;
 if(/deepslate|bedrock|obsidian|blackstone/.test(n))return 0x505254;
 if(/stone|ore|andesite|granite|diorite|quartz/.test(n))return /quartz|diorite/.test(n)?0xd4cbc0:0x87919b;
 if(/glass/.test(n))return 0x9fc8d2;if(/wool|concrete|flower/.test(n))return 0xa9acc3;return 0x83837d;
}
