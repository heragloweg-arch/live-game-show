/**
 * Edge Function: economy
 * Wallet + rewards + daily bonus (server-authoritative).
 */

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';

const WIN_COINS = 50;
const LOSS_COINS = 15;
const DAILY_BONUS = 25;

serveWithCors(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } }
    );

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Unauthorized' }, 401);

    const { data: { user }, error: authErr } = await supabase.auth.getUser(
      authHeader.replace('Bearer ', '')
    );
    if (authErr || !user) return json({ error: 'Invalid token' }, 401);

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `economy:${action || 'unknown'}`, 30, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);

    if (action === 'get_wallet') {
      const { data } = await supabase.from('profiles').select('id, coins, updated_at').eq('id', user.id).single();
      return json({
        userId: user.id,
        coins: data?.coins ?? 0,
        gems: 0,
        updatedAt: data?.updated_at ?? new Date().toISOString(),
      });
    }

    if (action === 'get_ledger') {
      const limit = Math.min(body.limit ?? 20, 50);
      const { data } = await supabase
        .from('wallet_ledger')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(limit);
      const entries = (data ?? []).map((r: any) => ({
        id: r.id,
        userId: r.user_id,
        type: r.type,
        currency: r.currency,
        amount: r.amount,
        balanceAfter: r.balance_after,
        referenceId: r.reference_id,
        meta: r.meta,
        createdAt: r.created_at,
      }));
      return json({ entries });
    }

    if (action === 'list_cosmetics') {
      const [{ data: catalog, error: catalogError }, { data: owned }, { data: profile }] = await Promise.all([
        supabase.from('cosmetic_catalog').select('id,kind,title,price_coins,metadata,active').eq('active', true).order('price_coins'),
        supabase.from('user_cosmetics').select('cosmetic_id,equipped').eq('user_id', user.id),
        supabase.from('profiles').select('coins').eq('id', user.id).single(),
      ]);
      if (catalogError) return json({ error: catalogError.message }, 500);
      const ownedMap = new Map((owned ?? []).map((row: any) => [row.cosmetic_id, row]));
      return json({
        coins: profile?.coins ?? 0,
        items: (catalog ?? []).map((item: any) => ({
          ...item,
          owned: ownedMap.has(item.id),
          equipped: !!ownedMap.get(item.id)?.equipped,
        })),
      });
    }

    if (action === 'buy_cosmetic') {
      const cosmeticId = String(body.cosmeticId ?? '');
      if (!cosmeticId) return json({ error: 'cosmeticId required' }, 400);
      const { data, error } = await supabase.rpc('purchase_cosmetic_atomic', {
        p_user_id: user.id,
        p_cosmetic_id: cosmeticId,
      });
      if (error) return json({ error: 'تعذر تنفيذ الطلب.', code: 'REQUEST_REJECTED' }, 400);
      return json(data);
    }

    if (action === 'equip_cosmetic') {
      const cosmeticId = String(body.cosmeticId ?? '');
      if (!cosmeticId) return json({ error: 'cosmeticId required' }, 400);
      const { data, error } = await supabase.rpc('equip_cosmetic_atomic', {
        p_user_id: user.id,
        p_cosmetic_id: cosmeticId,
      });
      if (error) return json({ error: 'تعذر تنفيذ الطلب.', code: 'REQUEST_REJECTED' }, 400);
      return json(data);
    }

    if (action === 'weekly_journey') {
      const { data, error } = await supabase.rpc('get_weekly_journey_state', {
        p_user_id: user.id,
      });
      if (error || !data) {
        console.error('[economy] weekly journey state unavailable', error?.message);
        return json({ error: 'تعذر تحميل رحلة الأسبوع حالياً.', code: 'WEEKLY_JOURNEY_UNAVAILABLE' }, 503);
      }
      return json(data);
    }

    if (action === 'weekly_journey_claim') {
      const milestoneDays = Number(body.milestoneDays);
      if (![3, 5, 7].includes(milestoneDays)) {
        return json({ error: 'مرحلة المكافأة الأسبوعية غير صالحة.', code: 'WEEKLY_MILESTONE_INVALID' }, 400);
      }

      const { data, error } = await supabase.rpc('claim_weekly_journey_reward', {
        p_user_id: user.id,
        p_milestone_days: milestoneDays,
      });
      if (error || !data) {
        const message = error?.message ?? '';
        const notReached = /WEEKLY_MILESTONE_NOT_REACHED/i.test(message);
        const invalid = /WEEKLY_MILESTONE_INVALID|WEEKLY_MILESTONE_NOT_CONFIGURED/i.test(message);
        console.error('[economy] weekly journey claim rejected', { milestoneDays, code: notReached ? 'NOT_REACHED' : invalid ? 'INVALID' : 'FAILED' });
        return json({
          error: notReached ? 'أكمل عدد الأيام المطلوب أولاً.' : 'تعذر استلام المكافأة الأسبوعية حالياً.',
          code: notReached ? 'WEEKLY_MILESTONE_NOT_REACHED' : invalid ? 'WEEKLY_MILESTONE_INVALID' : 'WEEKLY_MILESTONE_CLAIM_FAILED',
        }, notReached ? 409 : invalid ? 400 : 503);
      }
      return json({ userId: user.id, ...data });
    }

    if (action === 'daily_bonus') {
      const { data: result, error } = await supabase.rpc('claim_daily_bonus_atomic', {
        p_user_id: user.id,
        p_amount: DAILY_BONUS,
      });
      if (error) return json({ error: 'تعذر تنفيذ الطلب بسبب تعارض في الحالة.', code: 'STATE_CONFLICT' }, 409);
      return json({ userId: user.id, ...(result ?? {}), gems: 0, updatedAt: new Date().toISOString() });
    }

    if (action === 'match_reward') {
      const { matchId } = body;
      if (!matchId) return json({ error: 'matchId required' }, 400);

      // Participant + server winner only
      const { data: matchRow } = await supabase
        .from('matches')
        .select('id, winner_id, status')
        .eq('id', matchId)
        .single();
      if (!matchRow) return json({ error: 'Match not found' }, 404);
      const { data: part } = await supabase
        .from('match_participants')
        .select('user_id')
        .eq('match_id', matchId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (!part) return json({ error: 'Not a participant' }, 403);
      if (!['MATCH_FINISHED', 'FINAL_RESULT'].includes(matchRow.status)) {
        return json({ error: 'Match not finished' }, 409);
      }
      const won = matchRow.winner_id === user.id;
      const draw = matchRow.winner_id == null;

      const amount = draw ? 25 : won ? WIN_COINS : LOSS_COINS;
      const { data: result, error } = await supabase.rpc('claim_match_reward_atomic', {
        p_user_id: user.id,
        p_match_id: matchId,
        p_amount: amount,
      });
      if (error) return json({ error: 'تعذر تنفيذ الطلب بسبب تعارض في الحالة.', code: 'STATE_CONFLICT' }, 409);
      return json({ userId: user.id, ...(result ?? {}), gems: 0, updatedAt: new Date().toISOString(), rewarded: result?.awarded ?? 0 });
    }

    
    if (action === 'ad_reward_prepare') {
      const requestId = String(body.requestId || '');
      const placement = String(body.placement || 'rewarded_extra_coins');
      const boostGroupId = body.boostGroupId ? String(body.boostGroupId) : null;
      const boostSlot = body.boostSlot == null ? null : Number(body.boostSlot);
      const matchId = body.matchId ? String(body.matchId) : null;
      const journeyBranch = body.journeyBranch == null ? null : Number(body.journeyBranch);
      const journeyLeaf = body.journeyLeaf == null ? null : Number(body.journeyLeaf);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return json({ error: 'A valid reward request ID is required' }, 400);
      }
      if (placement !== 'rewarded_extra_coins') return json({ error: 'Unsupported ad reward placement' }, 400);
      const dailySlotId = body.dailySlotId ? String(body.dailySlotId) : null;
      if (dailySlotId) {
        if (boostGroupId || matchId || journeyBranch != null || journeyLeaf != null || boostSlot != null) {
          return json({ error: 'Conflicting rewarded-ad context' }, 400);
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(dailySlotId)) {
          return json({ error: 'A valid Daily slot ID is required' }, 400);
        }
        const { data, error } = await supabase.rpc('prepare_daily_hint_ad_ssv_atomic', {
          p_user_id: user.id,
          p_request_id: requestId,
          p_daily_slot_id: dailySlotId,
        });
        if (error) {
          const capped = /daily ad reward limit/i.test(error.message);
          const pending = /DAILY_HINT_AD_PENDING/i.test(error.message);
          return json({
            error: capped ? 'Daily ad reward limit reached' : pending ? 'A Daily hint ad is already awaiting verification' : 'Unable to prepare Daily hint reward',
            code: capped ? 'CAPPED' : pending ? 'DAILY_HINT_AD_PENDING' : 'DAILY_HINT_AD_PREPARE_FAILED',
          }, capped ? 429 : pending ? 409 : 400);
        }
        return json({ ...(data ?? {}), userId: user.id });
      }

      const rpcArgs: Record<string, unknown> = {
        p_user_id: user.id,
        p_request_id: requestId,
        p_placement: placement,
        p_daily_cap: 12,
      };
      if (boostGroupId) Object.assign(rpcArgs, {
        p_boost_group_id: boostGroupId,
        p_boost_slot: boostSlot,
        p_match_id: matchId,
        p_journey_branch: journeyBranch,
        p_journey_leaf: journeyLeaf,
      });
      const { data, error } = await supabase.rpc('prepare_ad_reward_ssv_atomic', rpcArgs);
      if (error) {
        const capped = /daily ad reward limit/i.test(error.message);
        return json({ error: capped ? 'Daily ad reward limit reached' : 'Unable to prepare verified ad reward', code: capped ? 'CAPPED' : 'PREPARE_FAILED' }, capped ? 429 : 400);
      }
      return json({ ...(data ?? {}), userId: user.id });
    }

    if (action === 'ad_reward_claim') {
      return json({ error: 'Client-side reward claims are disabled; a verified AdMob SSV callback is required', code: 'SSV_REQUIRED' }, 403);
    }

return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    console.error('[economy]', err);
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
