const generatedBiomes = ['Oceanic', 'Volcanic', 'Glacial', 'Shattered', 'Jungle', 'Desert', 'Ecumenopolis', 'Fungal']

const palettes = {
  desert: { land: '#a58a68', blocked: '#592e32', water: '#592e32' },
  oceanic: { land: '#657c5e', blocked: '#393e48', water: '#233f54' },
  glacial: { land: '#81959f', blocked: '#3e4c5b', water: '#263e54' },
  volcanic: { land: '#785c54', blocked: '#492e33', water: '#2d3448' },
  jungle: { land: '#596e55', blocked: '#343e36', water: '#263e48' },
  ecumenopolis: { land: '#687684', blocked: '#353b45', water: '#243c4b' },
  shattered: { land: '#77727b', blocked: '#3d3744', water: '#2c3d50' },
  fungal: { land: '#766681', blocked: '#41384b', water: '#2f3c50' },
}
const moonColors = { land: '#85888b', blocked: '#42464b' }

export function planetBiome(planet, index) {
  return planet.biome || generatedBiomes[index % generatedBiomes.length]
}

export function biomeKey(biome = '') {
  const key = biome.trim().toLowerCase()
  return key === 'mushroom forests' || key === 'mushroom forests and crystal moon' ? 'fungal' : key
}

export function terrainColors(planet, biome) {
  const paletteKey = biomeKey(biome)
  const palette = Object.hasOwn(palettes, paletteKey) ? palettes[paletteKey] : palettes.shattered
  const moons = new Set(planet.bodies?.slice(1).map(body => body.id))

  return (hex, region, terrain) => {
    // Painted fords and basins use their original decoration only in their authored state.
    if (hex.color && region.terrain === terrain) return hex.color
    const moon = moons.has(hex.bodyId)
    const slot = moon ? (terrain === 'land' ? 'moonClear' : 'moonObstruct')
      : (terrain === 'land' ? 'planetClear' : 'planetObstruct')
    if (planet.hexPalette?.[slot]) return planet.hexPalette[slot]
    if (moon) return terrain === 'land' ? moonColors.land : moonColors.blocked
    if (terrain === 'ocean') return palette.water
    if (terrain !== 'land') return palette.blocked
    return region.special?.type === 'tidalBasin' || region.special?.type === 'ford' ? '#677a63' : palette.land
  }
}
