import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createWarehouseServerClient } from '@quiver/db/warehouse'

async function logout() {
  'use server'
  await createWarehouseServerClient(await cookies()).auth.signOut()
  redirect('/login')
}

export default function AdminHome() {
  return (
    <main className="mx-auto max-w-3xl p-8">
      <div className="card flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-balance">Dashboards arrive in M6</h1>
        <form action={logout}>
          <button className="btn">Log out</button>
        </form>
      </div>
    </main>
  )
}
