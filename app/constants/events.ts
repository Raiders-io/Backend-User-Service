import { type ApiEvent, publish as brokerPublish } from '@yosone/broker'
import type { PublicUser } from './user_constants.ts'

export const SERVICE: string = 'user'
export const STREAM_NAME: string = `${SERVICE}.events`

type EventMap = {
  'data.updated': { user: PublicUser }
  'username.updated': { userId: string; username: string }
}

class EventPublisher {
  async publish<K extends keyof EventMap>(type: K, payload: EventMap[K]) {
    const event = {
      type: `${SERVICE}.${type}`,
      payload: { ...payload, date: new Date() },
    }

    brokerPublish(STREAM_NAME, event)
    return event
  }
}

export interface ExamPaperSubmittedEvent {
  examPaperId: string
  examId: string
  examTitle: string
  lessonRelatedId: string | null
  completedAt: string
  studentId: string
  scorePercent: number
  earnedPoints: number
  totalPoints: number
}

export default new EventPublisher()
