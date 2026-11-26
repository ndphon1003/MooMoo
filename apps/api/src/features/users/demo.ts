export const demoAccounts = [
  { id: '00000000-0000-4000-8000-000000000a01', displayName: 'Phôn', phoneNumber: '+10000000001' },
  { id: '00000000-0000-4000-8000-000000000a02', displayName: 'Vũ', phoneNumber: '+10000000002' },
  { id: '00000000-0000-4000-8000-000000000a03', displayName: 'Thảo', phoneNumber: '+10000000003' },
  { id: '00000000-0000-4000-8000-000000000a04', displayName: 'Giám khảo', phoneNumber: '+10000000004' },
] as const;

export function isDemoPhone(phone: string) {
  return demoAccounts.some((account) => account.phoneNumber === phone);
}

export function demoEnabled() {
  return process.env.DEMO_MODE === 'true';
}
