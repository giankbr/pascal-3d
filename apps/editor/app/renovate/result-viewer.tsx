'use client'

import { Icon } from '@iconify/react'
import { Editor, type SceneGraph } from '@pascal-app/editor'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { EDITOR_SIDEBAR_TABS } from '@/components/editor-sidebar-tabs'
import type { ChangeKind, RenovationChange, RenovationResult } from '@/lib/renovate-agent'
import { type CostEstimate, estimateCost, formatMoney } from '@/lib/renovate-cost'
import { buildWorkOrderHtml, exportSceneJson } from '@/lib/renovate-export'
import {
  applyPlanToScene,
  getWallStructure,
  type MutableGraph,
  type WallStructure,
} from '@/lib/renovate-scene'

const CHANGE_ICONS: Record<ChangeKind, string> = {
  'remove-wall': 'tabler:wall-off',
  'add-wall': 'tabler:wall',
  'move-item': 'tabler:arrows-move',
  'relabel-zone': 'tabler:tag',
  'add-opening': 'tabler:door',
  restyle: 'tabler:palette',
}

interface Props {
  result: RenovationResult
  onReset: () => void
}

function asMutableGraph(graph: SceneGraph): MutableGraph {
  return graph as unknown as MutableGraph
}

function buildEffectiveAfter(
  result: RenovationResult,
  dismissedChanges: Set<string>,
  protectedWalls: Set<string>,
): SceneGraph {
  const accepted = result.changes.filter((c) => !dismissedChanges.has(c.id))
  if (accepted.length === 0) return result.before

  const { after } = applyPlanToScene(
    asMutableGraph(result.before),
    {
      summary: result.summary,
      changes: accepted.map((c) => ({
        kind: c.kind,
        title: c.title,
        description: c.description.replace(
          /\s*\(no matching scene target; left as proposal note\)$/,
          '',
        ),
        ...(c.target ? { target: c.target } : {}),
      })),
    },
    protectedWalls,
  )

  return after as unknown as SceneGraph
}

