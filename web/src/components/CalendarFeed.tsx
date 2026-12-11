import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Eye, Loader2, Send } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Segmented } from "@/components/ui/segmented"
import { CalendarDot } from "@/components/CalendarSettings"
import { readReply, readSend, toastSend } from "@/lib/send"
import { withWakeHint } from "@/lib/wakeHint"
import type { DisplayCalendar, DisplayConfig } from "@/lib/types"

/**
 * A display's calendar, under its queue's source: which calendars, how many
 * days, a preview of the agenda as it would go out now, and sending it now.
 */
export function CalendarFeed({ display, onSent }: { display: DisplayConfig; onSent: () => void }) {
  const api = `api/displays/${display.id}`
  const [cal, setCal] = useState<DisplayCalendar | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  const load = useCallback(() => {
    fetch(`${api}/calendar`).then(r => r.ok ? r.json() : null).then(c => { if (c) setCal(c) }).catch(() => {})
  }, [api])
  useEffect(load, [load])

  const save = async (patch: Partial<Pick<DisplayCalendar, "calendars" | "days">>) => {
    setCal(c => c && { ...c, ...patch })
    const res = await fetch(`${api}/calendar`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).catch(() => null)
    if (!res?.ok) { toast.error((await readReply(res ?? new Response(null, { status: 502 }))).error); load() }
  }

  if (!cal) return null
  const all = cal.account.calendars ?? []
  const shown = (id: string) => !cal.calendars || cal.calendars.includes(id)
  const toggle = (id: string, on: boolean) => {
    const next = all.filter(c => (c.id === id ? on : shown(c.id))).map(c => c.id)
    if (!next.length) { toast.error("Keep at least one calendar"); return }
    save({ calendars: next.length === all.length ? null : next })
  }

  const openPreview = async () => {
    setPreview(null)
    setPreviewError(null)
    setPreview("loading")
    try {
      const res = await fetch(`${api}/calendar/image?t=${Date.now()}`)
      if (!res.ok) throw new Error((await readReply(res)).error)
      setPreview(URL.createObjectURL(await res.blob()))
    } catch (err) {
      setPreview(null)
      setPreviewError(err instanceof Error ? err.message : "Couldn't draw the calendar")
    }
  }
  const closePreview = () => {
    if (preview && preview !== "loading") URL.revokeObjectURL(preview)
    setPreview(null)
    setPreviewError(null)
  }

  const sendNow = async () => {
    setSending(true)
    try {
      const res = await withWakeHint(display.name, () => fetch(`${api}/providers/apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }))
      toastSend(display.name, await readSend(res))
      onSent()
    } catch (err) {
      toast.error(`Couldn't send the calendar: ${err instanceof Error ? err.message : "Unknown error"}`)
    } finally { setSending(false) }
  }

  const landscape = (((display.rotation ?? 0) % 180) + 180) % 180 === 90

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-background/40 p-2.5">
      <div className="space-y-1.5">
        {all.map(c => (
          <label key={c.id} className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={shown(c.id)} onCheckedChange={v => toggle(c.id, v === true)} aria-label={`Show ${c.name}`} />
            <CalendarDot color={c.color} />
            <span className="truncate">{c.name}</span>
          </label>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Days</span>
        <Segmented
          label="Days ahead"
          value={String(cal.days)}
          onChange={v => save({ days: Number(v) })}
          options={cal.dayChoices.map(d => ({ value: String(d), label: String(d) }))}
        />
      </div>
      <div className="flex gap-1.5">
        <Button variant="outline" size="xs" className="flex-1 gap-1.5" onClick={openPreview}><Eye className="h-3.5 w-3.5" /> Preview</Button>
        <Button size="xs" className="flex-1 gap-1.5" onClick={sendNow} disabled={sending}>
          {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Send now
        </Button>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Each scheduled time draws it again, and it's only sent when something changed. Every update costs the display some battery, so once or twice a day is plenty.
      </p>

      <Dialog open={preview !== null || previewError !== null} onOpenChange={open => { if (!open) closePreview() }}>
        <DialogContent className="max-w-[min(92vw,900px)]">
          <DialogHeader>
            <DialogTitle>{display.name}'s calendar</DialogTitle>
            <DialogDescription>As it would go out now, before the panel's own dithering.</DialogDescription>
          </DialogHeader>
          {previewError ? (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{previewError}</p>
          ) : preview === "loading" ? (
            <p className="flex items-center gap-2 py-10 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the calendar…</p>
          ) : preview && (
            <img src={preview} alt={`${display.name}'s calendar`} className={`mx-auto rounded-md border border-border ${landscape ? "w-full" : "max-h-[70vh]"}`} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
