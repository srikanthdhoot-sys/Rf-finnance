/**
 * Phase 0 Payload-First Security Spec Test Definitions for Firestore Rules.
 * Verifies all 12 adversarial ("Dirty Dozen") payloads against firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Cross-tenant PII read on another user profile',
    operation: 'get',
    path: '/users/userA',
    auth: { uid: 'userB', email: 'b@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email user creating a loan',
    operation: 'create',
    path: '/users/userA/loans/loan-1',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: false },
    payload: { id: 'loan-1', ownerId: 'userA' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Identity spoofing with mismatched ownerId',
    operation: 'create',
    path: '/users/userA/loans/loan-1',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { id: 'loan-1', ownerId: 'userB' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow ghost field injection on office profile',
    operation: 'create',
    path: '/users/userA',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { ownerId: 'userA', isAdmin: true, businessName: 'Test' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Path variable ID poisoning with illegal characters',
    operation: 'create',
    path: '/users/userA/loans/bad$id..hack',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { id: 'bad$id..hack', ownerId: 'userA' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Orphaned collection receipt referencing non-existent loanId',
    operation: 'create',
    path: '/users/userA/collections/col-1',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { id: 'col-1', ownerId: 'userA', loanId: 'does-not-exist' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned investor payout referencing non-existent investorId',
    operation: 'create',
    path: '/users/userA/investorPayouts/pay-1',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { id: 'pay-1', ownerId: 'userA', investorId: 'does-not-exist' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable createdAt / ownerId tampering on update',
    operation: 'update',
    path: '/users/userA/loans/loan-1',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { ownerId: 'userB', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client-forged timestamp instead of serverTimestamp()',
    operation: 'create',
    path: '/users/userA/cashbook/cb-1',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { id: 'cb-1', ownerId: 'userA', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Mutating a closed refinanced terminal loan',
    operation: 'update',
    path: '/users/userA/loans/loan-refinanced-closed',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: { status: 'Active', remainingBalance: 50000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value poisoning with oversized firms array (>10 items)',
    operation: 'update',
    path: '/users/userA',
    auth: { uid: 'userA', email: 'a@example.com', email_verified: true },
    payload: {
      firms: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Cross-tenant list query scraping on collections',
    operation: 'list',
    path: '/users/userA/collections',
    auth: { uid: 'userB', email: 'b@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
