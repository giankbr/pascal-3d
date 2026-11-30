import type { AnyNode } from '@pascal-app/core/schema'
import type { SceneGraph } from '@pascal-app/editor'
import type { RenovationChange } from './renovate-agent'
import type { MutableGraph, PlanChangeTarget } from './renovate-scene'

export interface CostLine {
  changeId: string
  label: string
  detail: string
  amount: number
}

export interface CostEstimate {
  lines: CostLine[]
  total: number
  currency: string
}

const RATES = {
  demoWallPerM: 300,
  buildWallPerM: 420,
  removeItem: 180,
  cutOpening: 450,
  addDoor: 900,
  addWindow: 850,
  restylePerM2: 55,
  relabel: 0,
}

const CURRENCY = 'USD'
const DEFAULT_WALL_LENGTH = 3

type WallLike = AnyNode & {
  type: 'wall'
  id: string
  start: [number, number]
  end: [number, number]
}
type ZoneLike = AnyNode & {
  type: 'zone'
  id: string
  name: string
  polygon: [number, number][]
}

function asMutable(graph: SceneGraph): MutableGraph {
  return graph as unknown as MutableGraph
}

function listWalls(graph: MutableGraph): WallLike[] {
  return Object.values(graph.nodes).filter((n): n is WallLike => n?.type === 'wall')
}

function listZones(graph: MutableGraph): ZoneLike[] {
  return Object.values(graph.nodes).filter((n): n is ZoneLike => n?.type === 'zone')
}

function segLength(a: [number, number], b: [number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1])
}

function wallLength(w: WallLike): number {
  return segLength(w.start, w.end)
}

function polygonArea(polygon: [number, number][]): number {
  if (polygon.length < 3) return 0
  let sum = 0
  for (let i = 0; i < polygon.length; i++) {
    const [x0, z0] = polygon[i] ?? [0, 0]
    const [x1, z1] = polygon[(i + 1) % polygon.length] ?? [0, 0]
    sum += x0 * z1 - x1 * z0
  }
  return Math.abs(sum) / 2
}

function meanInteriorWallLength(walls: WallLike[]): number {
  if (walls.length === 0) return DEFAULT_WALL_LENGTH
  const lengths = walls.map(wallLength).sort((a, b) => a - b)
  const interior = lengths.slice(0, Math.max(1, Math.floor(lengths.length / 2)))
  const mean = interior.reduce((s, l) => s + l, 0) / interior.length
  return mean > 0.1 ? mean : DEFAULT_WALL_LENGTH
}

function removedWallLength(walls: WallLike[], target: PlanChangeTarget | undefined): number {
  if (target?.wallId) {
    const hit = walls.find((w) => w.id === target.wallId)
    if (hit) return wallLength(hit)
  }
  return meanInteriorWallLength(walls)
}

function addedWallLength(zones: ZoneLike[], target: PlanChangeTarget | undefined): number {
  if (target?.start && target?.end) return segLength(target.start, target.end)
  const largest = [...zones].sort((a, b) => polygonArea(b.polygon) - polygonArea(a.polygon))[0]
  if (!largest) return DEFAULT_WALL_LENGTH
  const zs = largest.polygon.map((p) => p[1] ?? 0)
  const span = Math.max(...zs) - Math.min(...zs)
  return span > 0.1 ? span : DEFAULT_WALL_LENGTH
}

function round(n: number): number {
  return Math.round(n / 10) * 10
}

function money(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: CURRENCY,
    maximumFractionDigits: 0,
  }).format(amount)
}

export function formatMoney(amount: number): string {
  return money(amount)
}

function lineFor(
  change: RenovationChange,
  walls: WallLike[],
  zones: ZoneLike[],
): { detail: string; amount: number } {
  const target = change.target
  const text = `${change.title} ${change.description}`.toLowerCase()

  switch (change.kind) {
    case 'remove-wall': {
      const len = removedWallLength(walls, target)
      return {
        detail: `demolition · ${len.toFixed(1)} m`,
        amount: round(len * RATES.demoWallPerM),
      }
    }
    case 'add-wall': {
      const len = addedWallLength(zones, target)
      return {
        detail: `new partition · ${len.toFixed(1)} m`,
        amount: round(len * RATES.buildWallPerM),
      }
    }
    case 'add-opening': {
      const isDoor =
        target?.openingType === 'door' ||
        (/\bdoor\b|\bpassage\b|\bopening\b/.test(text) && !/\bwindow\b/.test(text))
      return {
        detail: isDoor ? 'cut + fit door' : 'cut + fit window',
        amount: RATES.cutOpening + (isDoor ? RATES.addDoor : RATES.addWindow),
      }
    }
    case 'move-item':
      return { detail: 'fixture removal', amount: RATES.removeItem }
    case 'restyle': {
      const area = zones.reduce((s, z) => s + polygonArea(z.polygon), 0)
      const safeArea = area > 1 ? area : zones.length * 12
      return {
        detail: `finishes · ${Math.round(safeArea)} m²`,
        amount: round(safeArea * RATES.restylePerM2),
      }
    }
    case 'relabel-zone':
      return { detail: 'no build cost', amount: RATES.relabel }
    default:
      return { detail: '', amount: 0 }
  }
}

export function estimateCost(before: SceneGraph, accepted: RenovationChange[]): CostEstimate {
  const graph = asMutable(before)
  const walls = listWalls(graph)
  const zones = listZones(graph)

  const lines: CostLine[] = accepted.map((change) => {
    const { detail, amount } = lineFor(change, walls, zones)
    return { changeId: change.id, label: change.title, detail, amount }
  })

  const total = lines.reduce((s, l) => s + l.amount, 0)
  return { lines, total, currency: CURRENCY }
}
