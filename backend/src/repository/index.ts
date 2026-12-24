// The repository module: the one place that knows the table's key formats
// (docs/05-system-design.md, Data model; ADR 0010) and talks to DynamoDB.
export * from './errors.ts';
export * from './keys.ts';
export { decodeCursor, encodeCursor } from './cursor.ts';
export {
  BATCH_WRITE_ATTEMPTS,
  BATCH_WRITE_CONCURRENCY,
  BATCH_WRITE_SIZE,
  COACH_RATING_RETENTION_MONTHS,
  FEEDBACK_RETENTION_MONTHS,
  ITEM_TYPE,
  LABEL_PHOTOS_PER_BEAN,
  LOOKUP_COUNTER_TTL_SECONDS,
  OPEN_FOOD_FACTS_MISS_TTL_SECONDS,
  PENDING_LABEL_PHOTO_TTL_SECONDS,
  PLACEMENT_COUNTER_RETENTION_MONTHS,
  PLACEMENT_WRITE_ATTEMPTS,
  Repository,
  TOMBSTONE_TTL_SECONDS,
  WRITE_RATE_TTL_SECONDS,
} from './repository.ts';
export type { AccountPhotos, AccountTombstone, ExportCoachRating, ExportFeedback, ExportItems, LabelPhoto, ProfileRecord } from './repository.ts';
export type { BeanCatalogueCoffeeRef, BeanRecord, BeanStatus, BrewKeyLayout, ListOptions, NewBean, NewCoachRating, NewFeedback, OpenFoodFactsCacheEntry, Page, PendingLabelPhoto, RepositoryOptions } from './repository.ts';
export {
  IDEMPOTENCY_TTL_SECONDS,
  SYNC_DELETED_PAGE,
  SYNC_DELETED_TTL_SECONDS,
  SYNC_MARKER_SLACK_MS,
  SYNC_OVERLAP_MS,
  SYNC_RESYNC_WINDOW_MS,
} from './repository-types.ts';
export type { ChangePage, ChangeQuery, IdempotencyEntry, IdempotencyWrite } from './repository-sync.ts';
export { REVIEW_QUEUE_INDEX, STREAM_VIEW_TYPE, TABLE_ATTRIBUTES, tableKeySchema } from './table.ts';
export type { TableKeySchema } from './table.ts';
export { SHELF_COMMUNITY_LIMIT } from './repository-shelf-community.ts';
export type { ShelfCommunityScope } from './repository-shelf-community.ts';
export { AggregateRepository } from './aggregate-repository.ts';
export type { AggregateRepositoryOptions, RankedBean, RankingPageRead } from './aggregate-repository.ts';
export type { AggregateRead, BeanAggregateRead, CriterionFigures, ServedAggregate, ServedRange, TopRead } from './aggregate-read.ts';
export { AGGREGATE_BATCH_ATTEMPTS, AGGREGATE_BATCH_CONCURRENCY, AGGREGATE_BATCH_SIZE } from './aggregate-write.ts';
export type { WriteReport } from './aggregate-write.ts';
export { DEFAULT_SCAN_SEGMENTS, SCAN_PAGE_SIZE } from './scan.ts';
export type { RebuildScan, ScanAndRebuild } from './scan.ts';
export type { ExistingAggregates } from './existing-aggregates.ts';
export { AUDIT_ONCE_TTL_SECONDS, AUDIT_RETENTION_MONTHS, AUDIT_WRITE_TIMEOUT_MS, AuditRepository } from './audit-repository.ts';
export type { AuditRepositoryOptions } from './audit-repository.ts';
export { NOTIFICATION_MARKER_TTL_SECONDS, SubscriptionRepository } from './subscription-repository.ts';
export type { ClaimOutcome, NotificationOutcome, SubscriptionRepositoryOptions, SubscriptionWrite } from './subscription-repository.ts';
export { AUDIT_MONTHS, AdminRepository, MAX_COUNTER_DAYS, MAX_COUNTER_ITEMS, MAX_QUERIES_PER_PAGE } from './admin-repository.ts';
export { ValidationRepository } from './validation-repository.ts';
export type { ValidationPage, ValidationRepositoryOptions, ValidationStore } from './validation-repository.ts';
export { AdminWriteRepository, CONFIRMATION_TTL_MS } from './admin-write-repository.ts';
export type { AdminWriteRepositoryOptions, AdminWriteStore } from './admin-write-repository.ts';
export type { AccountView, AdminPage, AdminReadStore, AdminRepositoryOptions, AuditFilter, AuditQuery, ItemCountsOfAccount, ModeratedBean } from './admin-repository.ts';
export { COACH_BRAKE_MARGIN_SECONDS, COACH_SPEND_MARGIN_SECONDS, COACH_STATE_MARGIN_SECONDS, COACH_WRITE_ATTEMPTS, CoachRepository } from './coach-repository.ts';
export type { CoachRepositoryOptions } from './coach-repository.ts';
