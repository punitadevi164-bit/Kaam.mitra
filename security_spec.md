# KaamMitra Security Specification

## 1. Data Invariants
1. **User Identity**: A user document at `/users/{userId}` can only be read, created, or updated by `request.auth.uid == userId` (with verified email). `uid` and `createdAt` are immutable.
2. **Wallet & Pro Integrity**: `walletBalance` starts at `0` on creation and can only increase by bounded micro-task reward increments (`<= 50`) or legitimate atomic updates, never set arbitrarily negative or > 100000.
3. **Job Ownership & Lifecycle**: A job at `/jobs/{jobId}` must have `employerId == request.auth.uid` on creation. Only the owning employer can update or close their job. Once `status == 'closed'`, updates are blocked (terminal state lock).
4. **Application Relational Integrity**: An application at `/applications/{applicationId}` can only be created by `workerId == request.auth.uid` for an existing open job (`exists` + `get` verifying `employerId` matches the parent job). Only the employer can transition `status` to `shortlisted`, `hired`, or `rejected`.
5. **Micro-Task & Subscription Ownership**: `/microTaskCompletions/{completionId}` and `/subscriptions/{subscriptionId}` are strictly append-only by the authenticated owner (`userId == request.auth.uid`) with server timestamp validation (`request.time`).
6. **PII Isolation**: User phone numbers in `/users/{userId}` are never readable by other users. Application phone numbers are only visible to the worker who submitted and the employer who owns the job.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read/write** on `/users/u1` or `/jobs/j1` -> Denied (`isSignedIn()`).
2. **Identity Spoofing on User Create**: Creating `/users/victim` as `attacker` or setting `uid: "victim"` -> Denied (`isOwner` + `uid == request.auth.uid`).
3. **Shadow Field Injection on User**: Creating `/users/u1` with extra ghost field `isAdmin: true` -> Denied (`keys().hasOnly(...)`).
4. **Arbitrary Wallet Inflation on User Create**: Creating `/users/u1` with `walletBalance: 99999` -> Denied (`walletBalance == 0` on create).
5. **Immutable Timestamp Tampering**: Creating `/jobs/j1` with backdated `createdAt` instead of `request.time` -> Denied.
6. **Job Employer Spoofing**: Creating `/jobs/j1` with `employerId: "otherUser"` -> Denied.
7. **Unauthorized Job Mutation**: Worker updating an employer's `/jobs/j1` pay rate -> Denied.
8. **Terminal State Mutation**: Updating a job whose `status` is already `'closed'` -> Denied.
9. **Orphan Application Creation**: Creating `/applications/a1` referencing a non-existent `jobId: "fake_job"` -> Denied (`exists` check).
10. **Application Employer Spoofing**: Creating `/applications/a1` with wrong `employerId` not matching the job's `employerId` -> Denied (`get` check).
11. **Worker Self-Hiring**: Worker updating `/applications/a1` `status` from `'applied'` to `'hired'` -> Denied (only employer can update status).
12. **ID Poisoning**: Creating `/jobs/invalid$id!with*badchars` or 1.5KB ID -> Denied (`isValidId()`).
