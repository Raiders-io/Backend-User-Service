# Events and Broker Contract

The User Service communicates asynchronously through a **Redis-backed broker** (`@yosone/broker`). It
publishes its own events to one stream and consumes events from three streams owned by other services.
Events are plain objects with a `type` and a `payload`.

Source for the broker setup: [`providers/broker_provider.ts:22-29`](../providers/broker_provider.ts).

---

## Stream configuration

| Direction | Stream | Consumer / publisher | Source |
|-----------|--------|----------------------|--------|
| Publish | `user.events` | `EventPublisher` | [`app/constants/events.ts:4-5`](../app/constants/events.ts) |
| Consume | `auth.events` | Auth Service | [`providers/broker_provider.ts:66-72`](../providers/broker_provider.ts) |
| Consume | `lesson.events` | Lesson Service | [`providers/broker_provider.ts:73`](../providers/broker_provider.ts) |
| Consume | `exam.events` | Exam Service | [`providers/broker_provider.ts:74`](../providers/broker_provider.ts) |

Broker options, from `Broker.init`:

| Option | Value | Source |
|--------|-------|--------|
| `group` | `user-api` | [`providers/broker_provider.ts:24`](../providers/broker_provider.ts) |
| `consumer` | `user-consumer` | [`providers/broker_provider.ts:25`](../providers/broker_provider.ts) |
| `redisUrl` | `process.env.REDIS_URL`, default `redis://redis:6379` | [`providers/broker_provider.ts:26`](../providers/broker_provider.ts) |
| `logLevel` | `4` | [`providers/broker_provider.ts:27`](../providers/broker_provider.ts) |

Broker lifecycle: `Broker.init` runs in `start()` ([`providers/broker_provider.ts:22-29`](../providers/broker_provider.ts)),
consumers are registered in `ready()` ([`providers/broker_provider.ts:65-75`](../providers/broker_provider.ts)), and
`Broker.disconnect()` runs on shutdown ([`providers/broker_provider.ts:80-82`](../providers/broker_provider.ts)).

---

## Envelope

Published events are built by `EventPublisher.publish` ([`app/constants/events.ts:12-21`](../app/constants/events.ts)):

```json
{
  "type": "user.<event>",
  "payload": { "...fields": "...", "date": "<ISO-8601 timestamp>" }
}
```

- `type` is `user.` followed by the event name.
- `payload` is the event's fields plus `date`, set to `new Date()` at publish time.

Consumed events are read as `ApiEvent` objects, and the handlers read fields from `event.payload`.

---

## Published events (`user.events`)

The publisher's type map is defined at [`app/constants/events.ts:7-10`](../app/constants/events.ts).

### `user.data.updated`

Sent after every successful `PATCH /me`.

**Payload:**

```ts
{
  user: PublicUser   // same shape as GET /api/v1/profile/u/:username
  date: Date
}
```

Source: [`app/services/user_service.ts:101`](../app/services/user_service.ts),
[`app/constants/events.ts:8`](../app/constants/events.ts).

### `user.username.updated`

Sent after `PATCH /me` only when the payload contains a `username`.

**Payload:**

```ts
{
  userId: string     // UUID
  username: string   // new username, lower-cased
  date: Date
}
```

Source: [`app/services/user_service.ts:103-108`](../app/services/user_service.ts),
[`app/constants/events.ts:9`](../app/constants/events.ts).

---

## Consumed events

Each consumer runs as a `consume(stream).on(type, handler).start()` chain. Handlers are in
[`providers/broker_provider.ts:31-60`](../providers/broker_provider.ts). The producers of these events are other services. Their payload
shapes are not defined in this repository, so only the fields read by these handlers are listed.

### `auth.user.created` (stream `auth.events`)

Creates the local `users` row with a temporary username.

| Field read | Type | Required |
|------------|------|----------|
| `payload.userId` | string (UUID) | Yes. The handler does nothing if it is missing. |

Action: `UserService.create(userId)` ([`providers/broker_provider.ts:68-71`](../providers/broker_provider.ts),
[`app/services/user_service.ts:33-37`](../app/services/user_service.ts)).

