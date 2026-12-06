/**
 * Events console: timestamped ←/→ rows, family-colored types, ×N badges,
 * filter / pause / clear / JSONL download.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { eventsToJsonl, useStore, type ConsoleEvent } from '@/store'
import { cn } from '@/lib/utils'

const FAMILY: [RegExp, string][] = [
  [/^session\./, 'session'],
  [/^input_audio_buffer\./, 'input'],
  [/^conversation\./, 'conversation'],
  [/^response\.output_audio\.delta|^response\.audio\.delta|^input_audio_buffer\.append/, 'audio'],
  [/mcp/, 'mcp'],
  [/^response\./, 'response'],
  [/^error/, 'error'],
]
function familyOf(type: string): string {
  for (const [re, fam] of FAMILY) if (re.test(type)) return fam
  return 'other'
}

function fmtTs(ms: number): string {
  const d = new Date(ms)
  return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0')
}

function EventRow({ e }: { e: ConsoleEvent }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-b border-border/50 py-0.5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-baseline gap-2 overflow-hidden whitespace-nowrap text-left"
      >
        <span className="shrink-0 text-muted-foreground/70">{fmtTs(e.ts)}</span>
        <span className={cn('w-3 shrink-0 text-center font-semibold', e.dir === 'in' ? 'text-success' : 'text-accent')}>
          {e.dir === 'in' ? '←' : '→'}
        </span>
        <span className="truncate" style={{ color: `var(--fam-${familyOf(e.type)})` }}>
          {e.type}
        </span>
        {e.count > 1 && (
          <span className="shrink-0 rounded-full border border-border bg-secondary px-1.5 text-[10px] text-muted-foreground">
            ×{e.count}
          </span>
        )}
      </button>
      {open && (
        <pre className="my-1 ml-5 max-h-64 overflow-auto rounded-lg border border-border bg-background p-2 text-[11px] text-secondary-foreground">
          {JSON.stringify(e.payload, null, 2)}
        </pre>
      )}
    </div>
  )
}

export function EventsPanel() {
  const events = useStore((s) => s.events)
  const paused = useStore((s) => s.paused)
  const setPaused = useStore((s) => s.setPaused)
  const verbose = useStore((s) => s.verbose)
  const setVerbose = useStore((s) => s.setVerbose)
  const clearEvents = useStore((s) => s.clearEvents)
  const [filter, setFilter] = useState('')
  const bodyRef = useRef<HTMLDivElement>(null)
  // Freeze the rendered list while paused; the store keeps accumulating.
  const frozenRef = useRef<ConsoleEvent[]>([])
  if (!paused) frozenRef.current = events
  const shown = useMemo(() => {
    const list = paused ? frozenRef.current : events
    const filtered = filter ? list.filter((e) => e.type.includes(filter)) : list
    return filtered.slice(-400)
  }, [events, paused, filter])

  useEffect(() => {
    if (!paused) bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight })
  }, [shown, paused])

  const download = () => {
    const blob = new Blob([eventsToJsonl(events)], { type: 'application/x-ndjson' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'rvp-events-' + new Date().toISOString().replace(/[:.]/g, '-') + '.jsonl'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <Card className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex items-center gap-1.5 border-b border-border px-4 py-2 text-[13px] font-semibold">
        Events
        <span className="flex-1" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value.trim())}
          placeholder="filter…"
          className="h-7 w-32 rounded-lg border border-input bg-background px-2 text-xs font-normal focus:outline-none focus:ring-2 focus:ring-ring"
        />
        <Button
          variant={verbose ? 'secondary' : 'ghost'}
          size="sm"
          className={cn(verbose && 'text-accent')}
          onClick={() => setVerbose(!verbose)}
          title="Show per-chunk events (audio/transcript deltas, buffer appends) — repaints on every chunk"
        >
          Deltas
        </Button>
        <Button variant={paused ? 'secondary' : 'ghost'} size="sm" className={cn(paused && 'text-accent')} onClick={() => setPaused(!paused)}>
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button variant="ghost" size="sm" onClick={clearEvents}>
          Clear
        </Button>
        <Button variant="ghost" size="sm" onClick={download} title="Download JSONL" aria-label="Download JSONL">
          <Download />
        </Button>
      </div>
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto p-3 font-mono text-[11.5px]">
        {shown.length === 0 && (
          <p className="py-8 text-center font-sans text-[13px] text-muted-foreground">
            {filter ? 'No events match.' : 'Raw gateway events stream here.'}
          </p>
        )}
        {shown.map((e) => (
          <EventRow key={e.id} e={e} />
        ))}
      </div>
    </Card>
  )
}
