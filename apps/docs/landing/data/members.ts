/** The team in the example app of the Pages chapter. */

export interface Member {
  readonly name: string;
  readonly team: Team;
  readonly seen: string;
}

export const TEAMS = ['Platform', 'Design', 'Sales', 'Support'] as const;
export type Team = (typeof TEAMS)[number];

export const MEMBERS: readonly Member[] = [
  { name: 'Maya Rossi', team: 'Platform', seen: '2 min ago' },
  { name: 'Jonas Weber', team: 'Design', seen: '18 min ago' },
  { name: 'Amara Okafor', team: 'Platform', seen: '1 h ago' },
  { name: 'Li Chen', team: 'Sales', seen: '3 h ago' },
  { name: 'Sofia Lindqvist', team: 'Support', seen: 'Yesterday' },
  { name: 'Elif Kaya', team: 'Platform', seen: 'Yesterday' },
  { name: 'Tom Baker', team: 'Sales', seen: '2 days ago' },
  { name: 'Noor Haddad', team: 'Design', seen: '2 days ago' },
  { name: 'Ivo Marek', team: 'Support', seen: '3 days ago' },
  { name: 'Ana Sousa', team: 'Platform', seen: '4 days ago' },
  { name: 'Kofi Mensah', team: 'Sales', seen: '5 days ago' },
  { name: 'Ruth Meier', team: 'Design', seen: '6 days ago' },
];

export interface Invitation {
  readonly email: string;
  readonly sent: string;
}

export const INVITATIONS: readonly Invitation[] = [
  { email: 'nadia@acme.example', sent: 'Today' },
  { email: 'pablo@acme.example', sent: 'Yesterday' },
  { email: 'yuki@acme.example', sent: 'Monday' },
];

/** Sign-ins of each day. The last one is today. */
export const SIGN_INS: readonly number[] = [
  ...[212, 228, 241, 236, 219, 224, 248],
  ...[262, 271, 259, 266, 284, 301, 318],
];
