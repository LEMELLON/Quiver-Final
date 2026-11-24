type Insert = {
  from(table: 'feature_event_outbox'): {
    insert(row: {
      user_id: string
      subject_id: string | null
      event_name: string
      route: string
      payload: Record<string, string | number | boolean>
    }): PromiseLike<unknown>
  }
}

export type TrackEvent = {
  userId: string
  subjectId: string | null
  event: string
  route: string
  payload?: Record<string, string | number | boolean>
}

/** Fire-and-forget telemetry for M6. Never throws and never blocks the UI. */
export function track(sb: Insert, e: TrackEvent): void {
  // An async IIFE runs the insert immediately and turns a synchronous throw into a rejection.
  void (async () => {
    await sb.from('feature_event_outbox').insert({
      user_id: e.userId, subject_id: e.subjectId, event_name: e.event, route: e.route, payload: e.payload ?? {},
    })
  })().catch(() => {}) // telemetry must never break a page
}
