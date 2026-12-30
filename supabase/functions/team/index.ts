/**
 * Teams — manage roster + queue team vs team (1–10 per side)
 */
import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}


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
    const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''));
    if (authErr || !user) return json({ error: 'Invalid token' }, 401);

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `team:${action || 'unknown'}`, 30, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);

    if (action === 'my_team') {
      const { data: mem } = await supabase.from('team_members').select('team_id, role').eq('user_id', user.id).maybeSingle();
      if (!mem) return json({ team: null });
      const { data: team } = await supabase.from('teams').select('*').eq('id', mem.team_id).single();
      const { data: members } = await supabase
        .from('team_members')
        .select('user_id, role, joined_at, profile:profiles(username, display_name, avatar_url)')
        .eq('team_id', mem.team_id);
      return json({ team, role: mem.role, members: members ?? [] });
    }

    if (action === 'create') {
      const name = String(body.name || 'فريق قدها').slice(0, 40);
      const maxMembers = Math.min(10, Math.max(1, Number(body.maxMembers) || 5));
      const { data, error } = await supabase.rpc('create_team_atomic', {
        p_user_id: user.id,
        p_name: name,
        p_max_members: maxMembers,
      });
      if (error) {
        if (error.message.includes('USER_ALREADY_IN_TEAM')) {
          return json({ error: 'أنت عضو أو مالك في فريق بالفعل. اترك الفريق الحالي أولاً.', code: 'USER_ALREADY_IN_TEAM' }, 409);
        }
        if (error.message.includes('INVALID_TEAM_CAPACITY')) {
          return json({ error: 'حجم الفريق يجب أن يكون بين عضو واحد وعشرة أعضاء.', code: 'INVALID_TEAM_CAPACITY' }, 400);
        }
        console.error('[team] atomic create failed', error);
        return json({ error: 'تعذر إنشاء الفريق بأمان. حاول مرة أخرى.', code: 'TEAM_CREATE_FAILED' }, 503);
      }
      return json({ team: data?.team });
    }

    if (action === 'join') {
      const code = String(body.code || '').trim().toUpperCase();
      if (!code) return json({ error: 'رمز الفريق مطلوب' }, 400);
      const { data, error } = await supabase.rpc('join_team_atomic', {
        p_user_id: user.id,
        p_invite_code: code,
      });
      if (error) {
        if (error.message.includes('TEAM_NOT_FOUND')) return json({ error: 'رمز غير صالح' }, 404);
        if (error.message.includes('TEAM_FULL')) return json({ error: 'الفريق ممتلئ' }, 409);
        if (error.message.includes('USER_ALREADY_IN_TEAM')) return json({ error: 'أنت عضو في الفريق بالفعل.' }, 409);
        if (error.message.includes('TEAM_MATCH_ACTIVE')) return json({ error: 'لا يمكن تغيير أعضاء الفريق أثناء مباراة نشطة.' }, 409);
        if (error.message.includes('TEAM_TOURNAMENT_LOCKED')) return json({ error: 'قائمة الفريق مثبتة بسبب بطولة جارية أو مكافآت لم تُسوَّ بعد.' }, 409);
        if (error.message.includes('TEAM_HISTORY_LOCKED')) return json({ error: 'لا يمكن حذف فريق له سجل منافسات قبل تعيين عضو آخر مالكاً.' }, 409);
        return json({ error: 'تعذر الانضمام إلى الفريق بأمان.' }, 503);
      }
      return json({ team: data?.team, alreadyJoined: data?.alreadyJoined === true });
    }

    if (action === 'leave') {
      const { data, error } = await supabase.rpc('leave_team_atomic', {
        p_user_id: user.id,
      });
      if (error) {
        if (error.message.includes('TEAM_MATCH_ACTIVE')) return json({ error: 'لا يمكنك مغادرة الفريق أثناء مباراة نشطة.' }, 409);
        if (error.message.includes('TEAM_TOURNAMENT_LOCKED')) return json({ error: 'لا يمكنك مغادرة الفريق أثناء بطولة جارية أو قبل تسوية جوائزها.' }, 409);
        if (error.message.includes('TEAM_HISTORY_LOCKED')) return json({ error: 'يحتوي الفريق على سجل مباريات؛ عيّن عضواً آخر مالكاً قبل المغادرة.' }, 409);
        console.error('[team] atomic leave failed', error);
        return json({ error: 'تعذر مغادرة الفريق بأمان.' }, 503);
      }
      return json(data ?? { ok: true });
    }

    if (action === 'set_size') {
      const size = Math.min(10, Math.max(1, Number(body.maxMembers) || 5));
      const { data, error } = await supabase.rpc('set_team_capacity_atomic', {
        p_user_id: user.id,
        p_max_members: size,
      });
      if (error) {
        if (error.message.includes('TEAM_OWNER_REQUIRED')) return json({ error: 'المالك فقط يمكنه تعديل سعة الفريق.' }, 403);
        if (error.message.includes('TEAM_CAPACITY_BELOW_ROSTER')) return json({ error: 'لا يمكن تقليل السعة عن عدد الأعضاء الحالي.' }, 409);
        if (error.message.includes('TEAM_TOURNAMENT_LOCKED')) return json({ error: 'لا يمكن تعديل السعة أثناء بطولة جارية أو قبل تسوية جوائزها.' }, 409);
        console.error('[team] atomic capacity update failed', error);
        return json({ error: 'تعذر تعديل سعة الفريق بأمان.' }, 503);
      }
      return json(data);
    }

    if (action === 'queue') {
      const difficulty = ['easy', 'normal', 'hard'].includes(body.difficulty) ? body.difficulty : 'normal';
      const { data: mem } = await supabase.from('team_members').select('team_id, role').eq('user_id', user.id).maybeSingle();
      if (!mem) return json({ error: 'انضم لفريق أولاً' }, 400);
      if (mem.role !== 'owner') return json({ error: 'قائد الفريق فقط يبدأ الطابور' }, 403);

      const { data, error } = await supabase.rpc('queue_team_match_atomic', {
        p_user_id: user.id,
        p_team_id: mem.team_id,
        p_difficulty: difficulty,
      });
      if (error) {
        if (error.message.includes('TEAM_TOURNAMENT_LOCKED')) return json({ error: 'الفريق مسجل في بطولة ولا يمكن إدخاله في طابور آخر الآن.' }, 409);
        if (error.message.includes('TEAM_QUEUE_ROSTER_MISMATCH')) return json({ error: 'تغيرت قائمة الفريق؛ حدّث بيانات الفريق ثم أعد المحاولة.' }, 409);
        console.error('[team] atomic queue failed', error);
        return json({ error: 'تعذر إتمام مطابقة الفريق بأمان. حاول مرة أخرى.' }, 503);
      }
      if (!data || !['queued', 'matched'].includes(data.status)) {
        console.error('[team] unexpected atomic queue response', data);
        return json({ error: 'تعذر إتمام مطابقة الفريق بأمان. حاول مرة أخرى.' }, 503);
      }
      if (data.status === 'matched') return json({ status: 'matched', matchId: data.matchId, alreadyMatched: !!data.alreadyMatched });
      if (data.reason === 'NOT_ENOUGH_PLAYABLE_CHALLENGES') {
        return json({ status: 'queued', teamSize: data.teamSize, code: data.reason, message: 'نبحث عن منافس؛ لا تتوفر حاليًا خمس جولات معتمدة.' });
      }
      return json({ status: 'queued', teamSize: data.teamSize, message: 'بانتظار فريق منافس…' });
    }

    if (action === 'queue_status') {
      const { data: mem } = await supabase.from('team_members').select('team_id').eq('user_id', user.id).maybeSingle();
      if (!mem) return json({ status: 'idle' });
      const { data: q } = await supabase.from('team_match_queue').select('*').eq('team_id', mem.team_id).maybeSingle();
      if (!q) return json({ status: 'idle' });
      if (q.status === 'matched') {
        const { data: match } = q.match_id
          ? await supabase.from('matches').select('status').eq('id', q.match_id).maybeSingle()
          : { data: null };
        if (match && ['VS', 'ROUND_STARTING', 'ROUND_ACTIVE'].includes(match.status)) {
          return json({ status: 'matched', matchId: q.match_id, teamSize: q.team_size });
        }
        let staleQueueDelete = supabase.from('team_match_queue').delete()
          .eq('team_id', mem.team_id)
          .eq('status', 'matched');
        staleQueueDelete = q.match_id
          ? staleQueueDelete.eq('match_id', q.match_id)
          : staleQueueDelete.is('match_id', null);
        await staleQueueDelete;
        return json({ status: 'idle' });
      }
      return json({ status: q.status, matchId: q.match_id, teamSize: q.team_size });
    }

    if (action === 'cancel_queue') {
      const { data: mem } = await supabase.from('team_members').select('team_id, role').eq('user_id', user.id).maybeSingle();
      if (!mem) return json({ status: 'idle' });
      if (mem.role !== 'owner') return json({ error: 'قائد الفريق فقط يمكنه إلغاء الطابور.' }, 403);
      const { data: queue } = await supabase.from('team_match_queue').select('status, match_id').eq('team_id', mem.team_id).maybeSingle();
      if (!queue) return json({ status: 'idle' });
      if (queue.status === 'matched') {
        const { data: match } = queue.match_id
          ? await supabase.from('matches').select('status').eq('id', queue.match_id).maybeSingle()
          : { data: null };
        if (match && ['VS', 'ROUND_STARTING', 'ROUND_ACTIVE'].includes(match.status)) {
          return json({ error: 'تم العثور على مباراة بالفعل؛ لا يمكن إلغاء المطابقة.' }, 409);
        }
        let staleQueueDelete = supabase.from('team_match_queue').delete()
          .eq('team_id', mem.team_id)
          .eq('status', 'matched');
        staleQueueDelete = queue.match_id
          ? staleQueueDelete.eq('match_id', queue.match_id)
          : staleQueueDelete.is('match_id', null);
        const { error } = await staleQueueDelete;
        if (error) return json({ error: 'تعذر تنظيف حالة المطابقة القديمة.' }, 503);
        return json({ status: 'cancelled' });
      }
      const { error } = await supabase.from('team_match_queue').delete().eq('team_id', mem.team_id).eq('status', 'queued');
      if (error) return json({ error: 'تعذر إلغاء الطابور.' }, 503);
      return json({ status: 'cancelled' });
    }


    if (action === 'pickup') {
      const desired = Math.min(10, Math.max(1, Number(body.desiredSize) || 5));
      const difficulty = ['easy', 'normal', 'hard'].includes(body.difficulty) ? body.difficulty : 'normal';
      const { data, error } = await supabase.rpc('join_team_pickup_atomic', {
        p_user_id: user.id,
        p_desired_size: desired,
        p_difficulty: difficulty,
      });
      if (error) {
        if (error.message?.includes('TEAM_OWNER_CANNOT_PICKUP')) {
          return json({ error: 'انقل ملكية فريقك الحالي أو اتركه قبل الدخول إلى التجميع السريع.' }, 409);
        }
        if (error.message?.includes('TEAM_TOURNAMENT_LOCKED')) {
          return json({ error: 'لا يمكن تغيير عضويتك أثناء بطولة جارية أو قبل تسوية جوائزها.' }, 409);
        }
        if (error.message?.includes('TEAM_MATCH_ACTIVE')) {
          return json({ error: 'لا يمكن تغيير عضويتك أثناء مباراة فريق نشطة.' }, 409);
        }
        console.error('[team] atomic pickup failed', error);
        return json({ error: 'تعذر تجميع الفريق بأمان. حاول مرة أخرى.' }, 503);
      }
      if (!data) return json({ error: 'تعذر قراءة حالة التجميع.' }, 503);
      if (data.status === 'team_ready') {
        return json({ status: 'team_ready', teamId: data.teamId, size: data.size, message: 'اكتمل الفريق — اطلب المباراة من القائد' });
      }
      return json({ status: 'waiting', size: data.size, waiting: data.waiting ?? 0, need: data.need ?? desired });
    }

    if (action === 'pickup_cancel') {
      await supabase.from('team_pickup_queue').delete().eq('user_id', user.id);
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});
