/** Client public surface (M2 local copy, writes, sync, media). */
export {
  createLocalBus,
  type LocalBus,
  type LocalDbMessage,
  type LocalDbMessageMeta
} from './bus.js';
export { DimsDB, createDimsDB, getDimsDB } from './db/dexie.js';
export {
  INITIAL_SYNC_STATE,
  cardSchedulePatch,
  defaultSettingsRow,
  toReviewLogRecord,
  toStudyCard,
  toStudyDeck,
  toStudyNote,
  toStudySettings
} from './db/mappers.js';
export * from './db/tables.js';
export { createClientStore, type ClientStore } from './write/context.js';
export {
  createLocalWrite,
  type LocalWrite,
  type LocalWriteContext,
  type LocalWriteOptions
} from './write/local-write.js';
export {
  reviewCardLocally,
  type LocalReviewInput,
  type LocalReviewResult
} from './write/actions/review.js';
export { undoLastReviewLocally } from './write/actions/undo.js';
export { resetCardLocally } from './write/actions/reset.js';
export { buryCardsLocally, setCardSuspendedLocally } from './write/actions/card.js';
export { normalizeTags, saveNoteLocally, type SaveNoteInput } from './write/actions/note.js';
export {
  normalizeGroupName,
  saveNoteTypeLocally,
  setNoteStatusLocally,
  updateNoteTypeMetadataLocally,
  upsertDeckLocally,
  upsertSettingsLocally
} from './write/actions/entities.js';
export {
  applyNoteVersionLocally,
  planNoteVersionLocally,
  type ApplyNoteVersionInput,
  type ApplyNoteVersionResult
} from './write/actions/version.js';
export {
  buildQueueForTarget,
  buildQueuesForTargets,
  collectTodayQueueMediaShas,
  countActiveRows,
  getSettings,
  summarizeQueuesForTargets,
  type QueueSummary
} from './repo/index.js';
export {
  applyReviewToSnapshot,
  buildStudySessionQueue,
  loadStudySessionSnapshot,
  summarizeSnapshotFutureDue,
  summarizeSnapshotToday,
  type ReviewSessionUpdate,
  type StudySessionSnapshot
} from './repo/study-session.js';
export {
  MEDIA_CACHE_LIMIT_BYTES,
  cacheMediaFromNetwork,
  enforceMediaCacheLimit,
  getMediaCacheRow,
  markMediaUsed,
  prefetchMedia,
  type FetchedMedia
} from './media/cache.js';
export { attachMedia, MEDIA_MAX_BYTES, MEDIA_PENDING_LIMIT_BYTES } from './media/attach.js';
export {
  browserObjectUrls,
  resolveMediaBlobUrl,
  revokeMediaUrls,
  type ObjectUrlAdapter
} from './media/resolve.js';
export {
  SYNC_PROTOCOL,
  PUSH_BATCH_SIZE,
  type MediaUploadResponse,
  type PullPage,
  type PullParams,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type SyncCounts,
  type SyncOp,
  type SyncOpResult,
  type SyncTable,
  type SyncTransport,
  type TransportResult
} from './sync/protocol.js';
export { createHttpTransport } from './sync/http.js';
export { createSerialLock, navigatorLock, type SyncLock } from './sync/lock.js';
export {
  SyncEngine,
  type Counts,
  type PullProgress,
  type SyncEngineOptions,
  type SyncEngineState,
  type PrefetchScheduler,
  type SyncRunResult,
  type SyncStatus
} from './sync/engine.js';
export { createSyncTriggers, type SyncTriggers, type TimerApi } from './sync/triggers.js';
export { applyPullPage, type ApplyPullOptions, type PullApplyResult } from './sync/pull.js';
export { pushOutbox, reconcileServerCardIds } from './sync/push.js';
export { mediaUploadErrorMessage, uploadPendingMedia } from './sync/media-upload.js';
export { applyOutboxOpLocally } from './sync/reapply.js';
export { getSyncState, patchSyncState } from './sync/state.js';
export {
  adoptPendingForNewDevice,
  applyLoginDevice,
  clearLocalCopy,
  clearPendingDeviceChange,
  discardPendingForNewDevice,
  pendingDeviceChange,
  pendingDeviceWork,
  restoreLocalCopy,
  snapshotLocalCopy,
  type LocalCopySnapshot,
  type LoginDeviceResult,
  type PendingDeviceChange,
  type PendingDeviceWork
} from './session.js';
