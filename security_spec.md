# Security Specification — RAMESHWARI FINANCIERS Cloud Ledger

## 1. Data Invariants
1. **Strict Tenant / Owner Isolation (PII Protection):** Every user's lending office (`/users/{userId}`) and all subcollections (`loans`, `collections`, `cashbook`, `investors`, `investorPayouts`, `documents`) contain sensitive borrower PII (names, mobile numbers, addresses, Aadhaar last 4, KYC photos). Read (`get`/`list`) and write access are strictly restricted to the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. **Master Gate Relational Sync:** No subcollection document under `/users/{userId}/*` may be created, updated, or deleted unless the parent `/users/{userId}` office profile exists (`exists` / `existsAfter`).
3. **No Orphaned Receipts, Payouts, or KYC Docs:**
   - Every `CollectionRecord` and `LoanDocumentFile` must reference an existing `loanId` under `/users/{userId}/loans/{loanId}` (`existsAfter`).
   - Every `InvestorPayout` must reference an existing `investorId` under `/users/{userId}/investors/{investorId}` (`existsAfter`).
4. **Immutable Ownership & Timestamps:** `ownerId`, `id`, and `createdAt` can never be mutated after creation; `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
5. **Terminal Refinance Lock:** Once a loan is closed by refinance (`existing().refinancedToLoanId != ''` and `existing().status == 'Closed'`), it is locked against further edits.
6. **Strict Schema & Volumetric Guards:** Every document enforces `keys().hasAll(...) && keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` action branches on update, `isValidId(...)` on all single-doc path variables, `.size()` bounds on every string and array, and a strict 750KB cap on document `dataUrl` payloads.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Fail with `PERMISSION_DENIED`)
1. **Cross-Tenant PII Read:** User B attempts `get(/users/userA)` or `list(/users/userA/loans)`.
2. **Unverified Email Write:** User A with `email_verified: false` attempts to create a loan under `/users/userA/loans/loan1`.
3. **Identity Spoofing on Create:** User A creates `/users/userA/loans/loan1` with `ownerId: "userB"`.
4. **Shadow / Ghost Field Injection:** User A creates a loan with an extra undocumented field `isAdmin: true` or `creditScore: 900`.
5. **Path ID Poisoning:** User A attempts to create `/users/userA/loans/bad$id..with..spaces`.
6. **Orphaned Collection Receipt:** User A creates `/users/userA/collections/col1` pointing to a non-existent `loanId: "missing-loan"`.
7. **Orphaned Investor Payout:** User A creates `/users/userA/investorPayouts/pay1` pointing to a non-existent `investorId: "missing-inv"`.
8. **Immutable Field Tampering:** User A updates `/users/userA/loans/loan1` attempting to modify `createdAt` or `ownerId`.
9. **Client Timestamp Forgery:** User A creates `/users/userA/cashbook/cb1` with a backdated `createdAt` instead of `serverTimestamp()`.
10. **Terminal Refinanced Loan Mutation:** User A attempts to update a loan that already has `status == 'Closed'` and `refinancedToLoanId != ''`.
11. **Value Poisoning / Resource Exhaustion:** User A updates `borrower.fullName` with a 500-char string or `firms` array with >10 items.
12. **Unscoped List Query Scraping:** User B attempts to `list(/users/userA/collections)` without matching `resource.data.ownerId == request.auth.uid`.
