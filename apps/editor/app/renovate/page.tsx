'use client'

import { Icon } from '@iconify/react'
import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/selia/alert'
import { Button } from '@/components/selia/button'
import { Textarea } from '@/components/selia/textarea'
import { guessPhotoKindFromName, PHOTO_KIND_OPTIONS, type PhotoKind } from '@/lib/photo-kind'
import type { RenovationResult } from '@/lib/renovate-agent'
import { ResultViewer } from './result-viewer'
import { ThemeToggle } from './theme'

interface StagedPhoto {
  id: string
  name: string
  dataUrl: string
  kind: PhotoKind
  kindSource: 'pending' | 'vision' | 'filename' | 'default' | 'manual'
  classifying: boolean
}

type Status = 'idle' | 'reading' | 'analyzing' | 'planning' | 'done' | 'error'

const STYLE_PRESETS = [
  'Open-plan, more light',
  'Minimalist Scandinavian',
  'Warm industrial loft',
  'Cozy traditional',
  'Maximize storage',
]

const PROCESS_STEPS = [
  { n: '01', title: 'Capture', detail: 'Photos and floor plan of the space' },
  { n: '02', title: 'Brief', detail: 'Say what you want changed' },
  { n: '03', title: 'Propose', detail: 'Three plans, priced, walkable in 3D' },
]

type ProviderStatus = { mode: 'live'; label: string } | { mode: 'demo' } | null

async function classifyStagedPhoto(
  photo: Pick<StagedPhoto, 'id' | 'name' | 'dataUrl'>,
): Promise<{ id: string; kind: PhotoKind; source: 'vision' | 'filename' | 'default' }> {
  try {
    const response = await fetch('/api/renovate/classify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: photo.dataUrl, fileName: photo.name }),
    })
    if (!response.ok) throw new Error('classify failed')
    const data = (await response.json()) as {
      kind?: PhotoKind
      source?: 'vision' | 'filename' | 'default'
    }
    if (!data.kind) throw new Error('missing kind')
    return {
      id: photo.id,
      kind: data.kind,
      source: data.source ?? 'default',
    }
  } catch {
    const fromName = guessPhotoKindFromName(photo.name)
    return {
      id: photo.id,
      kind: fromName ?? 'interior',
      source: fromName ? 'filename' : 'default',
    }
  }
}

