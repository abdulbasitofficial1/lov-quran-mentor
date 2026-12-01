import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  BookmarkCheck,
  CalendarDays,
  Check,
  Eye,
  EyeOff,
  Flame,
  History,
  Loader2,
  Pause,
  Play,
  Repeat,
  ShieldCheck,
  Target,
  Trash2,
  Volume2,
} from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { MobileNav } from "@/components/MobileNav";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { useAudioPlayer, type QueueItem } from "@/hooks/use-audio-player";
import { supabase } from "@/integrations/supabase/client";
import { toCleanText } from "@/lib/clean-html";
import {
  assertVerseSequenceMatchesPortion,
  completedCursor,
  currentRevisionPortion,
  getCurrentRevisionStreak,
  parseCompletedPortions,
  parseVerseKey,
  pendingRevisionPortions,
  totalAyahCount,
  type CompletedPortion,
  type RevisionPortion,
} from "@/lib/quran-revision";
import {
  fetchRevisionChapterCounts,
  fetchRevisionPortion,
  fetchRevisionWeakAyahs,
} from "@/lib/quran-revision-api";
import type { QuranVerse } from "@/components/VerseCard";
import type { Tables } from "@/integrations/supabase/types";

const REVISION_TRANSLATIONS = [
  { id: 131, label: "English — Saheeh International" },
  { id: 20, label: "English — Sahih International (alternate)" },
  { id: 97, label: "Urdu — Fateh Muhammad Jalandhari" },
  { id: 158, label: "Urdu — Maududi" },
] as const;
const DAILY_PRESETS = [30, 45, 60, 90] as const;
const revisionPlanKey = (userId: string | undefined) => ["quran-revision-plan", userId] as const;

type RevisionPlan = Tables<"quran_revision_plans">;

export const Route = createFileRoute("/_authenticated/revision")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Quran Revision — Verse Wise Mentor" },
      { name: "description", content: "Follow a saved daily plan through all 6,236 Ayat of the Quran, with Arabic, translations, recitation audio, progress and review history." },
      { property: "og:title", content: "Quran Revision — Verse Wise Mentor" },
      { property: "og:description", content: "A personal, saved Quran revision plan with daily portions, recitation audio, progress and history." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RevisionPage,
});

function parseWeakKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((key): key is string => typeof key === "string" && parseVerseKey(key) !== null))];
}

