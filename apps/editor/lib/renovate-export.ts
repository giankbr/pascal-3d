import type { SceneGraph } from '@pascal-app/core/clone-scene-graph'
import type { AnyNode } from '@pascal-app/core/schema'
import type { RenovationChange, RenovationResult } from './renovate-agent'
import type { CostEstimate } from './renovate-cost'
import { formatMoney } from './renovate-cost'
import type { MutableGraph } from './renovate-scene'

type WallLike = AnyNode & { type: 'wall'; start: [number, number]; end: [number, number] }
type ZoneLike = AnyNode & {
  type: 'zone'
  name: string
  color?: string
  polygon: [number, number][]
}

function nodes(graph: SceneGraph): MutableGraph['nodes'] {
  return (graph as unknown as MutableGraph).nodes
}

function walls(graph: SceneGraph): WallLike[] {
  return Object.values(nodes(graph)).filter((n): n is WallLike => n?.type === 'wall')
}

function zones(graph: SceneGraph): ZoneLike[] {
  return Object.values(nodes(graph)).filter((n): n is ZoneLike => n?.type === 'zone')
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function bounds(graph: SceneGraph): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  const consume = (x: number, z: number) => {
    minX = Math.min(minX, x)
    minZ = Math.min(minZ, z)
    maxX = Math.max(maxX, x)
    maxZ = Math.max(maxZ, z)
  }
  for (const w of walls(graph)) {
    consume(w.start[0], w.start[1])
    consume(w.end[0], w.end[1])
  }
  for (const z of zones(graph)) {
    for (const p of z.polygon) consume(p[0] ?? 0, p[1] ?? 0)
  }
  if (!Number.isFinite(minX)) return { minX: 0, minZ: 0, maxX: 1, maxZ: 1 }
  return { minX, minZ, maxX, maxZ }
}

export function floorplanSvg(graph: SceneGraph, title: string): string {
  const b = bounds(graph)
  const pad = 1
  const w = b.maxX - b.minX + pad * 2
  const h = b.maxZ - b.minZ + pad * 2
  const tx = (x: number) => x - b.minX + pad
  const tz = (z: number) => z - b.minZ + pad

  const zonePolys = zones(graph)
    .map((zone) => {
      const pts = zone.polygon
        .map((p) => `${tx(p[0] ?? 0).toFixed(2)},${tz(p[1] ?? 0).toFixed(2)}`)
        .join(' ')
      const cx =
        zone.polygon.reduce((s, p) => s + (p[0] ?? 0), 0) / Math.max(1, zone.polygon.length)
      const cz =
        zone.polygon.reduce((s, p) => s + (p[1] ?? 0), 0) / Math.max(1, zone.polygon.length)
      return `<polygon points="${pts}" fill="${zone.color ?? '#60a5fa'}" fill-opacity="0.35" stroke="none" />
      <text x="${tx(cx).toFixed(2)}" y="${tz(cz).toFixed(2)}" font-size="0.5" fill="#1f2937" text-anchor="middle" font-family="sans-serif">${escapeHtml(zone.name)}</text>`
    })
    .join('\n')

  const wallLines = walls(graph)
    .map(
      (wall) =>
        `<line x1="${tx(wall.start[0]).toFixed(2)}" y1="${tz(wall.start[1]).toFixed(2)}" x2="${tx(wall.end[0]).toFixed(2)}" y2="${tz(wall.end[1]).toFixed(2)}" stroke="#111827" stroke-width="0.14" stroke-linecap="round" />`,
    )
    .join('\n')

  return `<svg viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(title)} floor plan">
  <rect x="0" y="0" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="#f9fafb" />
  ${zonePolys}
  ${wallLines}
</svg>`
}

export function exportSceneJson(result: RenovationResult): string {
  return JSON.stringify(
    {
      kind: 'pascal-renovation',
      version: 1,
      exportedAt: new Date().toISOString(),
      summary: result.summary,
      mode: result.mode,
      provider: result.provider,
      changes: result.changes,
      scene: result.after,
    },
    null,
    2,
  )
}

function costRows(cost: CostEstimate): string {
  const lines = cost.lines
    .map(
      (line) =>
        `<tr><td>${escapeHtml(line.label)}</td><td class="muted">${escapeHtml(line.detail)}</td><td class="num">${line.amount > 0 ? formatMoney(line.amount) : '—'}</td></tr>`,
    )
    .join('\n')
  return `${lines}
  <tr class="total"><td colspan="2">Total</td><td class="num">${formatMoney(cost.total)}</td></tr>`
}

export function buildWorkOrderHtml(
  result: RenovationResult,
  accepted: RenovationChange[],
  cost: CostEstimate,
): string {
  const date = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
  const changeList = accepted
    .map(
      (c) =>
        `<li><strong>${escapeHtml(c.title)}</strong><br/><span class="muted">${escapeHtml(c.description)}</span></li>`,
    )
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Renovation Work Order</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, system-ui, sans-serif; color: #111827; margin: 0; padding: 32px; max-width: 900px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; margin: 28px 0 10px; }
  .meta { color: #6b7280; font-size: 13px; }
  .summary { background: #f3f4f6; border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 1.5; }
  .plans { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .plan { border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px; }
  .plan h3 { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
  .plan svg { width: 100%; height: auto; display: block; }
  ol { padding-left: 18px; font-size: 13px; line-height: 1.5; }
  ol li { margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  td { padding: 7px 8px; border-bottom: 1px solid #e5e7eb; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .muted { color: #6b7280; }
  .total td { font-weight: 700; border-top: 2px solid #111827; border-bottom: none; font-size: 15px; }
  .foot { margin-top: 24px; color: #9ca3af; font-size: 11px; }
  @media print { body { padding: 0; } .noprint { display: none; } }
  .noprint { margin-bottom: 20px; }
  button { font: inherit; padding: 8px 16px; border-radius: 6px; border: 1px solid #111827; background: #111827; color: #fff; cursor: pointer; }
</style>
</head>
<body>
  <div class="noprint"><button onclick="window.print()">Print / Save as PDF</button></div>
  <h1>Renovation Work Order</h1>
  <p class="meta">${date} · ${result.mode === 'live' ? 'AI-assisted plan' : 'Sample plan'} · ${accepted.length} item(s)</p>
  <h2>Summary</h2>
  <p class="summary">${escapeHtml(result.summary)}</p>
  <h2>Before / After</h2>
  <div class="plans">
    <div class="plan"><h3>Existing</h3>${floorplanSvg(result.before, 'Existing')}</div>
    <div class="plan"><h3>Proposed</h3>${floorplanSvg(result.after, 'Proposed')}</div>
  </div>
  <h2>Scope of work</h2>
  <ol>${changeList}</ol>
  <h2>Estimated cost</h2>
  <table><tbody>${costRows(cost)}</tbody></table>
  <p class="foot">Rough order-of-magnitude estimate from standard unit rates. Not a contractor quote. Measurements are approximate and must be verified on site before any work begins.</p>
</body>
</html>`
}
