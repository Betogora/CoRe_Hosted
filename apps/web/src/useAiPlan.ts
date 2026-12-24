import React from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiPlan, AiQuotaStatus } from "#core/aiQuota.ts";
import { chooseAiPlan, loadAiQuota } from "#data/aiPlan.ts";
import type { Database } from "#data/database.types.ts";
import type { AiPlanAccess } from "./ui/aiPlanContext.ts";

/** Plan and usage of the signed-in account; whoever shows them asks for a fresh answer. */
export function useAiPlan({ cloud, userId, openPlan }: { cloud: SupabaseClient<Database>; userId: string | null; openPlan: (() => void) | null }): AiPlanAccess {
  const [status, setStatus] = React.useState<AiQuotaStatus | null>(null);
  const [failed, setFailed] = React.useState(false);
  const latest = React.useRef(0);
  const choosing = React.useRef(false);

  // Ahead of the effects in which the screens ask for the new account.
  React.useLayoutEffect(() => {
    latest.current += 1;
    setStatus(null);
    setFailed(false);
  }, [userId]);

  const ask = React.useCallback(async (request: PromiseLike<AiQuotaStatus>) => {
    const id = latest.current += 1;
    const answer = await request;
    if (id !== latest.current) return;
    setStatus(answer);
    setFailed(false);
  }, []);
  const refresh = React.useCallback(() => {
    // A read overtaking the change would bring back the old plan.
    if (userId && !choosing.current) ask(loadAiQuota(cloud)).catch(() => setFailed(true));
  }, [ask, cloud, userId]);
  const choose = React.useCallback(async (plan: AiPlan) => {
    choosing.current = true;
    await ask(chooseAiPlan(cloud, plan)).finally(() => { choosing.current = false; });
  }, [ask, cloud]);

  return React.useMemo(() => ({ status, failed, refresh, choose, openPlan }), [choose, failed, openPlan, refresh, status]);
}