function localDateString(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatHistoryDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function makeQueue(verses: QuranVerse[]): QueueItem[] {
  return verses.flatMap((verse) => {
    const key = parseVerseKey(verse.verse_key);
    return key ? [{ surah: key.surah, ayah: key.ayah, page: verse.page_number ?? null }] : [];
  });
}

function RevisionPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const audio = useAudioPlayer();
  const queryClient = useQueryClient();
  const [durationChoice, setDurationChoice] = useState<number | "custom">(30);
  const [customDuration, setCustomDuration] = useState("120");
  const [translation, setTranslation] = useState(131);
  const [showArabic, setShowArabic] = useState(true);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) void navigate({ to: "/auth", replace: true });
  }, [authLoading, navigate, user]);

  const countsQuery = useQuery({
    queryKey: ["quran-revision-chapter-counts"],
    enabled: !!user,
    staleTime: 1000 * 60 * 60 * 24,
    queryFn: fetchRevisionChapterCounts,
  });

  const planQuery = useQuery({
    queryKey: revisionPlanKey(user?.id),
    enabled: !!user,
    queryFn: async (): Promise<RevisionPlan | null> => {
      if (!user) throw new Error("Sign in to open your revision plan.");
      const { data, error } = await supabase
        .from("quran_revision_plans")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const plan = planQuery.data ?? null;
  const historyResult = useMemo(() => {
    if (!plan) return { portions: [] as CompletedPortion[], error: null as string | null };
    try {
      return { portions: parseCompletedPortions(plan.completed_portions), error: null };
    } catch {
      return { portions: [] as CompletedPortion[], error: "Saved history is invalid. No new portion can be completed until the plan is repaired." };
    }
  }, [plan]);
  const history = historyResult.portions;
  const weakKeys = useMemo(() => parseWeakKeys(plan?.weak_ayahs), [plan?.weak_ayahs]);
  const totalAyahs = countsQuery.data ? totalAyahCount(countsQuery.data) : 0;
  const cursor = countsQuery.data && !historyResult.error ? completedCursor(history, countsQuery.data) : 0;
  const pendingPortions = useMemo(() => {
    if (!plan || !countsQuery.data || historyResult.error || plan.status === "completed") return [];
    try {
      return pendingRevisionPortions(countsQuery.data, plan.duration_days, history);
    } catch {
      return [];
    }
  }, [countsQuery.data, history, historyResult.error, plan]);
  const portion = pendingPortions[0] ?? null;
  const portionQuery = useQuery({
    queryKey: ["quran-revision-portion", user?.id, plan?.id, portion?.startKey, portion?.endKey, translation],
    enabled: !!user && !!plan && !!portion && !historyResult.error,
    queryFn: async () => {
      if (!portion || !countsQuery.data) throw new Error("No revision portion is assigned yet.");
      const verses = await fetchRevisionPortion(portion, translation);
      assertVerseSequenceMatchesPortion(verses, portion, countsQuery.data);
      return verses;
    },
  });
  const weakQuery = useQuery({
    queryKey: ["quran-revision-weak-verses", user?.id, plan?.id, weakKeys, translation],
    enabled: !!user && !!plan && weakKeys.length > 0,
    queryFn: () => fetchRevisionWeakAyahs(weakKeys, translation),
  });

  const invalidatePlan = async () => {
    await queryClient.invalidateQueries({ queryKey: revisionPlanKey(user?.id) });
  };

  const createPlanMutation = useMutation({
    mutationFn: async (days: number) => {
      if (!user) throw new Error("Sign in to save your revision plan.");
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("Choose a duration from 1 to 365 days.");
      const { data, error } = await supabase
        .from("quran_revision_plans")
        .insert({ user_id: user.id, duration_days: days, start_date: localDateString(), status: "active" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: invalidatePlan,
  });

  const completeMutation = useMutation({
    mutationFn: async () => {
      if (!user || !plan || plan.status !== "active" || !portion || !countsQuery.data) {
        throw new Error("The current revision portion is not ready to complete.");
      }
      const nextHistory: CompletedPortion[] = [
        ...history,
        { ...portion, completedAt: new Date().toISOString() },
      ];
      const nextStatus = completedCursor(nextHistory, countsQuery.data) >= totalAyahs ? "completed" : "active";
      const { error } = await supabase
        .from("quran_revision_plans")
        .update({ completed_portions: nextHistory, status: nextStatus, updated_at: new Date().toISOString() })
        .eq("id", plan.id)
        .eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: invalidatePlan,
  });

  const statusMutation = useMutation({
    mutationFn: async (status: "active" | "paused") => {
      if (!user || !plan) throw new Error("Your saved plan is not available.");
      const { error } = await supabase
        .from("quran_revision_plans")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", plan.id)
        .eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: invalidatePlan,
  });

  const deletePlanMutation = useMutation({
    mutationFn: async () => {
      if (!user || !plan) throw new Error("Your saved revision plan is not available.");
      const { error } = await supabase
        .from("quran_revision_plans")
        .delete()
        .eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      audio.stop();
      queryClient.removeQueries({ queryKey: ["quran-revision-portion", user?.id] });
      queryClient.removeQueries({ queryKey: ["quran-revision-weak-verses", user?.id] });
      setDeleteDialogOpen(false);
      await invalidatePlan();
    },
  });

  const durationDraft = durationChoice === "custom" ? Number(customDuration) : durationChoice;
  const durationIsValid = Number.isInteger(durationDraft) && durationDraft >= 1 && durationDraft <= 365;
  const displayedProgress = totalAyahs > 0 ? Math.min(100, Math.round((cursor / totalAyahs) * 100)) : 0;
  const streak = getCurrentRevisionStreak(history);
  const rangeQueue = useMemo(() => makeQueue(portionQuery.data ?? []), [portionQuery.data]);
  const currentError =
    createPlanMutation.error?.message ??
    completeMutation.error?.message ??
    statusMutation.error?.message ??
    deletePlanMutation.error?.message ??
    null;

  const startRange = (mode?: "ayah" | "surah") => {
    if (!rangeQueue.length) return;
    if (mode) audio.setRepeat(mode);
    void audio.loadQueue(rangeQueue, 0, true);
  };

  const playVerse = (verseKey: string) => {
    const index = rangeQueue.findIndex((item) => `${item.surah}:${item.ayah}` === verseKey);
    const item = rangeQueue[index];
    if (item) void audio.loadQueue([item], 0, true);
  };

  const toggleWeakAyah = async (verseKey: string) => {
    if (!user || !plan || !parseVerseKey(verseKey)) return;
    const nextKeys = weakKeys.includes(verseKey)
      ? weakKeys.filter((key) => key !== verseKey)
      : [...weakKeys, verseKey];
    const { error } = await supabase
      .from("quran_revision_plans")
      .update({ weak_ayahs: nextKeys, updated_at: new Date().toISOString() })
      .eq("id", plan.id)
      .eq("user_id", user.id);
    if (error) {
      await queryClient.invalidateQueries({ queryKey: revisionPlanKey(user.id) });
      throw error;
    }
    await invalidatePlan();
  };

  const handleCreatePlan = () => {
    if (durationIsValid) createPlanMutation.mutate(durationDraft);
  };

  if (authLoading || !user) {
    return (
      <div className="min-h-dvh">
        <SiteNav />
        <p className="mx-auto mt-20 flex max-w-md items-center justify-center gap-2 px-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Opening your private revision plan…
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh pb-28 md:pb-16">
      <SiteNav />
      <main className="mx-auto max-w-6xl px-4 py-8 md:px-6 md:py-12">
        <header className="mb-8 border-b border-border pb-7 md:mb-10">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.3em] text-accent">01 — A steady return</p>
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <h1 className="font-display text-4xl font-semibold text-foreground md:text-5xl">Quran Revision</h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
                A balanced daily path through all 114 Surahs, saved privately to your account.
              </p>
            </div>
            {plan && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <ShieldCheck className="size-4 text-primary" /> Private to your account
              </div>
            )}
          </div>
        </header>

        {(countsQuery.isLoading || planQuery.isLoading) && (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading Quran schedule and saved progress…
          </p>
        )}
        {(countsQuery.error || planQuery.error) && (
          <div role="alert" className="mb-6 border-l-2 border-destructive px-4 py-3 text-sm text-destructive">
            {countsQuery.error?.message ?? planQuery.error?.message ?? "Could not load Quran Revision."}
          </div>
        )}
        {currentError && (
          <div role="alert" className="mb-6 border-l-2 border-destructive px-4 py-3 text-sm text-destructive">
            {currentError}
          </div>
        )}

        {!plan && !planQuery.isLoading && !planQuery.error && (
          <section aria-labelledby="create-plan-title" className="max-w-3xl py-2">
            <div className="mb-6 flex items-start gap-4">
              <span className="grid size-11 shrink-0 place-items-center rounded-full border border-accent/30 bg-accent/10 text-accent">
                <CalendarDays className="size-5" />
              </span>
              <div>
                <h2 id="create-plan-title" className="font-display text-2xl font-semibold text-foreground">Choose your pace</h2>
                <p className="mt-1 text-sm text-muted-foreground">The full Quran is split into evenly sized Ayah ranges in their original order.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Revision plan duration">
              {DAILY_PRESETS.map((days) => (
                <Button
                  key={days}
                  type="button"
                  size="sm"
                  variant={durationChoice === days ? "default" : "outline"}
                  aria-pressed={durationChoice === days}
                  onClick={() => setDurationChoice(days)}
                >
                  {days} days
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant={durationChoice === "custom" ? "default" : "outline"}
                aria-pressed={durationChoice === "custom"}
                onClick={() => setDurationChoice("custom")}
              >
                Custom
              </Button>
            </div>
            {durationChoice === "custom" && (
              <label className="mt-4 block max-w-xs text-sm text-muted-foreground" htmlFor="custom-duration">
                Number of days (1–365)
                <Input
                  id="custom-duration"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={customDuration}
                  onChange={(event) => setCustomDuration(event.target.value)}
                  className="mt-2 border-border bg-background text-foreground"
                />
              </label>
            )}
            {!durationIsValid && durationChoice === "custom" && (
              <p className="mt-2 text-sm text-destructive">Enter a whole number from 1 to 365.</p>
            )}
            <Button
              type="button"
              className="mt-5"
              disabled={!durationIsValid || createPlanMutation.isPending || !countsQuery.data}
              onClick={handleCreatePlan}
            >
              {createPlanMutation.isPending ? <Loader2 className="animate-spin" /> : <Target />}
              Create {durationDraft}-day plan
            </Button>
          </section>
        )}

        {plan && countsQuery.data && !planQuery.isLoading && (
          <>
            <section aria-label="Revision progress" className="mb-9">
              <div className="grid grid-cols-2 border-y border-border md:grid-cols-4">
                <Stat icon={<Target className="size-4" />} label="Complete" value={`${displayedProgress}%`} />
                <Stat icon={<Check className="size-4" />} label="Ayat reviewed" value={`${cursor.toLocaleString()} / ${totalAyahs.toLocaleString()}`} />
                <Stat icon={<Flame className="size-4" />} label="Current streak" value={`${streak} ${streak === 1 ? "day" : "days"}`} />
                <Stat icon={<CalendarDays className="size-4" />} label="Plan length" value={`${plan.duration_days} days`} />
              </div>
              <div className="mt-4 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>{Math.max(0, totalAyahs - cursor).toLocaleString()} Ayat remain in the full Quran</span>
                <span>{history.length} completed portions</span>
              </div>
              <div
                role="progressbar"
                aria-label="Overall Quran revision progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={displayedProgress}
                className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${displayedProgress}%` }} />
              </div>
            </section>

            <div className="mb-10 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
              <div className="flex items-center gap-2 text-sm">
                <span className={`size-2 rounded-full ${plan.status === "active" ? "bg-primary" : plan.status === "paused" ? "bg-accent" : "bg-muted-foreground"}`} />
                <span className="font-medium capitalize text-foreground">{plan.status}</span>
                {plan.status === "active" && <span className="text-muted-foreground">· unfinished Ayat stay assigned until completed</span>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {plan.status === "active" && (
                  <Button type="button" variant="outline" size="sm" disabled={statusMutation.isPending} onClick={() => statusMutation.mutate("paused")}>
                    {statusMutation.isPending ? <Loader2 className="animate-spin" /> : <Pause />}
                    Pause plan
                  </Button>
                )}
                {plan.status === "paused" && (
                  <Button type="button" variant="outline" size="sm" disabled={statusMutation.isPending} onClick={() => statusMutation.mutate("active")}>
                    {statusMutation.isPending ? <Loader2 className="animate-spin" /> : <Play />}
                    Resume plan
                  </Button>
                )}
                {plan.status === "completed" && (
                  <Button type="button" variant="outline" size="sm" disabled={createPlanMutation.isPending} onClick={() => createPlanMutation.mutate(plan.duration_days)}>
                    {createPlanMutation.isPending ? <Loader2 className="animate-spin" /> : <Target />}
                    Start another plan
                  </Button>
                )}
                <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="outline" size="sm" className="border-destructive/40 text-destructive hover:bg-destructive/10">
                      <Trash2 /> Delete plan
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete your Quran Revision data?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This permanently removes your saved revision plans, completed portions, history, and Weak Ayat. It will not affect another user or your Hifz progress.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    {deletePlanMutation.error && (
                      <p role="alert" className="text-sm text-destructive">{deletePlanMutation.error.message}</p>
                    )}
                    <AlertDialogFooter>
                      <AlertDialogCancel disabled={deletePlanMutation.isPending}>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        disabled={deletePlanMutation.isPending}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={(event) => {
                          event.preventDefault();
                          deletePlanMutation.mutate();
                        }}
                      >
                        {deletePlanMutation.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />}
                        Delete my revision data
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>

            {historyResult.error && <p role="alert" className="mb-8 text-sm text-destructive">{historyResult.error}</p>}

            {plan.status !== "completed" && portion && !historyResult.error && (
              <section aria-labelledby="today-title" className="mb-12">
                <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-[0.3em] text-accent">02 — Current portion · Day {portion.day}</p>
                    <h2 id="today-title" className="font-display text-2xl font-semibold text-foreground md:text-3xl">Today’s assigned Ayat</h2>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {portion.startKey} — {portion.endKey} <span aria-hidden="true">·</span> {portion.ayahCount.toLocaleString()} Ayat
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={!rangeQueue.length} onClick={() => startRange()}>
                      <Play /> Play range
                    </Button>
                    <Button type="button" size="sm" variant={audio.repeat === "ayah" ? "default" : "outline"} aria-pressed={audio.repeat === "ayah"} onClick={() => audio.setRepeat(audio.repeat === "ayah" ? "none" : "ayah")}>
                      <Repeat /> Repeat Ayah
                    </Button>
                    <Button type="button" size="sm" variant={audio.repeat === "surah" ? "default" : "outline"} aria-pressed={audio.repeat === "surah"} onClick={() => {
                      const nextMode = audio.repeat === "surah" ? "none" : "surah";
                      audio.setRepeat(nextMode);
                      if (nextMode === "surah") startRange();
                    }}>
                      <Repeat /> Repeat range
                    </Button>
                    <Button type="button" size="sm" variant="outline" aria-pressed={!showArabic} onClick={() => setShowArabic((shown) => !shown)}>
                      {showArabic ? <EyeOff /> : <Eye />}
                      {showArabic ? "Hide Arabic" : "Show Arabic"}
                    </Button>
                  </div>
                </div>

                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-y border-border py-3">
                  <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="revision-translation">
                    Translation
                    <select
                      id="revision-translation"
                      value={translation}
                      onChange={(event) => setTranslation(Number(event.target.value))}
                      className="max-w-[min(70vw,19rem)] rounded-md border border-input bg-background px-3 py-2 text-sm font-normal normal-case tracking-normal text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {REVISION_TRANSLATIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                    </select>
                  </label>
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Volume2 className="size-4 text-primary" /> {audio.reciter.name} · controls in the player below
                  </p>
                </div>

                {plan.status === "paused" && (
                  <p className="mb-4 border-l-2 border-accent px-4 py-2 text-sm text-muted-foreground">Your plan is paused. Resume it when you are ready; this portion is saved.</p>
                )}
                {portionQuery.isLoading && (
                  <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading the assigned Ayat…</p>
                )}
                {portionQuery.error && (
                  <div role="alert" className="mb-5 border-l-2 border-destructive px-4 py-3 text-sm text-destructive">
                    {portionQuery.error.message} Refresh the page to retry.
                  </div>
                )}

                <div className="divide-y divide-border">
                  {(portionQuery.data ?? []).map((verse) => (
                    <RevisionVerse
                      key={verse.verse_key}
                      verse={verse}
                      showArabic={showArabic}
                      weak={weakKeys.includes(verse.verse_key)}
                      playing={audio.currentKey === verse.verse_key && audio.playing}
                      onPlay={() => playVerse(verse.verse_key)}
                      onPause={() => audio.pause()}
                      onToggleWeak={() => void toggleWeakAyah(verse.verse_key)}
                    />
                  ))}
                </div>

                {portionQuery.data && (
                  <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
                    <p className="text-sm text-muted-foreground">
                      {plan.status === "paused" ? "Resume the plan before completing this portion." : "The next portion stays locked until this range is complete."}
                    </p>
                    <Button
                      type="button"
                      disabled={plan.status !== "active" || completeMutation.isPending || history.length >= totalAyahs}
                      onClick={() => completeMutation.mutate()}
                    >
                      {completeMutation.isPending ? <Loader2 className="animate-spin" /> : <Check />}
                      Mark today complete
                    </Button>
                  </div>
                )}
              </section>
            )}

            {plan.status === "completed" && (
              <section className="mb-12 border-y border-primary/30 py-8">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.3em] text-primary">All portions complete</p>
                <h2 className="font-display text-3xl font-semibold text-foreground">You have revised the entire Quran.</h2>
                <p className="mt-2 text-sm text-muted-foreground">Your completed plan and history remain saved.</p>
              </section>
            )}

            {!portion && plan.status !== "completed" && !historyResult.error && !countsQuery.isLoading && (
              <p className="mb-10 text-sm text-muted-foreground">Your next assigned portion is being prepared.</p>
            )}

            <section aria-labelledby="weak-title" className="mb-12 border-t border-border pt-7">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-[0.3em] text-accent">03 — Revisit with care</p>
                  <h2 id="weak-title" className="font-display text-2xl font-semibold text-foreground">Weak Ayat</h2>
                </div>
                <span className="text-sm text-muted-foreground">{weakKeys.length} saved for extra review</span>
              </div>
              {weakKeys.length === 0 ? (
                <p className="text-sm text-muted-foreground">Mark a difficult Ayah with the bookmark beside it; it will stay here for extra practice.</p>
              ) : (
                <>
                  {weakQuery.isLoading && <p className="py-3 text-sm text-muted-foreground">Loading saved Ayat…</p>}
                  {weakQuery.error && <p role="alert" className="py-3 text-sm text-destructive">{weakQuery.error.message}</p>}
                  {weakQuery.data && (
                    <div className="divide-y divide-border">
                      {weakQuery.data.map((verse) => (
                        <RevisionVerse
                          key={`weak-${verse.verse_key}`}
                          verse={verse}
                          showArabic
                          weak
                          playing={audio.currentKey === verse.verse_key && audio.playing}
                          onPlay={() => {
                            const queue = makeQueue([verse]);
                            void audio.loadQueue(queue, 0, true);
                          }}
                          onPause={() => audio.pause()}
                          onToggleWeak={() => void toggleWeakAyah(verse.verse_key)}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>

            <section aria-labelledby="history-title" className="border-t border-border pt-7">
              <div className="mb-4 flex items-end justify-between gap-3">
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-[0.3em] text-accent">04 — Your record</p>
                  <h2 id="history-title" className="font-display text-2xl font-semibold text-foreground">Revision history</h2>
                </div>
                <History className="size-5 text-muted-foreground" />
              </div>
              {history.length === 0 ? (
                <p className="text-sm text-muted-foreground">Completed portions will appear here with their dates.</p>
              ) : (
                <ol className="divide-y divide-border">
                  {[...history].reverse().map((item) => (
                    <li key={`${item.day}-${item.startIndex}`} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <span className="font-medium text-foreground">Day {item.day} <span className="font-normal text-muted-foreground">· {item.startKey} — {item.endKey} · {item.ayahCount} Ayat</span></span>
                      <time className="text-xs text-muted-foreground" dateTime={item.completedAt}>{formatHistoryDate(item.completedAt)}</time>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </main>
      <MobileNav />
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex min-h-24 flex-col justify-center border-b border-border px-3 py-4 first:pl-0 even:border-l even:pl-4 md:border-b-0 md:even:border-l md:last:border-l">
      <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">{icon}<span>{label}</span></div>
      <p className="text-lg font-semibold text-foreground md:text-xl">{value}</p>
    </div>
  );
}

function RevisionVerse({
  verse,
  showArabic,
  weak,
  playing,
  onPlay,
  onPause,
  onToggleWeak,
}: {
  verse: QuranVerse;
  showArabic: boolean;
  weak: boolean;
  playing: boolean;
  onPlay: () => void;
  onPause: () => void;
  onToggleWeak: () => void;
}) {
  const arabicText = verse.text_uthmani ?? verse.text_indopak ?? "";
  return (
    <article className="py-5 first:pt-2 last:pb-2">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{verse.verse_key}</span>
        <div className="flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" onClick={playing ? onPause : onPlay} aria-label={playing ? `Pause ${verse.verse_key}` : `Play ${verse.verse_key}`}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <Button type="button" size="icon" variant={weak ? "default" : "outline"} aria-pressed={weak} onClick={onToggleWeak} aria-label={weak ? `Remove ${verse.verse_key} from Weak Ayat` : `Save ${verse.verse_key} as a Weak Ayah`}>
            {weak ? <BookmarkCheck /> : <Bookmark />}
          </Button>
        </div>
      </div>
      {showArabic ? (
        <p dir="rtl" lang="ar" className="font-uthmani text-right text-3xl leading-[2.1] text-foreground md:text-4xl">
          {arabicText}
        </p>
      ) : (
        <p className="rounded-sm border border-dashed border-border px-4 py-3 text-center text-sm text-muted-foreground">Arabic hidden for self-test</p>
      )}
      {verse.translations?.[0]?.text && (
        <p className="mt-3 text-sm leading-7 text-muted-foreground">{toCleanText(verse.translations[0].text)}</p>
      )}
    </article>
  );
}