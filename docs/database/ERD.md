# Entity relationship diagram

Reflects the actual 19 Prisma models. Composite owner FKs use the same userId on both sides. Optional source-post relation is SET NULL; mandatory destination references remain RESTRICT.

```mermaid
erDiagram
  User {
    String id PK
    String displayName
    String email
    String passwordHash
    String avatarUrl
    UserRole role
    UserStatus status
    DateTime emailVerifiedAt
    DateTime lastLoginAt
    DateTime createdAt
    DateTime updatedAt
  }
  AuthSession {
    String id PK
    String userId
    String refreshTokenHash
    DateTime expiresAt
    DateTime revokedAt
    DateTime createdAt
  }
  User ||--o{ AuthSession : "user (userId)"
  AuthChallenge {
    String id PK
    String userId
    AuthChallengePurpose purpose
    String tokenHash
    DateTime expiresAt
    DateTime usedAt
    DateTime createdAt
  }
  User ||--o{ AuthChallenge : "user (userId)"
  FacebookAccount {
    String id PK
    String userId
    String facebookUid
    String displayName
    String avatarUrl
    FacebookConnectionType connectionType
    FacebookAccountStatus status
    String credentialEncrypted
    DateTime lastConnectedAt
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ FacebookAccount : "user (userId)"
  FacebookPage {
    String id PK
    String userId
    String facebookAccountId
    String pageUid
    String pageName
    String avatarUrl
    String pageUrl
    Boolean canPublish
    String credentialEncrypted
    DateTime archivedAt
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ FacebookPage : "user (userId)"
  FacebookAccount ||--o{ FacebookPage : "account (facebookAccountId, userId)"
  FacebookGroup {
    String id PK
    String userId
    String groupUid
    String groupName
    String groupUrl
    String avatarUrl
    Int memberCount
    Boolean requiresApproval
    String notes
    DateTime archivedAt
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ FacebookGroup : "user (userId)"
  GroupCollection {
    String id PK
    String userId
    String name
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ GroupCollection : "user (userId)"
  GroupCollectionItem {
    String collectionId
    String groupId
    String userId
    DateTime createdAt
  }
  GroupCollection ||--o{ GroupCollectionItem : "collection (collectionId, userId)"
  FacebookGroup ||--o{ GroupCollectionItem : "group (groupId, userId)"
  Post {
    String id PK
    String userId
    Int slotNumber
    String savedName
    String content
    String linkUrl
    PostStatus status
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ Post : "user (userId)"
  MediaFile {
    String id PK
    String userId
    String originalName
    String storageKey
    String mimeType
    BigInt sizeBytes
    MediaType mediaType
    MediaStatus status
    DateTime createdAt
  }
  User ||--o{ MediaFile : "user (userId)"
  PostMedia {
    String postId
    String mediaId
    String userId
    Int sortOrder
  }
  Post ||--o{ PostMedia : "post (postId, userId)"
  MediaFile ||--o{ PostMedia : "media (mediaId, userId)"
  PublishingTask {
    String id PK
    String userId
    String facebookAccountId
    TaskTargetType targetType
    TaskExecutionMode executionMode
    DateTime scheduledAt
    TaskStatus status
    String idempotencyKey
    DateTime startedAt
    DateTime finishedAt
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ PublishingTask : "user (userId)"
  FacebookAccount |o--o{ PublishingTask : "account (facebookAccountId, userId)"
  PublishingTaskItem {
    String id PK
    String taskId
    String userId
    String sourcePostId
    String groupId
    String pageId
    String contentSnapshot
    String linkSnapshot
    String destinationNameSnapshot
    String destinationUrlSnapshot
    TaskItemStatus status
    ConfirmationType confirmationType
    String resultPostUrl
    String externalPostId
    String errorCode
    String errorMessage
    Int attemptCount
    DateTime startedAt
    DateTime finishedAt
    DateTime createdAt
    DateTime updatedAt
  }
  PublishingTask ||--o{ PublishingTaskItem : "task (taskId, userId)"
  Post |o--o{ PublishingTaskItem : "sourcePost (sourcePostId)"
  FacebookGroup |o--o{ PublishingTaskItem : "group (groupId, userId)"
  FacebookPage |o--o{ PublishingTaskItem : "page (pageId, userId)"
  TaskItemMedia {
    String taskItemId
    String mediaId
    String userId
    Int sortOrder
  }
  PublishingTaskItem ||--o{ TaskItemMedia : "taskItem (taskItemId, userId)"
  MediaFile ||--o{ TaskItemMedia : "media (mediaId, userId)"
  ExtensionDevice {
    String id PK
    String userId
    String deviceName
    String extensionVersion
    String deviceTokenHash
    DateTime lastSeenAt
    DateTime revokedAt
    DateTime createdAt
  }
  User ||--o{ ExtensionDevice : "user (userId)"
  Plan {
    String id PK
    String name
    String code
    Int monthlyPriceVnd
    Int yearlyPriceVnd
    Int maxFacebookAccounts
    Int maxSavedGroups
    Int maxScheduledTasks
    Boolean isActive
    DateTime createdAt
    DateTime updatedAt
  }
  Subscription {
    String id PK
    String userId
    String planId
    BillingPeriod billingPeriod
    DateTime startsAt
    DateTime expiresAt
    SubscriptionStatus status
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ Subscription : "user (userId)"
  Plan ||--o{ Subscription : "plan (planId)"
  PaymentOrder {
    String id PK
    String userId
    String planId
    String orderCode
    Int amountVnd
    BillingPeriod billingPeriod
    PaymentMethod paymentMethod
    String providerReference
    PaymentOrderStatus status
    DateTime paidAt
    DateTime subscriptionAppliedAt
    DateTime expiresAt
    DateTime createdAt
    DateTime updatedAt
  }
  User ||--o{ PaymentOrder : "user (userId)"
  Plan ||--o{ PaymentOrder : "plan (planId)"
  AuditLog {
    String id PK
    String actorUserId
    String action
    String entityType
    String entityId
    Json metadata
    DateTime createdAt
  }
  User |o--o{ AuditLog : "actor (actorUserId)"
```
