// Reference security test matrix corresponding to security_spec.md Dirty Dozen payloads
export const DIRTY_DOZEN_SECURITY_CASES = [
  { id: 1, name: 'Unauthenticated write', path: '/stores/userA/medicines/med-1', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email spoof', path: '/stores/userA', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Cross-tenant customer read', path: '/stores/userA/customers/cust-1', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Cross-tenant batch list', path: '/stores/userA/batches', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Identity spoofing on create', path: '/stores/userA/medicines/med-1', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Shadow ghost field injection', path: '/stores/userA/batches/bat-1', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'ID poisoning oversized/invalid chars', path: '/stores/userA/medicines/bad.id!', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Orphaned batch creation', path: '/stores/userA/batches/bat-1', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Client timestamp forgery', path: '/stores/userA/medicines/med-1', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Owner hijack on update', path: '/stores/userA/medicines/med-1', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Value poisoning negative qty / long string', path: '/stores/userA/batches/bat-1', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Settled stockist terminal state bypass', path: '/stores/userA/stockists/stk-3', expected: 'PERMISSION_DENIED' },
] as const;