export default function RenovatePage() {
  const [photos, setPhotos] = useState<StagedPhoto[]>([])
  const [goals, setGoals] = useState('')
  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<RenovationResult | null>(null)
  const [dropHover, setDropHover] = useState(false)
  const [provider, setProvider] = useState<ProviderStatus>(null)

  const fileInput = useRef<HTMLInputElement>(null)
  const lockedKinds = useRef(new Set<string>())

  useEffect(() => {
    let alive = true
    fetch('/api/renovate')
      .then((r) => r.json())
      .then((d: ProviderStatus) => {
        if (alive) setProvider(d)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const readFile = useCallback((file: File): Promise<StagedPhoto> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const fromName = guessPhotoKindFromName(file.name)
        resolve({
          id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          dataUrl: String(reader.result ?? ''),
          kind: fromName ?? 'interior',
          kindSource: fromName ? 'filename' : 'pending',
          classifying: true,
        })
      }
      reader.onerror = () => reject(new Error('read failed'))
      reader.readAsDataURL(file)
    })
  }, [])

  const applyClassification = useCallback(
    (id: string, kind: PhotoKind, source: StagedPhoto['kindSource']) => {
      if (lockedKinds.current.has(id)) return
      setPhotos((prev) =>
        prev.map((photo) =>
          photo.id === id ? { ...photo, kind, kindSource: source, classifying: false } : photo,
        ),
      )
    },
    [],
  )

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return
      const images = await Promise.all(Array.from(files).map(readFile))
      setPhotos((prev) => [...prev, ...images])

      void Promise.all(
        images.map(async (photo) => {
          const result = await classifyStagedPhoto(photo)
          applyClassification(result.id, result.kind, result.source)
        }),
      )
    },
    [readFile, applyClassification],
  )

  const removePhoto = useCallback((id: string) => {
    lockedKinds.current.delete(id)
    setPhotos((prev) => prev.filter((p) => p.id !== id))
  }, [])

  const setPhotoKind = useCallback((id: string, kind: PhotoKind) => {
    lockedKinds.current.add(id)
    setPhotos((prev) =>
      prev.map((p) => (p.id === id ? { ...p, kind, kindSource: 'manual', classifying: false } : p)),
    )
  }, [])

  const onDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setDropHover(false)
      handleFiles(e.dataTransfer.files)
    },
    [handleFiles],
  )

  const canSubmit = photos.length > 0 || goals.trim().length > 0
  const classifying = photos.some((p) => p.classifying)

  const reset = useCallback(() => {
    setResult(null)
    setStatus('idle')
    setError(null)
  }, [])

  const submit = useCallback(async () => {
    setStatus('reading')
    setError(null)
    try {
      setStatus('analyzing')
      const response = await fetch('/api/renovate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: photos.map((p) => ({ dataUrl: p.dataUrl, kind: p.kind })),
          goals: goals.trim() || 'Open up the space, more natural light, modern minimal aesthetic.',
        }),
      })
      if (!response.ok) {
        const err = (await response.json().catch(() => ({}))) as { message?: string }
        throw new Error(err.message ?? `request failed (${response.status})`)
      }
      setStatus('planning')
      const data = (await response.json()) as RenovationResult
      setResult(data)
      setStatus('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'unknown error')
      setStatus('error')
    }
  }, [photos, goals])

  if (status === 'done' && result) {
    return <ResultViewer result={result} onReset={reset} />
  }

  const busy = status === 'reading' || status === 'analyzing' || status === 'planning'
  const statusLabel =
    status === 'reading'
      ? 'Reading photos…'
      : status === 'analyzing'
        ? 'Analyzing your space…'
        : status === 'planning'
          ? 'Planning renovation…'
          : null

  return (
    <div className="relative min-h-screen">
      <header className="sticky top-0 z-20 border-card-border border-b bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 sm:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Icon className="size-4" icon="tabler:ruler-measure" />
            </span>
            <span className="font-semibold tracking-tight">Renovate</span>
            <span className="rv-mono hidden text-dimmed sm:inline">Studio</span>
          </div>
          <div className="flex items-center gap-2">
            <StatusPill provider={provider} />
            <ThemeToggle />
            <Button nativeButton={false} render={<Link href="/" />} size="sm" variant="outline">
              Editor
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-10 sm:px-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.05fr)] lg:gap-16 lg:py-20">
        <aside className="relative lg:sticky lg:top-24 lg:self-start">
          <div
            aria-hidden
            className="rv-grid rv-grid-fade pointer-events-none absolute -inset-x-6 -top-10 -z-10 h-[360px] opacity-70"
          />
          <p className="rv-mono text-primary">AI · Renovation studio</p>
          <h1 className="rv-rise mt-4 text-balance font-semibold text-[2.6rem] sm:text-6xl">
            <span className="rv-display block">Redraw</span>
            <span className="rv-display block text-primary">your space.</span>
          </h1>
          <p className="mt-5 max-w-sm text-base text-muted leading-relaxed">
            Hand over photos and a sentence about what you want. Get three renovation plans —
            priced, structurally sane, and walkable in 3D.
          </p>

          <ol className="mt-9 max-w-sm space-y-0">
            {PROCESS_STEPS.map((step, i) => (
              <li
                className={`flex gap-4 py-3.5 ${i > 0 ? 'border-card-separator border-t' : ''}`}
                key={step.n}
              >
                <span className="rv-mono pt-0.5 text-dimmed">{step.n}</span>
                <span className="min-w-0">
                  <span className="block font-medium text-foreground text-sm">{step.title}</span>
                  <span className="mt-0.5 block text-muted text-xs leading-relaxed">
                    {step.detail}
                  </span>
                </span>
              </li>
            ))}
          </ol>

          <PlanMotif />
        </aside>

        <main className="rv-sheet rounded-2xl border border-card-border bg-card p-5 shadow-[var(--card-shadow)] sm:p-7">
          <section className="flex flex-col gap-3">
            <SectionHead
              hint={
                photos.length === 0
                  ? 'Optional'
                  : classifying
                    ? 'Detecting types…'
                    : `${photos.length} added`
              }
              n="01"
              title="Photos & floor plan"
            />

            <div
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl px-5 py-9 text-center transition-[background-color,box-shadow] duration-150 ease-out ${
                dropHover
                  ? 'bg-primary/8 shadow-[inset_0_0_0_2px_var(--primary)]'
                  : 'bg-accent shadow-[inset_0_0_0_1px_var(--border)] hover:shadow-[inset_0_0_0_1px_var(--input-accent-border)]'
              }`}
              onClick={() => fileInput.current?.click()}
              onDragLeave={() => setDropHover(false)}
              onDragOver={(e) => {
                e.preventDefault()
                setDropHover(true)
              }}
              onDrop={onDrop}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  fileInput.current?.click()
                }
              }}
              role="button"
              tabIndex={0}
            >
              <Icon className="mb-3 size-6 text-dimmed" icon="tabler:photo-up" />
              <p className="font-medium text-foreground">Drop photos or a floor plan</p>
              <p className="mt-1 text-muted text-xs">
                Type is detected per image — you can still change it. PNG, JPG, WEBP.
              </p>
              <span className="rv-mono mt-4 rounded-md px-3 py-1.5 text-primary shadow-[inset_0_0_0_1px_var(--primary-border)]">
                Browse files
              </span>
              <input
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                multiple
                onChange={(e) => {
                  handleFiles(e.target.files)
                  e.target.value = ''
                }}
                ref={fileInput}
                type="file"
              />
            </div>

            {photos.length > 0 && (
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {photos.map((photo) => (
                  <li key={photo.id}>
                    <PhotoThumb
                      onKindChange={(kind) => setPhotoKind(photo.id, kind)}
                      onRemove={() => removePhoto(photo.id)}
                      photo={photo}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="mt-7 flex flex-col gap-3">
            <SectionHead n="02" title="Brief" />
            <Textarea
              className="min-h-28 leading-relaxed"
              id="goals"
              onChange={(e) => setGoals(e.target.value)}
              placeholder="Open-plan living/kitchen, keep the footprint, neutral tones, more light…"
              rows={4}
              value={goals}
              variant="subtle"
            />
            <div className="flex flex-wrap gap-1.5">
              {STYLE_PRESETS.map((preset) => (
                <button
                  className="rounded-lg bg-accent px-2.5 py-1.5 font-medium text-muted text-xs shadow-[inset_0_0_0_1px_var(--border)] transition-[color,background-color] duration-150 ease-out hover:bg-primary/10 hover:text-foreground active:scale-[0.97]"
                  key={preset}
                  onClick={() =>
                    setGoals((prev) => (prev.trim() ? `${prev.trim()}. ${preset}.` : `${preset}.`))
                  }
                  type="button"
                >
                  + {preset}
                </button>
              ))}
            </div>
          </section>

          {error && (
            <Alert className="mt-6" variant="danger">
              <Icon icon="tabler:alert-circle" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="mt-7 flex flex-col gap-3 border-card-separator border-t pt-6">
            <Button
              block
              disabled={!canSubmit || busy}
              onClick={submit}
              pill
              progress={busy}
              size="lg"
              type="button"
            >
              {busy ? (
                statusLabel
              ) : (
                <>
                  Propose renovation
                  <Icon icon="tabler:arrow-right" />
                </>
              )}
            </Button>
            <p className="rv-mono text-center text-dimmed">
              {busy
                ? 'Working — this can take a moment'
                : provider?.mode === 'live'
                  ? `3 plans · ${provider.label} vision`
                  : '3 plans · demo mode'}
            </p>
          </div>
        </main>
      </div>
    </div>
  )
}

function SectionHead({ n, title, hint }: { n: string; title: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <div className="flex items-baseline gap-2.5">
        <span className="rv-mono text-primary">{n}</span>
        <span className="font-medium text-foreground">{title}</span>
      </div>
      {hint && <span className="rv-mono text-dimmed">{hint}</span>}
    </div>
  )
}

function StatusPill({ provider }: { provider: ProviderStatus }) {
  if (!provider) return null
  const live = provider.mode === 'live'
  return (
    <span
      className={`rv-mono hidden items-center gap-1.5 rounded-full px-2.5 py-1 sm:inline-flex ${
        live
          ? 'bg-success/12 text-success shadow-[inset_0_0_0_1px_var(--success-border)]'
          : 'bg-warning/12 text-warning shadow-[inset_0_0_0_1px_var(--warning-border)]'
      }`}
      title={
        live ? 'AI live — plans generated from your photos' : 'Demo mode — sample plan, no API key'
      }
    >
      <span className={`size-1.5 rounded-full ${live ? 'bg-success' : 'bg-warning'}`} />
      {live ? `Live · ${provider.label}` : 'Demo'}
    </span>
  )
}

function PlanMotif() {
  return (
    <svg
      aria-hidden
      className="mt-10 hidden w-full max-w-xs text-primary/70 lg:block"
      fill="none"
      viewBox="0 0 320 120"
      xmlns="http://www.w3.org/2000/svg"
    >
      <title>Before and after floor plan</title>
      {/* before: two rooms */}
      <g stroke="currentColor" strokeWidth="1.5">
        <rect height="72" rx="2" width="110" x="6" y="30" />
        <line x1="61" x2="61" y1="30" y2="102" />
        <line opacity="0.5" x1="40" x2="52" y1="30" y2="30" strokeWidth="4" />
      </g>
      <text className="rv-mono" fill="currentColor" fontSize="8" opacity="0.6" x="6" y="22">
        NOW
      </text>
      {/* arrow */}
      <g stroke="currentColor" strokeWidth="1.5">
        <line x1="138" x2="182" y1="66" y2="66" />
        <path d="M176 60 L184 66 L176 72" />
      </g>
      {/* after: open plan */}
      <g stroke="currentColor" strokeWidth="1.5">
        <rect height="72" rx="2" width="110" x="204" y="30" />
        <line opacity="0.5" x1="238" x2="258" y1="30" y2="30" strokeWidth="4" />
        <line opacity="0.5" x1="204" x2="204" y1="54" y2="78" strokeWidth="4" />
      </g>
      <text className="rv-mono" fill="currentColor" fontSize="8" opacity="0.6" x="204" y="22">
        PROPOSED
      </text>
    </svg>
  )
}

function PhotoThumb({
  photo,
  onKindChange,
  onRemove,
}: {
  photo: StagedPhoto
  onKindChange: (kind: PhotoKind) => void
  onRemove: () => void
}) {
  const autoLabel =
    photo.kindSource === 'vision' || photo.kindSource === 'filename'
      ? 'Auto'
      : photo.classifying
        ? 'Detecting'
        : null

  return (
    <div className="group relative overflow-hidden rounded-xl bg-accent shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="relative aspect-square">
        <Image alt={photo.name} className="object-cover" fill src={photo.dataUrl} unoptimized />
        <button
          aria-label="Remove photo"
          className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-full bg-card/90 text-muted opacity-0 shadow-sm transition-[opacity,transform,background-color] duration-150 ease-out group-hover:opacity-100 hover:bg-primary hover:text-primary-foreground active:scale-95"
          onClick={onRemove}
          type="button"
        >
          <Icon className="size-3.5" icon="tabler:x" />
        </button>
        {autoLabel && (
          <span className="absolute bottom-2 left-2 rounded-md bg-card/90 px-1.5 py-0.5 font-medium text-[10px] text-muted shadow-sm">
            {autoLabel}
          </span>
        )}
      </div>
      <div className="p-2">
        <label className="sr-only" htmlFor={`kind-${photo.id}`}>
          Photo type
        </label>
        <select
          className="w-full cursor-pointer appearance-none rounded-lg border-0 bg-card px-2.5 py-1.5 font-medium text-foreground text-sm outline-none ring ring-border transition-[box-shadow] duration-150 ease-out focus:ring-2 focus:ring-primary disabled:opacity-70"
          disabled={photo.classifying && photo.kindSource === 'pending'}
          id={`kind-${photo.id}`}
          onChange={(e) => onKindChange(e.target.value as PhotoKind)}
          value={photo.kind}
        >
          {PHOTO_KIND_OPTIONS.map((option) => (
            <option key={option.kind} value={option.kind}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
