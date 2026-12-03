import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { getGuestResumeId } from '@/data/local/guest-store.ts'

export function GuestResumeLink() {
  const [sessionId, setSessionId] = useState<string>()

  useEffect(() => {
    let active = true
    void getGuestResumeId().then((id) => {
      if (active) setSessionId(id)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  if (!sessionId) return null
  return <Button asChild variant="ghost"><Link to={`/session/${sessionId}`}>继续上次学习</Link></Button>
}
