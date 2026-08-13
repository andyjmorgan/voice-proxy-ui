/**
 * Conversation: user/assistant turns with tool chips, plus the composer.
 */
import { useEffect, useRef, useState } from 'react'
import { SendHorizonal } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { session } from '@/lib/realtime/session'
import { useStore, type ToolChip as Chip } from '@/store'
import { cn } from '@/lib/utils'

function ToolChipView({ chip }: { chip: Chip }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          'inline-flex max-w-full items-center gap-1.5 rounded-full border bg-secondary px-2.5 py-1 text-xs transition-all duration-200',
          chip.status === 'failed' ? 'border-destructive' : 'border-border hover:border-accent',
        )}
      >
        <span
          className={cn('size-1.5 shrink-0 rounded-full', {
            'animate-pulse bg-warning': chip.status === 'in_progress',
            'bg-success': chip.status === 'completed',
            'bg-destructive': chip.status === 'failed',
          })}
        />
        <span className="truncate font-semibold">{chip.name}</span>
      </button>
      {open && (
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-background p-2.5 font-mono text-[11px] text-secondary-foreground">
          {chip.args}
          {chip.output ? `\n\noutput:\n${chip.output}` : ''}
        </pre>
      )}
    </div>
  )
}

export function ConversationPanel() {
  const turns = useStore((s) => s.turns)
  const clearTurns = useStore((s) => s.clearTurns)
  const wsStatus = useStore((s) => s.wsStatus)
  const [text, setText] = useState('')
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight })
  }, [turns])

  const submit = () => {
    session.sendText(text)
    setText('')
  }

  return (
    <Card className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex items-center border-b border-border px-4 py-2.5 text-[13px] font-semibold">
        Conversation
        <Button variant="ghost" size="sm" className="ml-auto" onClick={clearTurns}>
          Clear
        </Button>
      </div>
      <div ref={bodyRef} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5">
        {turns.length === 0 && (
          <p className="py-8 text-center text-[13px] text-muted-foreground">
            Connect and start talking — transcripts appear here.
          </p>
        )}
        {turns.map((t) => (
          <div key={t.key} className={cn('max-w-[92%]', t.role === 'user' && 'ml-auto')}>
            <div
              className={cn(
                'mb-1 flex items-baseline gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground',
                t.role === 'user' && 'justify-end',
              )}
            >
              {t.role === 'user' ? 'You' : 'Assistant'}
              {t.latencyMs !== undefined && (
                <span className="font-medium normal-case tracking-normal text-accent">{t.latencyMs} ms to audio</span>
              )}
            </div>
            {t.chips.length > 0 && (
              <div className="mb-1.5 flex flex-wrap gap-1.5">
                {t.chips.map((c) => (
                  <ToolChipView key={c.itemId} chip={c} />
                ))}
              </div>
            )}
            {(t.text || t.pending) && (
              <div
                className={cn(
                  'whitespace-pre-wrap break-words rounded-2xl border px-3.5 py-2 leading-relaxed',
                  t.role === 'user' ? 'border-transparent bg-accent/10' : 'border-border bg-secondary',
                  t.pending && 'italic text-muted-foreground',
                  t.error && 'border-destructive',
                )}
              >
                {t.text}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-2 border-t border-border p-2.5">
        <Input
          value={text}
          disabled={wsStatus !== 'connected'}
          placeholder="Type a message and press Enter…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        <Button onClick={submit} disabled={wsStatus !== 'connected' || !text.trim()} size="icon" aria-label="Send">
          <SendHorizonal />
        </Button>
      </div>
    </Card>
  )
}
