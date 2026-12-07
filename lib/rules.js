export const unitPower = ({ elite, flagship }) => elite || flagship ? 1.5 : 1

export function moveOptions(board, units, owner) {
  return units.filter(unit => unit.owner === owner).map(unit => {
    const direct = board.ground[unit.at]
    const options = [{ action: 'hold' }, ...direct.map(to => ({ action: 'move', to }))]
    for (const target of units) {
      if (target.id === unit.id) continue
      const destinations = new Set([target.at, ...board.ground[target.at]])
      for (const to of direct) {
        if (destinations.has(to)) options.push({ action: 'support', unit: target.id, to })
      }
    }
    return { id: unit.id, at: unit.at, options }
  })
}

function leadingAttack(contest) {
  const highest = Math.max(...contest.map(attack => attack.strength))
  const leaders = contest.filter(attack => attack.strength === highest)
  return leaders.length === 1 ? leaders[0] : null
}

export function resolveMoves(board, units, orders, orbitalSupport = new Map(), landingOrders = new Map()) {
  const at = new Map(units.map(unit => [unit.at, unit]))
  const byId = new Map(units.map(unit => [unit.id, unit]))
  const attacks = new Map()
  const moving = new Map()
  function addAttack(attack) {
    const contest = attacks.get(attack.to) ?? []
    contest.push(attack)
    attacks.set(attack.to, contest)
  }
  for (const unit of units) {
    const order = orders[unit.id]
    if (order.action !== 'move') continue
    const attack = { unit, to: order.to, strength: unitPower(unit) + (orbitalSupport.get(unit.id) ?? 0) }
    moving.set(unit.id, attack)
    addAttack(attack)
  }
  for (const [ship, landing] of landingOrders) {
    // Landings require a vacant start-of-turn site, so they cannot cut support.
    if (!at.has(landing.to)) addAttack({ ship, to: landing.to, strength: unitPower(landing) })
  }

  const defense = new Map(units.map(unit => {
    const { action } = orders[unit.id]
    const support = action === 'move' ? 0 : orbitalSupport.get(unit.id) ?? 0
    const fortification = action === 'hold' && board.regions?.[unit.at]?.stronghold ? .5 : 0
    return [unit.id, unitPower(unit) + support + fortification]
  }))
  const cut = new Set()
  const protectedSupports = []

  function giveSupport(supporter, order) {
    const attack = moving.get(order.unit)
    const target = byId.get(order.unit)
    const strength = unitPower(supporter)
    if (attack?.to === order.to) attack.strength += strength
    else if (orders[target.id].action !== 'move' && target.at === order.to) {
      defense.set(target.id, defense.get(target.id) + strength)
    }
  }

  for (const supporter of units) {
    const order = orders[supporter.id]
    if (order.action !== 'support') continue
    const enemies = (attacks.get(supporter.at) ?? []).filter(attack => attack.unit.owner !== supporter.owner)
    if (enemies.some(attack => attack.unit.at !== order.to)) cut.add(supporter.id)
    else if (enemies.length) protectedSupports.push({ supporter, attacker: enemies[0] })
    else giveSupport(supporter, order)
  }

  // Protected support only backs attacks into regions whose occupants are
  // moving. All strengths for attacks on stationary supporters are settled.
  for (const { supporter, attacker } of protectedSupports) {
    if (attacker.strength > defense.get(supporter.id) && leadingAttack(attacks.get(supporter.at)) === attacker) {
      cut.add(supporter.id)
    } else {
      giveSupport(supporter, orders[supporter.id])
    }
  }

  const tied = new Set()
  const candidates = new Map()
  const landed = new Map()
  for (const [to, contest] of attacks) {
    const leader = leadingAttack(contest)
    if (!leader) tied.add(to)
    else if (leader.ship) landed.set(leader.ship, to)
    else candidates.set(leader.unit.id, leader)
  }

  // Start with every uncontested leader moving. Revoke blocked moves until
  // stable so occupants can vacate in chains and in cycles of three or more.
  const succeeds = new Set(candidates.keys())
  let changed
  do {
    changed = false
    for (const id of succeeds) {
      const { unit, to, strength } = candidates.get(id)
      const incumbent = at.get(to)
      if (!incumbent) continue
      const counter = moving.get(incumbent.id)
      const headToHead = counter?.to === unit.at
      const vacates = !headToHead && succeeds.has(incumbent.id)
      const overpowers = unit.owner !== incumbent.owner
        && strength > (headToHead ? counter.strength : defense.get(incumbent.id))
      if (vacates || overpowers) continue
      succeeds.delete(id)
      changed = true
    }
  } while (changed)

  const displaced = new Map()
  for (const id of succeeds) {
    const attack = moving.get(id)
    const incumbent = at.get(attack.to)
    if (incumbent && !succeeds.has(incumbent.id)) displaced.set(incumbent.id, attack.unit.at)
  }
  const survivors = units.filter(unit => !displaced.has(unit.id)).map(unit => (
    succeeds.has(unit.id) ? { ...unit, at: moving.get(unit.id).to } : unit
  ))
  const occupied = new Set([...survivors.map(unit => unit.at), ...landed.values()])
  const retreats = units.filter(unit => displaced.has(unit.id)).map(unit => ({
    unit,
    options: board.ground[unit.at].filter(to => (
      !occupied.has(to) && !tied.has(to) && to !== displaced.get(unit.id)
    )),
  }))
  const outcomes = units.map(unit => {
    const order = orders[unit.id]
    let result = 'held position'
    if (order.action === 'move') result = succeeds.has(unit.id) ? 'advanced' : 'blocked'
    if (order.action === 'support') {
      const target = byId.get(order.unit)
      if (cut.has(unit.id)) result = 'support cut'
      else if (moving.get(order.unit)?.to === order.to
        || (orders[target.id].action !== 'move' && target.at === order.to)) result = 'supported'
      else result = 'support unmatched'
    }
    return { unit, order, result, dislodged: displaced.has(unit.id) }
  })
  return { units: survivors, retreats, outcomes, landed }
}

export function resolveRetreats(units, awaiting, orders) {
  const counts = new Map()
  for (const to of Object.values(orders)) {
    if (to) counts.set(to, (counts.get(to) ?? 0) + 1)
  }
  const survivors = [...units]
  const outcomes = awaiting.map(({ unit }) => {
    const to = orders[unit.id]
    if (to && counts.get(to) === 1) {
      survivors.push({ ...unit, at: to })
      return { unit, to, result: 'retreated' }
    }
    return { unit, to: to ?? null, result: to ? 'retreat collision' : 'disbanded' }
  })
  return { units: survivors, outcomes }
}
