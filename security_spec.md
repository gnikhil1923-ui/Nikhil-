# Marg Pharma ERP — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Store Ownership**: A `/stores/{storeId}` document can only be read, created, updated, or deleted by the verified Firebase user whose `request.auth.uid == storeId` and `ownerId == request.auth.uid`.
2. **Master Gate**: Every subcollection under `/stores/{storeId}` (`medicines`, `batches`, `customers`, `customerTransactions`, `h1Records`, `stockists`, `sales`, `salesReturns`, `daybookEntries`, `debitNotes`, `purchaseOrders`, `storeConfig`, `devices`) requires the parent `/stores/{storeId}` document to exist and have `ownerId == request.auth.uid`.
3. **Referential Integrity**:
   - Every `MedicineBatch` must reference an existing (or same-batch-created via `existsAfter`) `Medicine` inside the same store (`/stores/{storeId}/medicines/{medicineId}`).
   - Every `CustomerTransaction` must reference an existing (or same-batch-created via `existsAfter`) `Customer` inside the same store (`/stores/{storeId}/customers/{customerId}`).
4. **Immutable Ownership & Temporal Integrity**:
   - `ownerId`, `id`, and `createdAt` cannot change after creation.
   - `createdAt == request.time` on create; `updatedAt == request.time` on both create and update.
5. **Verified Identity & Strict Query Isolation**:
   - All reads (`get`, `list`) and writes require `request.auth != null && request.auth.token.email_verified == true`.
   - Every `allow list` strictly evaluates `resource.data.ownerId == request.auth.uid` without `get()`/`exists()` calls.
6. **Terminal State Locking**:
   - Once a `StockistPayable` reaches `status == 'settled'` or a `PurchaseOrder` reaches `status == 'sent'`, subsequent updates cannot reopen or mutate financial amounts.

## 2. "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Write**: Create `/stores/userA/medicines/med-1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: Read or write `/stores/userA` with `auth.uid == 'userA'` and `email_verified == false` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Read (PII Leak)**: `userB` reads `/stores/userA/customers/cust-1` -> `PERMISSION_DENIED`.
4. **Cross-Tenant List Scraping**: `userB` lists `/stores/userA/batches` without matching `ownerId` -> `PERMISSION_DENIED`.
5. **Identity Spoofing on Create**: `userA` creates `/stores/userA/medicines/med-1` with `ownerId: 'userB'` -> `PERMISSION_DENIED`.
6. **Shadow / Ghost Field Injection**: `userA` creates or updates a batch with an unlisted key `isApprovedByAdmin: true` -> `PERMISSION_DENIED`.
7. **ID Poisoning**: `userA` targets document ID `../../admin/hack` or 200-char random string -> `PERMISSION_DENIED`.
8. **Orphaned Batch Creation**: `userA` creates `/stores/userA/batches/bat-1` referencing non-existent `medicineId: 'med-missing'` -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: `userA` creates medicine with backdated `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
10. **Owner Hijack on Update**: `userA` updates `medicine` attempting to change `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
11. **Value Poisoning**: `userA` updates `batch.batchNo` to a 500-character string or negative `stripsInStock: -5` -> `PERMISSION_DENIED`.
12. **Terminal State Tampering**: `userA` updates a `StockistPayable` whose `existing().status == 'settled'` -> `PERMISSION_DENIED`.
