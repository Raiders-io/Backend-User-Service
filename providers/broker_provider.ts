import type { ExamPaperSubmittedEvent } from '#constants/events'
import LessonService from '#services/lesson_service'
import UserService from '#services/user_service'
import type { ApplicationService } from '@adonisjs/core/types'
import { type ApiEvent, Broker, consume, MsgCriticalError } from '@yosone/broker'
import StreakService from '#services/streak_service'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'

export default class BrokerProvider {
  constructor(protected app: ApplicationService) {}

  /**
   * Register bindings to the container
   */
  register() {}

  /**
   * The container bindings have booted
   */
  async boot() {}

  /**
   * The application has been booted
   */
  async start() {
    Broker.init({
      group: 'user-api',
      consumer: 'user-consumer',
      redisUrl: process.env.REDIS_URL || 'redis://redis:6379',
      logLevel: 4,
    })
  }

  async handleUserDeleted(event: ApiEvent<any>) {
    const userId: string = event.payload.userId
    if (!userId) return

    const results = await Promise.allSettled([
      UserService.delete(userId),
      LessonService.deleteAllLessonData(userId),
    ])

    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    )

    if (failures.length > 0) {
      const reasons = failures.map((f) => f.reason?.message ?? f.reason).join(' | ')
      throw new MsgCriticalError(`Failed to fully process user deletion for ${userId}: ${reasons}`)
    }
  }

  async handleLessonStarted(event: ApiEvent<any>) {
    const { userId, lessonId } = event.payload
    if (!userId || !lessonId) return
    await LessonService.startLesson(userId, lessonId)
  }

  async handleLessonCompleted(event: ApiEvent<ExamPaperSubmittedEvent>) {
    const { studentId, lessonRelatedId, examId, scorePercent, completedAt } = event.payload
    if (!studentId) return

    await UserService.findEnsuredById(studentId)
    const at = completedAt ? DateTime.fromISO(completedAt) : DateTime.utc()

    await db.transaction(async (trx) => {
      if (lessonRelatedId) {
        await LessonService.completeLesson(studentId, lessonRelatedId, examId, scorePercent, trx)
      }
      await StreakService.recordActivity(studentId, at, trx)
    })

    await UserService.publishUpdated(studentId)
  }

  /**
   * The process has been started
   */
  async ready() {
    consume('auth.events')
      .on('auth.user.deleted', this.handleUserDeleted)
      .on('auth.user.created', async (event: ApiEvent<any>) => {
        const userId: string = event.payload.userId
        if (userId) await UserService.create(userId)
      })
      .start()
    consume('lesson.events').on('lesson.started', this.handleLessonStarted).start()
    consume('exam.events').on('exam.paper.submitted', this.handleLessonCompleted).start()
  }

  /**
   * Preparing to shutdown the app
   */
  async shutdown() {
    Broker.disconnect()
  }
}
