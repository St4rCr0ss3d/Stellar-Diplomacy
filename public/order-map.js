const sourceSelector = '[data-order-unit]'
const targetSelector = '[data-order-target], [data-region], [data-planet]'

function destination(element) {
  return element?.dataset.orderTarget ?? element?.dataset.region ?? element?.dataset.planet
}

export function createMapOrders({ map, dialog, status, ghost, getUnits, glyph, onChange }) {
  let selected
  let press
  let suppressClick = false

  function refresh() {
    if (selected && getUnits().get(selected.id) !== selected) return reset()
    const targets = new Set(selected?.choices.flatMap(choice => choice.targets))
    map.toggleAttribute('data-order-targeting', !!selected)
    for (const element of map.querySelectorAll(targetSelector)) {
      element.classList.toggle('order-target-ready', targets.has(destination(element)))
    }
    for (const element of map.querySelectorAll(sourceSelector)) {
      const active = element.dataset.orderUnit === selected?.id
      element.classList.toggle('order-source-selected', active)
      element.setAttribute('aria-pressed', String(active))
    }
  }

  function announce(message) {
    status.hidden = !message
    status.textContent = message
  }

  function reset() {
    selected = undefined
    press = undefined
    ghost.hidden = true
    if (dialog.open) dialog.close()
    announce('')
    refresh()
  }

  function pick(unit) {
    selected = unit
    announce(`${unit.label} selected. Choose a highlighted destination.`)
    refresh()
  }

  function assign(choice, to) {
    const unit = selected
    if (!unit || getUnits().get(unit.id) !== unit) return reset()
    unit.choose(choice, to)
    reset()
    onChange()
    announce(choice.label + ' queued.')
  }

  function drop(to, x, y) {
    const choices = selected.choices.filter(choice => choice.targets.includes(to))
    if (!choices.length) {
      announce('Choose a highlighted destination for this unit.')
      return
    }
    if (choices.length === 1) return assign(choices[0], to)
    const heading = dialog.querySelector('h2')
    const options = dialog.querySelector('.order-options')
    const help = dialog.querySelector('p')
    heading.textContent = selected.kind === 'ship' ? 'Choose a starship order' : 'Choose an army order'
    help.hidden = selected.kind !== 'ship'
    options.replaceChildren(...choices.map(choice => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'quiet'
      button.textContent = choice.label
      button.addEventListener('click', () => assign(choice, to))
      return button
    }))
    dialog.showModal()
    const { width, height } = dialog.getBoundingClientRect()
    dialog.style.left = `${Math.max(8, Math.min(x + 10, window.innerWidth - width - 8))}px`
    dialog.style.top = `${Math.max(8, Math.min(y + 10, window.innerHeight - height - 8))}px`
    options.firstElementChild.focus({ preventScroll: true })
  }

  map.addEventListener('pointerdown', event => {
    suppressClick = false
    const unit = getUnits().get(event.target.closest(sourceSelector)?.dataset.orderUnit)
    if (unit && event.isPrimary && event.button === 0) press = { unit, id: event.pointerId, x: event.clientX, y: event.clientY }
  })
  window.addEventListener('pointermove', event => {
    if (press?.id !== event.pointerId) return
    const { clientX: x, clientY: y } = event
    if (ghost.hidden) {
      if (Math.hypot(x - press.x, y - press.y) < 5) return
      if (getUnits().get(press.unit.id) !== press.unit) return reset()
      pick(press.unit)
      ghost.replaceChildren(glyph(press.unit))
      ghost.hidden = false
    }
    ghost.style.left = `${x}px`
    ghost.style.top = `${y}px`
  })
  window.addEventListener('pointerup', event => {
    if (press?.id !== event.pointerId) return
    press = undefined
    if (ghost.hidden) return
    ghost.hidden = true
    suppressClick = true
    if (!selected) return
    const { clientX: x, clientY: y } = event
    const target = document.elementFromPoint(x, y)?.closest(targetSelector)
    if (target && map.contains(target)) drop(destination(target), x, y)
    else reset()
  })
  window.addEventListener('pointercancel', event => { if (press?.id === event.pointerId) reset() })
  window.addEventListener('blur', () => { if (press) reset() })
  map.addEventListener('click', event => {
    if (suppressClick && event.detail) {
      suppressClick = false
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const unit = getUnits().get(event.target.closest(sourceSelector)?.dataset.orderUnit)
    const target = event.target.closest(targetSelector)
    if (selected && target && unit !== selected && !(unit && target.dataset.orderTarget === 'reserve')) {
      event.stopPropagation()
      const point = event.detail ? event : target.getBoundingClientRect()
      drop(destination(target), point.clientX ?? point.left, point.clientY ?? point.bottom)
    } else if (unit) {
      event.stopPropagation()
      if (unit === selected) reset()
      else pick(unit)
    }
  }, true)
  map.addEventListener('keydown', event => {
    if (event.key === 'Escape') reset()
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (selected && event.target.matches('.orbital-strip[data-order-target]')) {
      event.preventDefault()
      drop(destination(event.target))
      return
    }
    if (event.target.namespaceURI !== 'http://www.w3.org/2000/svg') return
    if (!event.target.matches(sourceSelector) && !(selected && event.target.matches(targetSelector))) return
    event.preventDefault()
    event.stopPropagation()
    event.target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }, true)
  dialog.addEventListener('cancel', event => { event.preventDefault(); reset() })
  dialog.querySelector('.order-cancel').addEventListener('click', reset)

  return { reset, refresh }
}

export function draftOrders(forms) {
  const units = forms.filter(form => form.stage === 'orders').flatMap(form => [...form.units.values()])
  const moves = new Map(units.filter(unit => unit.read().order?.action === 'move').map(unit => [unit.id, unit.read().order.to]))
  return units.flatMap(({ id, owner, at, planet, kind, flagship, armies, orbitalBlocked, aim, read }) => {
    const unit = { id, owner, at, planet, flagship }
    const order = read().order
    if (!order || order.action === 'hold') return []
    if (kind === 'army') return [{ unit, order }]
    const orbitFrom = armies.get(order.target)?.at
    const to = order.action === 'land' ? order.target : moves.get(order.target) ?? aim ?? orbitFrom
    return to && !orbitalBlocked?.has(to) ? [{ unit: { ...unit, orbitFrom }, order: { ...order, to } }] : []
  })
}

export function revealedOrders(events, turn, keepLast) {
  const moves = events.findLast(event => event.type === 'moves' && (keepLast ? event.turn <= turn : event.turn === turn))
  if (!moves || !turn) return { outcomes: [] }
  const missions = events.findLast(event => event.type === 'missions' && event.turn === moves.turn)
  const armies = new Map(moves.outcomes.map(outcome => [outcome.unit.id, outcome]))
  const orbital = (missions?.ships ?? []).flatMap(ship => {
    const target = armies.get(ship.target)
    const to = ship.mission === 'land' ? ship.target : target?.order.action === 'move' ? target.order.to : target?.unit.at
    return to ? [{ unit: { ...ship, orbitFrom: target?.unit.at }, order: { action: ship.mission, to }, result: ship.mission === 'land' ? 'landed' : 'supported' }] : []
  })
  const fleet = new Map((missions?.snapshot?.fleet ?? []).map(ship => [ship.id, ship]))
  for (const { ship, at } of missions?.bouncedLandings ?? []) {
    const unit = fleet.get(ship) ?? { id: ship, owner: ship.split('-S')[0] }
    orbital.push({ unit, order: { action: 'land', to: at }, result: 'blocked' })
  }
  return { turn: moves.turn, outcomes: [...moves.outcomes, ...orbital] }
}