export function ResultViewer({ result: incoming, onReset }: Props) {
  const variants = incoming.variants && incoming.variants.length > 1 ? incoming.variants : null
  const [variantIdx, setVariantIdx] = useState(() => {
    if (!variants) return 0
    const i = variants.findIndex((v) => v.variant === 'moderate')
    return i >= 0 ? i : 0
  })
  const result = variants ? (variants[variantIdx] ?? incoming) : incoming

  const [view, setView] = useState<'after' | 'before'>('after')
  const [dismissedChanges, setDismissedChanges] = useState<Set<string>>(new Set())

  const wallStructure = useMemo<WallStructure[]>(
    () => getWallStructure(result.before as unknown as MutableGraph),
    [result.before],
  )
  const [protectedWalls, setProtectedWalls] = useState<Set<string>>(
    () => new Set(wallStructure.filter((w) => w.perimeter).map((w) => w.id)),
  )

  useEffect(() => {
    setDismissedChanges(new Set())
    setProtectedWalls(new Set(wallStructure.filter((w) => w.perimeter).map((w) => w.id)))
    setView('after')
  }, [variantIdx, wallStructure])

  const dismissedKey = useMemo(
    () => `${[...dismissedChanges].sort().join(',')}|${[...protectedWalls].sort().join(',')}`,
    [dismissedChanges, protectedWalls],
  )

  const effectiveAfter = useMemo(
    () => buildEffectiveAfter(result, dismissedChanges, protectedWalls),
    [result, dismissedChanges, protectedWalls],
  )

  const toggleWall = useCallback((id: string) => {
    setProtectedWalls((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setView('after')
  }, [])

  const graph: SceneGraph = view === 'after' ? effectiveAfter : result.before
  const visibleChanges = result.changes.filter((c) => !dismissedChanges.has(c.id))
  const acceptedCount = visibleChanges.length

  const cost = useMemo(
    () => estimateCost(result.before, visibleChanges),
    [result.before, visibleChanges],
  )
  const costByChange = useMemo(() => {
    const map = new Map<string, number>()
    for (const line of cost.lines) map.set(line.changeId, line.amount)
    return map
  }, [cost])

  const handleLoad = useCallback(async () => graph, [graph])

  const dismissChange = useCallback((id: string) => {
    setDismissedChanges((prev) => new Set(prev).add(id))
    setView('after')
  }, [])

  const restoreChange = useCallback((id: string) => {
    setDismissedChanges((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    setView('after')
  }, [])

  const restoreAll = useCallback(() => {
    setDismissedChanges(new Set())
    setView('after')
  }, [])

  const committed = useMemo(
    (): RenovationResult => ({
      ...result,
      after: effectiveAfter as unknown as RenovationResult['after'],
      changes: visibleChanges,
    }),
    [result, effectiveAfter, visibleChanges],
  )

  const downloadJson = useCallback(() => {
    const blob = new Blob([exportSceneJson(committed)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `renovation-${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
  }, [committed])

  const openWorkOrder = useCallback(() => {
    const html = buildWorkOrderHtml(committed, visibleChanges, cost)
    const blob = new Blob([html], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    window.open(url, '_blank')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }, [committed, visibleChanges, cost])

  const acceptPlan = useCallback(() => {
    try {
      // Contract key the home editor (projectId "local-editor", no onLoad) reads.
      localStorage.setItem('pascal-editor-scene', JSON.stringify(effectiveAfter))
    } catch {}
    window.location.href = '/'
  }, [effectiveAfter])

  return (
    <div className="relative h-screen w-screen">
      <div className="pointer-events-none absolute top-3 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-border/60 bg-background/90 px-4 py-2 text-xs shadow-sm backdrop-blur">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
              result.mode === 'live'
                ? 'bg-emerald-500/15 text-emerald-600'
                : 'bg-amber-500/15 text-amber-600'
            }`}
          >
            <Icon className="size-3 text-primary" icon="tabler:sparkles" />
            {result.mode === 'live'
              ? `Live (${result.provider === 'openai' ? 'OpenAI' : result.provider === 'google' ? 'Gemini' : 'Claude'})`
              : 'Demo'}
          </span>
          <div className="flex items-center rounded-full border border-border/60 bg-muted/40 p-0.5">
            <button
              className={`rounded-full px-3 py-1 font-medium transition ${
                view === 'after' ? 'bg-background shadow-sm' : 'text-muted-foreground'
              }`}
              onClick={() => setView('after')}
              type="button"
            >
              Proposed
            </button>
            <button
              className={`rounded-full px-3 py-1 font-medium transition ${
                view === 'before' ? 'bg-background shadow-sm' : 'text-muted-foreground'
              }`}
              onClick={() => setView('before')}
              type="button"
            >
              Original
            </button>
          </div>
          <button
            className="flex items-center gap-1 rounded-full border border-border/60 px-3 py-1 font-medium hover:bg-accent/40"
            onClick={onReset}
            type="button"
          >
            <Icon className="size-3" icon="tabler:arrow-left" />
            New
          </button>
        </div>
      </div>

      <aside className="absolute top-0 right-0 z-30 flex h-full w-full max-w-sm flex-col border-l border-border/60 bg-background/95 shadow-xl backdrop-blur">
        <div className="border-b border-border/60 px-5 py-4">
          <div className="flex items-center gap-2">
            <Icon className="size-4 text-primary" icon="tabler:wand" />
            <h2 className="font-semibold text-sm">Renovation Proposal</h2>
          </div>
          {variants && (
            <div className="mt-3 flex items-center rounded-lg border border-border/60 bg-muted/40 p-0.5 text-[11px]">
              {variants.map((v, i) => (
                <button
                  className={`flex-1 rounded-md px-2 py-1 font-medium transition ${
                    i === variantIdx
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  key={v.variant ?? i}
                  onClick={() => setVariantIdx(i)}
                  type="button"
                >
                  {v.label ?? `Option ${i + 1}`}
                </button>
              ))}
            </div>
          )}
          <p className="mt-2 text-muted-foreground text-xs leading-relaxed">{result.summary}</p>
          {result.analysis && (
            <p className="mt-2 rounded-md bg-muted/50 p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
              {result.analysis}
            </p>
          )}
          {dismissedChanges.size > 0 && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              Showing {acceptedCount} of {result.changes.length} changes in the 3D view.
            </p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-medium text-xs uppercase tracking-wide text-muted-foreground">
              {acceptedCount} change{acceptedCount === 1 ? '' : 's'}
            </h3>
          </div>
          <ul className="space-y-2">
            {result.changes.map((c) => {
              const dismissed = dismissedChanges.has(c.id)
              return (
                <li key={c.id}>
                  <ChangeCard
                    amount={dismissed ? undefined : costByChange.get(c.id)}
                    change={c}
                    dismissed={dismissed}
                    onDismiss={() => dismissChange(c.id)}
                    onRestore={() => restoreChange(c.id)}
                  />
                </li>
              )
            })}
          </ul>

          <StructurePanel
            onToggle={toggleWall}
            protectedWalls={protectedWalls}
            walls={wallStructure}
          />
        </div>

        <CostSummary cost={cost} />

        <div className="space-y-2 border-border/60 border-t px-5 py-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              className="flex items-center justify-center gap-1.5 rounded-md border border-border/60 px-3 py-2 font-medium text-xs transition hover:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={acceptedCount === 0}
              onClick={openWorkOrder}
              type="button"
            >
              <Icon className="size-3.5" icon="tabler:file-text" />
              Work order
            </button>
            <button
              className="flex items-center justify-center gap-1.5 rounded-md border border-border/60 px-3 py-2 font-medium text-xs transition hover:bg-accent/40"
              onClick={downloadJson}
              type="button"
            >
              <Icon className="size-3.5" icon="tabler:download" />
              Scene JSON
            </button>
          </div>
          <button
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground text-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={acceptedCount === 0}
            onClick={acceptPlan}
            type="button"
          >
            <Icon className="size-4" icon="tabler:check" />
            Accept &amp; edit in full editor
          </button>
          {dismissedChanges.size > 0 && (
            <button
              className="w-full rounded-md px-4 py-1.5 font-medium text-muted-foreground text-xs transition hover:text-foreground"
              onClick={restoreAll}
              type="button"
            >
              Restore all {result.changes.length} changes
            </button>
          )}
        </div>
      </aside>

      <div className="h-full w-full pr-[24rem]">
        <Editor
          key={`reno-${view}-${dismissedKey}`}
          layoutVersion="v2"
          onLoad={handleLoad}
          projectId="reno-preview"
          sidebarTabs={EDITOR_SIDEBAR_TABS}
        />
      </div>
    </div>
  )
}

function StructurePanel({
  walls,
  protectedWalls,
  onToggle,
}: {
  walls: WallStructure[]
  protectedWalls: Set<string>
  onToggle: (id: string) => void
}) {
  if (walls.length === 0) return null
  const sorted = [...walls].sort(
    (a, b) => Number(b.perimeter) - Number(a.perimeter) || b.length - a.length,
  )
  const lockedCount = walls.filter((w) => protectedWalls.has(w.id)).length

  return (
    <div className="mt-5 border-border/60 border-t pt-4">
      <div className="mb-1 flex items-center gap-1.5">
        <Icon className="size-3.5 text-primary" icon="tabler:shield-lock" />
        <h3 className="font-medium text-xs uppercase tracking-wide text-muted-foreground">
          Structure
        </h3>
      </div>
      <p className="mb-2.5 text-[11px] text-muted-foreground/70 leading-relaxed">
        Locked walls are never removed, whatever the plan proposes. {lockedCount} of {walls.length}{' '}
        locked.
      </p>
      <ul className="space-y-1">
        {sorted.map((wall) => {
          const locked = protectedWalls.has(wall.id)
          return (
            <li
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px] hover:bg-accent/40"
              key={wall.id}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-mono text-muted-foreground">{wall.id}</span>
                <span className="shrink-0 text-muted-foreground/60">
                  {wall.length.toFixed(1)} m
                </span>
                {wall.perimeter && (
                  <span className="shrink-0 rounded bg-amber-500/15 px-1 py-px font-medium text-[9px] text-amber-600">
                    load-bearing
                  </span>
                )}
              </span>
              <button
                aria-label={locked ? 'Unlock wall' : 'Lock wall'}
                aria-pressed={locked}
                className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium transition ${
                  locked
                    ? 'text-primary hover:bg-primary/10'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => onToggle(wall.id)}
                type="button"
              >
                <Icon className="size-3.5" icon={locked ? 'tabler:lock' : 'tabler:lock-open'} />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function CostSummary({ cost }: { cost: CostEstimate }) {
  const hasLines = cost.lines.length > 0
  return (
    <div className="border-t border-border/60 px-5 py-3">
      <div className="mb-2 flex items-center gap-1.5">
        <Icon className="size-3.5 text-primary" icon="tabler:receipt-2" />
        <h3 className="font-medium text-xs uppercase tracking-wide text-muted-foreground">
          Estimated cost
        </h3>
      </div>
      {hasLines ? (
        <ul className="space-y-1">
          {cost.lines.map((line) => (
            <li
              className="flex items-baseline justify-between gap-3 text-[11px]"
              key={line.changeId}
            >
              <span className="min-w-0 truncate text-muted-foreground">
                {line.label}
                {line.detail && <span className="text-muted-foreground/60"> · {line.detail}</span>}
              </span>
              <span className="shrink-0 font-mono tabular-nums">
                {line.amount > 0 ? formatMoney(line.amount) : '—'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-muted-foreground">No changes selected.</p>
      )}
      <div className="mt-2 flex items-baseline justify-between border-border/60 border-t pt-2">
        <span className="font-medium text-xs">Total</span>
        <span className="font-mono font-semibold text-sm tabular-nums">
          {formatMoney(cost.total)}
        </span>
      </div>
      <p className="mt-1.5 text-[10px] text-muted-foreground/70 leading-relaxed">
        Rough order-of-magnitude estimate from standard unit rates. Not a contractor quote.
      </p>
    </div>
  )
}

function ChangeCard({
  amount,
  change,
  dismissed,
  onDismiss,
  onRestore,
}: {
  amount?: number
  change: RenovationChange
  dismissed: boolean
  onDismiss: () => void
  onRestore: () => void
}) {
  const icon = CHANGE_ICONS[change.kind] ?? 'tabler:point'
  return (
    <div
      className={`group rounded-lg border p-3 transition ${
        dismissed
          ? 'border-border/40 bg-muted/20 opacity-60'
          : 'border-border/60 bg-background hover:border-primary/40'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon className="size-3.5" icon={icon} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate font-medium text-xs">{change.title}</p>
            {amount !== undefined && amount > 0 && (
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                {formatMoney(amount)}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-muted-foreground text-[11px] leading-relaxed">
            {change.description}
          </p>
        </div>
        <button
          aria-label={dismissed ? 'Restore' : 'Dismiss'}
          className="shrink-0 text-muted-foreground opacity-0 transition hover:text-foreground group-hover:opacity-100"
          onClick={dismissed ? onRestore : onDismiss}
          type="button"
        >
          <Icon className="size-3.5" icon={dismissed ? 'tabler:refresh' : 'tabler:x'} />
        </button>
      </div>
    </div>
  )
}
