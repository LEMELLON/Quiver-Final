'use client'
import { useEffect, useState } from 'react'
import { createOperationalBrowserClient } from '@quiver/db/operational'

/** Signed URLs (1h) for private `sources` bucket paths; refetched only when the set of paths changes. */
export function useSignedUrls(paths: string[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const key = [...new Set(paths)].sort().join('\n')
  useEffect(() => {
    if (!key) return
    let live = true
    createOperationalBrowserClient().storage.from('sources').createSignedUrls(key.split('\n'), 3600).then(({ data }) => {
      if (live && data) setUrls((u) => ({ ...u, ...Object.fromEntries(data.flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : []))) }))
    })
    return () => { live = false }
  }, [key])
  return urls
}
