import { cookies } from 'next/headers'
import { createOperationalServerClient } from '@quiver/db/operational'

export async function db() {
  return createOperationalServerClient(await cookies())
}
