import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";

async function assertAdmin(supabase: SupabaseClient<Database>, userId: string) {
  const { data, error } = await supabase
    .from("user_roles")
    .select("id")
    .eq("user_id", userId)
    .eq("role", "admin")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

// ---------- Feedback ----------
export const submitFeedback = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        category: z.enum(["general", "bug", "feature", "content"]).default("general"),
        message: z.string().min(3).max(2000),
        rating: z.number().int().min(1).max(5).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("feedback").insert({
      user_id: context.userId,
      category: data.category,
      message: data.message,
      rating: data.rating ?? null,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listFeedback = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: rows, error } = await context.supabase
      .from("feedback")
      .select("id, user_id, category, message, rating, resolved, created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);

    const userIds = Array.from(new Set((rows ?? []).map((r) => r.user_id).filter(Boolean))) as string[];
    const { data: users, error: usersError } = userIds.length
      ? await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 })
      : { data: { users: [] }, error: null };
    if (usersError) throw new Error(usersError.message);
    const emailById = new Map(users?.users.map((u) => [u.id, u.email ?? ""]));

    return (rows ?? []).map((r) => ({
      ...r,
      email: r.user_id ? emailById.get(r.user_id) ?? "" : "",
    }));
  });

export const resolveFeedback = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z.object({ id: z.string().uuid(), resolved: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase
      .from("feedback")
      .update({ resolved: data.resolved })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ---------- Announcements ----------
export const listAnnouncements = createServerFn({ method: "GET" })
  .handler(async () => {
    const { createClient } = await import("@supabase/supabase-js");
    const supabaseUrl = process.env["SUPABASE_URL"];
    const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!supabaseUrl || !publishableKey) {
      throw new Error("Public database configuration is unavailable.");
    }
    const supabase = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
      global: {
        fetch: (input, init) => {
          const headers = new Headers(init?.headers);
          if (
            publishableKey.startsWith("sb_") &&
            headers.get("Authorization") === `Bearer ${publishableKey}`
          ) {
            headers.delete("Authorization");
          }
          headers.set("apikey", publishableKey);
          return fetch(input, { ...init, headers });
        },
      },
    });
    const { data, error } = await supabase
      .from("announcements")
      .select("id, title, body, audience, created_at")
      .eq("published", true)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const createAnnouncement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        title: z.string().min(2).max(120),
        body: z.string().min(2).max(4000),
        audience: z.enum(["all", "students", "teachers", "parents"]).default("all"),
        published: z.boolean().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase.from("announcements").insert({
      author_id: context.userId,
      title: data.title,
      body: data.body,
      audience: data.audience,
      published: data.published,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteAnnouncement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase.from("announcements").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ---------- Admin analytics ----------
export const adminAnalytics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [{ count: feedback }, { count: openFeedback }, { count: announcements }] =
      await Promise.all([
        context.supabase.from("feedback").select("*", { count: "exact", head: true }),
        context.supabase.from("feedback").select("*", { count: "exact", head: true }).eq("resolved", false),
        context.supabase.from("announcements").select("*", { count: "exact", head: true }),
      ]);

    // These totals span user-private progress tables, so keep them server-only
    // behind the authenticated admin check rather than widening their RLS.
    const [{ count: users }, { count: bookmarks }, { count: hifz }, { data: lastRead }] =
      await Promise.all([
        supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }),
        supabaseAdmin.from("bookmarks").select("*", { count: "exact", head: true }),
        supabaseAdmin.from("hifz_progress").select("*", { count: "exact", head: true }),
        supabaseAdmin.from("last_read").select("updated_at").order("updated_at", { ascending: false }).limit(50),
      ]);

    const now = Date.now();
    const activeToday = (lastRead ?? []).filter((r) => {
      const t = new Date(r.updated_at).getTime();
      return now - t < 1000 * 60 * 60 * 24;
    }).length;

    return {
      users: users ?? 0,
      bookmarks: bookmarks ?? 0,
      hifzEntries: hifz ?? 0,
      feedback: feedback ?? 0,
      openFeedback: openFeedback ?? 0,
      announcements: announcements ?? 0,
      activeToday,
    };
  });
