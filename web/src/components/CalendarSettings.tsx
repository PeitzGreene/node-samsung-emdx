import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { ExternalLink, Loader2, LogOut, RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SettingGroup, SettingRow } from "@/components/ui/setting-row"
import { readReply } from "@/lib/send"
import type { CalendarAccount } from "@/lib/types"
import { inkFor } from "../../eink.mjs"

/** A calendar's mark: the panel ink it's drawn in on the display */
export function CalendarDot({ color }: { color: string | null }) {
  const ink = inkFor(color)
  return <span className="h-3 w-3 shrink-0 rounded-full border border-white/20" style={{ background: ink }} />
}

/**
 * The app's iCloud sign-in: an Apple ID and an app-specific password, checked
 * by listing the calendars before anything is saved. The password is never
 * shown again.
 */
export function CalendarSettings() {
  const [account, setAccount] = useState<CalendarAccount | null>(null)
  const [appleId, setAppleId] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState<"signin" | "refresh" | "signout" | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch("api/calendar").then(r => r.ok ? r.json() : null).then(a => { if (a) setAccount(a) }).catch(() => {})
  }, [])
  useEffect(load, [load])

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy("signin")
    setError(null)
    try {
      const res = await fetch("api/calendar", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appleId: appleId.trim(), password }),
      })
      const data = await readReply<CalendarAccount>(res)
      if (!res.ok) throw new Error(data.error)
      setAccount(data)
      setPassword("")
      toast.success(`Signed in. ${data.calendars?.length ?? 0} calendar${data.calendars?.length === 1 ? "" : "s"} found`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't sign in")
    } finally { setBusy(null) }
  }

  const refresh = async () => {
    setBusy("refresh")
    try {
      const res = await fetch("api/calendar/refresh", { method: "POST" })
      const data = await readReply<CalendarAccount>(res)
      if (!res.ok) throw new Error(data.error)
      setAccount(data)
      toast.success("Calendars read again")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't read the calendars")
    } finally { setBusy(null) }
  }

  const signOut = async () => {
    setBusy("signout")
    await fetch("api/calendar", { method: "DELETE" }).catch(() => {})
    setAccount({ connected: false })
    setBusy(null)
    toast.success("Signed out of iCloud. The Apple ID and password are deleted from this app.")
  }

  return (
    <>
      <div className="border-b border-border px-5 pb-3 pt-4 sm:pr-12">
        <h2 className="text-base font-semibold leading-tight">Calendar</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">Your Apple calendars on a display, as an agenda of the coming days</p>
      </div>
      <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {!account ? (
          <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : account.connected ? (
          <>
            <SettingGroup title="iCloud">
              <SettingRow label="Signed in" hint={account.appleId + (account.server ? ` · ${account.server}` : "")}>
                <Button variant="outline" size="sm" className="gap-1.5" onClick={signOut} disabled={!!busy}>
                  {busy === "signout" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />} Sign out
                </Button>
              </SettingRow>
              <SettingRow label="Calendars" hint="Each shows in the panel ink nearest its own color.">
                <Button variant="ghost" size="sm" className="gap-1.5" onClick={refresh} disabled={!!busy} title="Read the list of calendars again, after adding or renaming one">
                  {busy === "refresh" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh
                </Button>
              </SettingRow>
              <ul className="space-y-1.5 px-3.5 pb-3">
                {account.calendars?.map(c => (
                  <li key={c.id} className="flex items-center gap-2.5 text-[13px]"><CalendarDot color={c.color} /> {c.name}</li>
                ))}
              </ul>
            </SettingGroup>
            <p className="px-1 text-xs leading-relaxed text-muted-foreground">
              To show it, open a display's queue and set its source to <span className="text-foreground">Provider → Apple Calendar</span>.
              There you pick its calendars, how many days ahead it shows, and when it updates.
            </p>
          </>
        ) : (
          <form onSubmit={signIn} className="space-y-3">
            <SettingGroup
              title="Sign in to iCloud"
              description="With your Apple ID and an app-specific password: your usual Apple ID password won't work here. An app-specific password is for apps like this one, and can't be used to sign in to your Apple Account. The app only reads calendars with it."
            >
              <SettingRow label="Apple ID" stacked>
                <Input type="email" autoComplete="username" placeholder="name@icloud.com" value={appleId} onChange={e => setAppleId(e.target.value)} />
              </SettingRow>
              <SettingRow label="App-specific password" stacked hint={
                <>
                  Make one at{" "}
                  <a href="https://account.apple.com" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-foreground underline underline-offset-2">
                    account.apple.com <ExternalLink className="h-3 w-3" />
                  </a>
                  {" "}→ Sign-In and Security → App-Specific Passwords. You can revoke it there any time.
                </>
              }>
                <Input type="password" autoComplete="off" placeholder="xxxx-xxxx-xxxx-xxxx" value={password} onChange={e => setPassword(e.target.value)} />
              </SettingRow>
            </SettingGroup>
            {error && <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs leading-relaxed text-muted-foreground">Kept with this app's data, and never shown again.</p>
              <Button type="submit" size="sm" disabled={!!busy || !appleId.trim() || !password.trim()}>
                {busy === "signin" && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Sign in
              </Button>
            </div>
          </form>
        )}
      </div>
    </>
  )
}
