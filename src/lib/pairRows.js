import { supabase } from './supabase'

export async function resultOf(query) {
  const {data,error} = await query
  if (error) throw error
  return data
}

// Both consumers use exactly the same scope, ordering and complete records.
// A shorter query (e.g. the four recent photos) has its own cache entry.
export function pairRows(cache, table, uid, pid, force=false) {
  return cache.load(table, () => {
    const ids = [uid,pid].filter(Boolean)
    const query = supabase.from(table).select('*').in('user_id',ids)
    if (table !== 'calendar_events') query.order('created_at',{ascending:false})
    return resultOf(query)
  }, force)
}
