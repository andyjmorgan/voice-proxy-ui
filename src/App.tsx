/**
 * Voice (andrewmorgan.ai) — realtime voice gateway tester, app shell.
 * Desktop: two-pane grid (Conversation | Events). Mobile: tab switch.
 */
import { useEffect, useRef, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Toaster } from 'sonner'
import { Button } from '@/components/ui/button'
import { SipSetupCard } from '@/components/SipSetupCard'
import { ConnectivityCard } from '@/components/ConnectivityCard'
import { ControlsBar } from '@/components/ControlsBar'
import { ConversationPanel } from '@/components/ConversationPanel'
import { EventsPanel } from '@/components/EventsPanel'
import { LS, session } from '@/lib/realtime/session'
import { useStore } from '@/store'
import { cn } from '@/lib/utils'

function useTheme() {
  const [dark, setDark] = useState(
    () =>
      (localStorage.getItem(LS.theme) ?? 'dark') ===
      'dark',
  )
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem(LS.theme, dark ? 'dark' : 'light')
  }, [dark])
  return { dark, toggle: () => setDark(!dark) }
}

export default function App() {
  const { dark, toggle } = useTheme()
  const [view, setView] = useState<'chat' | 'events'>('chat')
  const audioRef = useRef<HTMLAudioElement>(null)
  const audioState = useStore((s) => s.audioState)
  const wsStatus = useStore((s) => s.wsStatus)

  useEffect(() => {
    if (audioRef.current) session.attachAudioElement(audioRef.current)
    localStorage.removeItem('rvp.lastAudio') // diagnostic-era blob, reclaim the quota
    // Any gesture revives a suspended context (iOS re-suspends liberally)
    const revive = () => void session.unlockAudio()
    document.addEventListener('pointerdown', revive, { passive: true })
    return () => document.removeEventListener('pointerdown', revive)
  }, [])

  const audioBlocked = audioState !== 'running' && wsStatus === 'connected'

  return (
    <div className="flex h-full flex-col">
      {/* Playback exits through this media element (not ctx.destination) so
          the browser's echo canceller sees it as an echo reference. */}
      <audio ref={audioRef} autoPlay playsInline hidden />
      <Toaster richColors position="top-center" theme={dark ? 'dark' : 'light'} />

      <header className="space-y-2.5 border-b border-border px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <img src="/brand/am-ai-sage-light.svg" alt="andrewmorgan.ai" className="size-8 shrink-0 rounded-[21%] drop-shadow-sm dark:hidden" />
            <img src="/brand/am-ai-sage-dark.svg" alt="andrewmorgan.ai" className="hidden size-8 shrink-0 rounded-[21%] dark:block" />
            <div className="leading-none">
              <h1 className="text-sm font-semibold tracking-tight">andrewmorgan.ai</h1>
              <p className="mt-1 font-mono text-[11px] font-medium tracking-tight text-accent">voice</p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={toggle} title="Toggle theme" aria-label="Toggle theme">
            {dark ? <Sun /> : <Moon />}
          </Button>
        </div>
        <ConnectivityCard />
        <SipSetupCard />
      </header>

      <ControlsBar />

      {audioBlocked && (
        <button
          type="button"
          onClick={() => void session.unlockAudio()}
          className="mx-4 mt-2.5 min-h-12 rounded-2xl border border-warning bg-warning/15 text-sm font-semibold text-warning"
        >
          🔇 Audio is blocked by the browser — tap here to enable
        </button>
      )}

      <div className="flex overflow-hidden rounded-xl border border-border bg-card sm:hidden mx-3 mt-2.5" role="tablist">
        {(['chat', 'events'] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={cn(
              'min-h-11 flex-1 text-sm capitalize transition-all duration-200',
              view === v ? 'bg-accent-muted font-semibold text-accent' : 'text-muted-foreground',
            )}
            style={view === v ? { backgroundColor: 'var(--accent-muted)' } : undefined}
          >
            {v}
          </button>
        ))}
      </div>

      <main className="grid min-h-0 flex-1 gap-3 p-3 sm:grid-cols-[minmax(320px,5fr)_minmax(320px,4fr)] sm:p-4">
        <div className={cn('min-h-0', view !== 'chat' && 'max-sm:hidden')}>
          <ConversationPanel />
        </div>
        <div className={cn('min-h-0', view !== 'events' && 'max-sm:hidden')}>
          <EventsPanel />
        </div>
      </main>

      <footer className="pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 text-center text-[11px] text-muted-foreground">
        andrewmorgan.ai · key is kept in your browser's localStorage only
      </footer>
    </div>
  )
}
