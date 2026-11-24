import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { safeNext } from '@/lib/safe-next'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  if (code) {
    const { error } = await (await db()).auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(origin + safeNext(searchParams.get('next')))
  }
  return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent('Confirmation link is invalid or expired')}`)
}
