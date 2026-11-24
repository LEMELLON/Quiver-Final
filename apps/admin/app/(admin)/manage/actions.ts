'use server'

import { revalidatePath } from 'next/cache'
import { createWarehouseServiceClient } from '@quiver/db/warehouse'
import { auditOrThrow } from '@/lib/audit'
import { bridge } from '@/lib/bridge'
import { requireSuperadmin } from '@/lib/require-admin'

const PURGE_PK = { fact_question_attempts: 'id', fact_feature_events: 'id', fact_aqg_generations: 'aqg_run_id' } as const

const idOf = (fd: FormData) => {
  const id = String(fd.get('id') ?? '')
  if (!id || id.length > 200) throw new Error('missing id')
  return id
}

async function deleteOperational(
  kind: 'user' | 'subject' | 'quiz',
  fd: FormData,
) {
  const supabase = await requireSuperadmin() // re-verify: never trust the page gate alone
  const id = idOf(fd)
  await auditOrThrow(supabase, `delete_operational_${kind}`, id, { label: String(fd.get('meta') ?? '').slice(0, 200) }) // display-only
  await bridge(`delete_${kind}`, id)
  revalidatePath('/manage')
}

export async function deleteUser(fd: FormData) {
  return deleteOperational('user', fd)
}
export async function deleteSubject(fd: FormData) {
  return deleteOperational('subject', fd)
}
export async function deleteQuiz(fd: FormData) {
  return deleteOperational('quiz', fd)
}

export async function purgeTable(fd: FormData) {
  const supabase = await requireSuperadmin()
  const table = idOf(fd) as keyof typeof PURGE_PK
  if (!Object.hasOwn(PURGE_PK, table)) throw new Error('unknown table')
  await auditOrThrow(supabase, 'purge_dw_table', `dw.${table}`, { table })
  const { error } = await createWarehouseServiceClient().schema('dw').from(table).delete().not(PURGE_PK[table], 'is', null)
  if (error) throw new Error(error.message)
  revalidatePath('/manage')
}

// dim_users delete cascades to fact tables with an FK; fact_learning_velocity has none, so delete it explicitly.
export async function purgeUserHash(fd: FormData) {
  const supabase = await requireSuperadmin()
  const hash = idOf(fd)
  await auditOrThrow(supabase, 'purge_dw_user', hash, { user_hash: hash })
  const dw = createWarehouseServiceClient().schema('dw')
  const velocity = await dw.from('fact_learning_velocity').delete().eq('user_hash', hash)
  const dim = await dw.from('dim_users').delete().eq('user_hash', hash)
  const err = velocity.error ?? dim.error
  if (err) throw new Error(err.message)
  revalidatePath('/manage')
}
