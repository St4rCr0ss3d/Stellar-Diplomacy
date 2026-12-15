const headings = {
  decree: 'Opening decree', preferences: 'Rank your starting planets', claim: 'Choose a starting metropolis',
  deployment: 'Place your fleet', orders: 'Military orders', sanction: 'Imperial order', briefings: 'Brief your admirals',
  supply: 'Army supply', retreats: 'Retreat orders',
}

function shipLabel(id, flagship) {
  return (flagship ? 'Flagship ' : 'Starship ') + id.split('-S').at(-1)
}

function element(tag, text) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  return node
}

function select(parent, label, choices) {
  const field = element('label', label)
  const control = element('select')
  for (const [value, text] of choices) control.add(new Option(text, value))
  field.append(control)
  parent.append(field)
  return control
}

function textArea(parent, label, max, required = true) {
  const field = element('label', label)
  const input = element('textarea')
  input.required = required
  input.maxLength = max
  input.rows = 2
  field.append(input)
  parent.append(field)
  return input
}

export function showDecision(task, sendMessage) {
  const { view } = task
  const box = element('fieldset')
  box.className = 'order-task'
  box.append(element('legend', [view.planet?.name, headings[view.stage]].filter(Boolean).join(' · ')))
  const planets = new Map((view.planets ?? []).map(planet => [planet.id, planet.name]))
  const regions = new Map((view.regions ?? []).map(region => [region.id, region.name]))
  const orbitalBlocked = new Set((view.regions ?? []).filter(region => region.orbitalBlocked).map(region => region.id))
  const armies = new Map((view.armies ?? []).map(unit => [unit.id, unit]))
  const flagships = new Set(view.flagships)
  const faction = id => view.seats.find(seat => seat.id === id)?.name ?? id
  const place = id => regions.get(id) ?? id
  const army = id => {
    const unit = armies.get(id)
    return unit ? `${faction(unit.owner)} · ${id} at ${place(unit.at)}` : id
  }
  let read
  const units = new Map()
  function addUnit(id, kind, label, choices, { at, parent = box } = {}) {
    const input = select(parent, label, choices.map(({ label }, index) => [index, label]))
    input.dataset.orderInput = id
    if (kind === 'ship') input.title = id
    const army = armies.get(id)
    const unit = { id, kind, label, at, choices, flagship: flagships.has(id), elite: !!army?.elite, temporary: !!army?.temporary,
      owner: view.seat.id, color: view.seat.color, planet: view.planet?.id, armies, orbitalBlocked,
      read: () => choices[input.selectedIndex],
      choose(choice, aim) {
        input.selectedIndex = choices.indexOf(choice)
        unit.aim = aim
      },
    }
    input.addEventListener('change', () => { unit.aim = undefined })
    units.set(id, unit)
    return unit
  }
  if (view.stage === 'orders') {
    const orders = view.menu.map(({ id, at, options }) => addUnit(id, 'army', `${id} · ${place(at)}${armies.get(id)?.elite ? ' · Elite' : ''}`, options.map(order => ({
      order, targets: [order.to ?? at],
      label: order.action === 'hold' ? 'Hold position' : order.action === 'move' ? `Advance to ${place(order.to)}`
        : armies.get(order.unit)?.at === order.to ? `Support ${army(order.unit)} holding`
          : `Support ${army(order.unit)} advancing to ${place(order.to)}`,
    })), { at }))
    const localRegions = new Map((view.regions ?? []).filter(region => !region.planet).map(region => [region.id, region]))
    const missions = (view.availableShips ?? []).map(id => {
      const support = view.supportable.map(target => {
        const at = armies.get(target)?.at
        const advances = (localRegions.get(at)?.links ?? []).filter(to => localRegions.has(to) && !orbitalBlocked.has(to))
        return { label: `Support ${army(target)}${flagships.has(id) ? ' (+1.5)' : ''}`, order: { id, action: 'support', target }, targets: [at, ...advances] }
      })
      const sites = flagships.has(id) ? view.flagshipLandingSites : view.landingSites
      const landings = sites.map(target => ({ label: `Land at ${place(target)}${flagships.has(id) ? ' as an elite' : ''}`,
        order: { id, action: 'land', target }, targets: [target] }))
      return addUnit(id, 'ship', shipLabel(id, flagships.has(id)), [{ label: 'Stay in orbit', targets: ['reserve'] }, ...support, ...landings])
    })
    read = () => ({ orders: orders.map(unit => ({ id: unit.id, ...unit.read().order })),
      missions: missions.map(unit => unit.read().order).filter(Boolean) })
  } else if (view.stage === 'deployment') {
    if (view.year === 1) box.append(element('p', 'Year 1 includes one free starship for every faction. From Year 2, negotiate Trade Agreements for extra ships.'))
    const destinations = ids => [{ label: 'Reserve', targets: ['reserve'], planet: null },
      ...ids.map(planet => ({ label: planets.get(planet), targets: [planet], planet }))]
    const regular = destinations(view.eligiblePlanets)
    const flagship = destinations(view.flagshipPlanets ?? [])
    const list = element('details')
    list.className = 'fleet-order-list'
    const fields = element('div')
    list.append(element('summary', 'Fleet order list'), fields)
    box.append(list)
    const fleet = view.ships.map(id => addUnit(id, 'ship', shipLabel(id, flagships.has(id)),
      flagships.has(id) ? flagship : regular, { parent: fields }))
    read = () => ({ deployments: Object.fromEntries(fleet.map(unit => [unit.id, unit.read().planet])) })
  } else if (view.stage === 'sanction') {
    box.append(element('p', `You have ${view.fleetSlots} regular ${view.fleetSlots === 1 ? 'ship' : 'ships'} from starports. All choices are revealed together.`))
    const options = [['pass', 'Pass'], ['trade', 'Trade Agreement'], ['sanction', 'Sanction a faction']]
    if (view.fleetSlots >= 2) options.push(['flagship', 'Commission a flagship'])
    const choice = select(box, 'Year ' + view.year + ' order', options)
    const fields = element('div')
    fields.className = 'imperial-order-fields'
    fields.hidden = true
    box.append(fields)
    const target = select(fields, 'Faction', view.targets.map(id => [id, faction(id)]))
    const planet = select(fields, 'Planet', view.eligiblePlanets.map(id => [id, planets.get(id)]))
    const detail = element('p')
    detail.hidden = true
    box.append(detail)
    choice.addEventListener('change', () => {
      fields.hidden = !['sanction', 'trade'].includes(choice.value)
      planet.parentElement.hidden = choice.value !== 'sanction'
      detail.hidden = choice.value === 'pass'
      detail.textContent = {
        trade: 'Give this faction one extra regular starship for this year. You keep your ships. Agreements stack and the recipient can choose any order.',
        sanction: 'Block this faction’s regular ships from deploying to this planet for this year. Flagships can still deploy.',
        flagship: 'Replace two regular ships with one flagship for this year. It ignores sanctions and can land an elite at any vacant starport.',
      }[choice.value] ?? ''
    })
    read = () => {
      if (choice.value === 'trade') return { sanction: null, trade: target.value }
      if (choice.value === 'flagship') return { sanction: null, flagship: true }
      return { sanction: choice.value === 'sanction' ? { target: target.value, planet: planet.value } : null }
    }
  } else if (view.stage === 'briefings') {
    const fields = view.notePlanets.map(({ id, name }) => [id, textArea(box, name, 2400)])
    read = () => ({ planetNotes: Object.fromEntries(fields.map(([id, input]) => [id, input.value])) })
  } else if (view.stage === 'decree') {
    const input = textArea(box, 'Public message', 600)
    read = () => ({ decree: input.value })
  } else if (view.stage === 'preferences') {
    const choices = view.planets.map(({ number, name }) => [number, name])
    const fields = choices.map(([number], index) => {
      const input = select(box, `Preference ${index + 1}`, choices)
      input.value = String(number)
      return input
    })
    read = () => ({ preferences: fields.map(input => Number(input.value)) })
  } else if (view.stage === 'claim') {
    const input = select(box, 'Metropolis', view.sites.map(id => [id, place(id)]))
    read = () => ({ metro: input.value })
  } else if (view.stage === 'retreats') {
    const fields = view.menu.map(({ id, at, options }) => [id, select(box, `${id} · ${place(at)}`,
      options.map(to => [to ?? '', to ? place(to) : 'Disband']))])
    read = () => ({ retreats: fields.map(([id, input]) => ({ id, to: input.value || null })) })
  } else if (view.stage === 'supply') {
    const build = view.budget > 0
    box.append(element('p', build ? `Build up to ${view.budget} armies.` : `Remove ${-view.budget} armies.`))
    const choices = (build ? view.sites : view.removable).map(id => {
      const field = element('label', build ? place(id) : army(id))
      field.className = 'check-option'
      const input = element('input')
      input.type = 'checkbox'
      field.prepend(input)
      box.append(field)
      return [id, input]
    })
    read = () => {
      const chosen = choices.filter(([, input]) => input.checked).map(([id]) => id)
      return { build: build ? chosen : [], remove: build ? [] : chosen }
    }
  }
  let messages
  if (task.chat) {
    const chat = element('div')
    chat.className = 'order-chat'
    messages = element('ul')
    messages.className = 'chat-messages'
    messages.setAttribute('aria-live', 'polite')
    chat.append(messages)
    const target = select(chat, 'Deliberation recipient', [['all', 'Public broadcast'], ...task.targets.map(id => [id, faction(id)])])
    const input = textArea(chat, 'Message', 600, false)
    const send = element('button', 'Send message')
    send.className = 'quiet'
    send.type = 'button'
    send.addEventListener('click', async () => {
      if (!input.value.trim()) return
      send.disabled = true
      try { if (await sendMessage(task.id, target.value, input.value)) input.value = '' }
      finally { send.disabled = false }
    })
    chat.append(send)
    box.append(chat)
  }
  let lastMessage
  return { box, read, units, stage: view.stage, planet: view.planet?.id, update(events) {
    if (!messages) return
    const visible = events.filter(event => event.type === 'message' && event.planet === view.planet?.id).slice(-10)
    if ((visible.at(-1)?.seq ?? 0) === lastMessage) return
    lastMessage = visible.at(-1)?.seq ?? 0
    messages.replaceChildren(...visible.map(event => element('li', `${faction(event.from)} → ${event.to === 'all' ? 'Everyone' : faction(event.to)} · ${event.message}`)))
    messages.hidden = !visible.length
  } }
}