**Note:** `create` runs an unconditional insert. If the local row already exists, for example because
`GET /me` created it first, the insert fails on the unique `id` and the error is passed to the broker.
See [Drift and notes](#drift-and-notes).

### `auth.user.deleted` (stream `auth.events`)

Deletes the user's local profile and all lesson data.

| Field read | Type | Required |
|------------|------|----------|
| `payload.userId` | string (UUID) | Yes. The handler returns early if it is missing. |

Action: both of the following run in parallel with `Promise.allSettled`
([`providers/broker_provider.ts:35-38`](../providers/broker_provider.ts)):

- `UserService.delete(userId)` ([`app/services/user_service.ts:113-116`](../app/services/user_service.ts)).
- `LessonService.deleteAllLessonData(userId)` ([`app/services/lesson_service.ts:58-63`](../app/services/lesson_service.ts)).

**Failure handling:** if either promise rejects, the handler throws
`MsgCriticalError("Failed to fully process user deletion for <userId>: <reasons>")`
([`providers/broker_provider.ts:44-47`](../providers/broker_provider.ts)). The `MsgCriticalError` class is
imported from `@yosone/broker` ([`providers/broker_provider.ts:4`](../providers/broker_provider.ts)).
Because both calls run regardless, a failure in one does not stop the other.

### `lesson.started` (stream `lesson.events`)

Starts an ongoing lesson for the user.

| Field read | Type | Required |
|------------|------|----------|
| `payload.userId` | string (UUID) | Yes. The handler returns early if it is missing. |
| `payload.lessonId` | string (UUID) | Yes. The handler returns early if it is missing. |

Action: `LessonService.startLesson(userId, lessonId)` ([`providers/broker_provider.ts:50-54`](../providers/broker_provider.ts),
[`app/services/lesson_service.ts:18-23`](../app/services/lesson_service.ts)).

**Drift:** the Lesson Service's own documentation describes `lesson.started` as a one-time broker
boot message with payload `{ "status": "Ok" }` and no `userId` or `lessonId`
(`../Backend-Lesson/docs/events.md:23-35`). That payload does not match this consumer's expectations. With the
Lesson Service's payload, the handler returns early and no lesson is started. Check the producer before
relying on this path.

### `exam.paper.submitted` (stream `exam.events`)

Completes a lesson for the user. It reuses the same handler as the lesson-completion path.

| Field read | Type | Required |
|------------|------|----------|
| `payload.userId` | string (UUID) | Yes. The handler returns early if it is missing. |
| `payload.lessonId` | string (UUID) | Yes. The handler returns early if it is missing. |

Action: `LessonService.completeLesson(userId, lessonId)` ([`providers/broker_provider.ts:56-60`](../providers/broker_provider.ts),
[`app/services/lesson_service.ts:25-34`](../app/services/lesson_service.ts)). That call deletes the
matching `lesson_ongoings` row and creates a `lesson_completeds` row inside one transaction.

---

## Failure handling

| Situation | Behaviour | Source |
|-----------|-----------|--------|
| Publish call | `brokerPublish(...)` is called without `await`. The `@yosone/broker` publisher queues the event in memory, retries up to 5 times with about 1 s delay (defaults), and then drops it when no failure handler is given. A Redis outage does not make `publish` throw. Queued events are lost if the process exits before they are sent. | [`app/constants/events.ts:19`](../app/constants/events.ts), `node_modules/@yosone/broker/dist/broker/publisher.js` |
| `auth.user.deleted` partial failure | Both operations run. Any rejection is aggregated and rethrown as `MsgCriticalError`. | [`providers/broker_provider.ts:35-47`](../providers/broker_provider.ts) |
| Missing required field | Handler returns without error. The event is consumed and nothing is written. | [`providers/broker_provider.ts:33`](../providers/broker_provider.ts), [`:52`](../providers/broker_provider.ts), [`:58`](../providers/broker_provider.ts) |
| Handler throws (other than `MsgCriticalError`) | Passed to the broker library. The library's retry and acknowledgement behaviour is not defined in this repository. | — |
| Redis unreachable at boot | Not handled in this repository. `Broker.init` and `consume(...).start()` are not wrapped. | [`providers/broker_provider.ts:22-29`](../providers/broker_provider.ts) |

---

## Drift and notes

- **`lesson.started` payload mismatch.** Described in the [`lesson.started` section](#lessonstarted-stream-lessonevents).
  The Lesson Service docs and this consumer disagree on the payload.
- **`auth.user.created` is not idempotent.** `UserService.create` does not check for an existing row. Because
  `GET /me` creates the row lazily ([`app/services/user_service.ts:39-41`](../app/services/user_service.ts)),
  the order of events and requests matters.
- **`EventPublisher.publish` returns before the broker confirms.** The return value is the event object, not a
  delivery receipt. Delivery is not confirmed, and a dropped event leaves no trace in this service.
- **Stray debug output.** `uploadAvatar` calls `console.log(e)` on failure ([`app/services/user_service.ts:151-153`](../app/services/user_service.ts)).
- **Redis URL default.** The compose file does not set `REDIS_URL`. The default `redis://redis:6379` is used
  unless the variable is provided. See [`configuration.md`](configuration.md).
